/**
 * worker-image-cache.mjs
 *
 * Worker-side asset preloader for the SHARED Trash Battle renderer.
 *
 * The renderer (`trash-battle-render.mjs`) does SYNCHRONOUS `host.getImage(path)`
 * lookups for a handful of resource paths:
 *
 *   - `sprites/<name>` (atlas-backed sprite strips, e.g. `sprites/coin/normal.png`,
 *     `sprites/ranking/normal.png`, `sprites/trashmanred/stand_down.png`)
 *   - `backgrounds/lobby.png`
 *   - `images/default_profile_picture.png`
 *
 * In the standalone page these come from `resources.js` / the atlas bootstrap
 * which use DOM `Image`/`document.createElement('canvas')`. A Webspace content
 * Worker has no DOM, so this cache:
 *
 *   1. fetches the sprite atlas page as an `ImageBitmap`
 *      (`createImageBitmap(await (await fetch(url)).blob())`), then reuses the
 *      SHARED `materializeAtlasSprites()` with a worker-safe `documentObject`
 *      shim (`createElement('canvas')` -> `new OffscreenCanvas()`), producing the
 *      exact same per-sprite canvases keyed `sprites/<name>` the DOM path builds;
 *   2. fetches the backgrounds + ui images as `ImageBitmap`s.
 *
 * `getImage(path)` is a synchronous cache lookup that NEVER throws: a missing
 * path returns a 1x1 transparent fallback (matching the render-host contract).
 */

// NOTE: intentionally NOT importing from `../sprite-atlas-bootstrap.mjs`. That
// module runs `window.trashBattleSpriteAtlasReady = startSpriteAtlasBootstrap()`
// at top level guarded only by `typeof window/document !== 'undefined'`. A
// Webspace content Worker shims BOTH `window` and `document`, so importing it
// would fire that DOM bootstrap inside the worker (an unhandled 404 rejection).
// The tiny pure `materializeAtlasSprites` is inlined below instead.
function materializeAtlasSprites({ atlas, documentObject } = {}) {
	const images = Object.create(null);
	for (const [name, sprite] of Object.entries(atlas.manifest.sprites)) {
		const frames = sprite.frames.map((frame, index) => atlas.get(name, index));
		const canvas = documentObject.createElement('canvas');
		canvas.width = sprite.width * frames.length;
		canvas.height = sprite.height;
		const context = canvas.getContext('2d');
		for (let index = 0; index < frames.length; index += 1) {
			const frame = frames[index];
			context.drawImage(
				frame.image,
				frame.sx, frame.sy, frame.swidth, frame.sheight,
				index * sprite.width, 0, sprite.width, sprite.height,
			);
		}
		canvas.trashBattleFrameCount = frames.length;
		canvas.trashBattleFrameDurations = frames.map((frame) => frame.durationMs);
		images[`sprites/${name}`] = canvas;
	}
	return images;
}

// Non-atlas assets the M1 (loading/lobby/select) renderer draws. Keys are the
// EXACT strings the renderer passes to host.getImage(...).
export const BACKGROUND_ASSETS = Object.freeze([
	'backgrounds/lobby.png',
	'backgrounds/background2.png',
]);

export const UI_IMAGE_ASSETS = Object.freeze([
	'images/default_profile_picture.png',
]);

export const SPRITE_MANIFEST_PATH = 'generated/sprites/manifest.json';

function createTransparentFallback() {
	if (typeof OffscreenCanvas === 'function') {
		const canvas = new OffscreenCanvas(1, 1);
		// Touch a context so the surface is a valid CanvasImageSource.
		canvas.getContext('2d');
		return canvas;
	}
	// Last-resort shape so callers that only read width/height do not crash.
	return { width: 1, height: 1 };
}

async function fetchImageBitmap(url, { fetchImpl, createBitmap }) {
	const response = await fetchImpl(url, { cache: 'no-cache' });
	if (!response.ok) throw new Error(`TRASH_BATTLE_ASSET_FETCH_FAILED: ${response.status} ${url}`);
	const blob = await response.blob();
	return createBitmap(blob);
}

/**
 * Worker-safe atlas loader shaped like `sprite-atlas-loader.mjs` `loadSpriteAtlas`
 * (returns `{ manifest, pages, get(name, frameIndex) }`) but backed by
 * `ImageBitmap` pages fetched without the DOM.
 */
async function loadWorkerAtlas(manifestUrl, { fetchImpl, createBitmap, manifest: bundledManifest = null, resolvePage = null }) {
	let manifest = bundledManifest;
	if (!manifest) {
		const response = await fetchImpl(manifestUrl, { cache: 'no-cache' });
		if (!response.ok) throw new Error(`SPRITE_ATLAS_MANIFEST_FAILED: ${response.status}`);
		manifest = await response.json();
	}
	const base = new URL(manifestUrl);
	const pageUrl = (file) => (resolvePage ? resolvePage(file) : new URL(file, base).href);
	const pages = await Promise.all((manifest.pages || []).map((file) =>
		fetchImageBitmap(pageUrl(file), { fetchImpl, createBitmap })));
	return {
		manifest,
		pages,
		get(name, frameIndex = 0) {
			const sprite = manifest.sprites[name];
			if (!sprite) throw new Error(`SPRITE_ATLAS_ENTRY_MISSING: ${name}`);
			const frame = sprite.frames[frameIndex];
			if (!frame) throw new Error(`SPRITE_ATLAS_FRAME_MISSING: ${name}#${frameIndex}`);
			return {
				image: pages[frame.page],
				sx: frame.x,
				sy: frame.y,
				swidth: frame.width,
				sheight: frame.height,
				durationMs: frame.durationMs,
				frameCount: sprite.frames.length,
			};
		},
	};
}

/**
 * @param {object} [options]
 * @param {string} options.baseUrl absolute URL of the package `resources/` dir.
 *   Only used as an https FALLBACK; in the content worker the CSP is
 *   `connect-src blob: data:`, so https fetches are blocked and the bundled
 *   `data:` assets below are the real load path.
 * @param {Record<string,string>|null} [options.bundledAssets] map of
 *   resource-relative path -> `data:` URL (atlas page, backgrounds, ui images),
 *   injected by the Plaza build. Fetching a `data:` URL is CSP-allowed.
 * @param {object|null} [options.bundledManifest] the sprite atlas manifest JSON,
 *   inlined by the build so the atlas needs no https manifest fetch.
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(blob: Blob) => Promise<any>} [options.createBitmap]
 */
export function createWorkerImageCache({
	baseUrl,
	bundledAssets = null,
	bundledManifest = null,
	fetchImpl = globalThis.fetch,
	createBitmap = (blob) => globalThis.createImageBitmap(blob),
} = {}) {
	if (!baseUrl && !bundledAssets) throw new Error('TRASH_BATTLE_IMAGE_CACHE_BASE_URL_REQUIRED');
	const base = baseUrl ? new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`) : null;
	const cache = new Map();
	const fallback = createTransparentFallback();
	let ready = null;

	// Prefer the CSP-allowed bundled `data:` URL; fall back to the https base
	// (used by the standalone/tests, not by the sandboxed content worker).
	const resolveAssetUrl = (path) => {
		if (bundledAssets && bundledAssets[path]) return bundledAssets[path];
		if (base) return new URL(path, base).href;
		throw new Error(`TRASH_BATTLE_ASSET_UNRESOLVED: ${path}`);
	};

	const documentShim = {
		createElement(kind) {
			if (kind !== 'canvas') throw new Error(`WORKER_IMAGE_CACHE_UNSUPPORTED_ELEMENT: ${kind}`);
			return new OffscreenCanvas(1, 1);
		},
	};

	async function preloadAtlas() {
		const atlas = await loadWorkerAtlas(resolveAssetUrl(SPRITE_MANIFEST_PATH), {
			fetchImpl,
			createBitmap,
			manifest: bundledManifest,
			resolvePage: (pageFile) => resolveAssetUrl(`generated/sprites/${pageFile}`),
		});
		const sprites = await materializeAtlasSprites({ atlas, documentObject: documentShim });
		for (const [key, drawable] of Object.entries(sprites)) cache.set(key, drawable);
	}

	async function preloadRasters() {
		const paths = [...BACKGROUND_ASSETS, ...UI_IMAGE_ASSETS];
		await Promise.all(paths.map(async (path) => {
			const bitmap = await fetchImageBitmap(resolveAssetUrl(path), { fetchImpl, createBitmap });
			cache.set(path, bitmap);
		}));
	}

	function preload() {
		if (!ready) {
			ready = Promise.allSettled([preloadAtlas(), preloadRasters()]).then((results) => {
				const failures = results.filter((result) => result.status === 'rejected');
				for (const failure of failures) {
					console.warn('Trash Battle worker asset preload partial failure', failure.reason);
				}
				return cache;
			});
		}
		return ready;
	}

	return Object.freeze({
		preload,
		getImage(path) {
			return cache.get(path) || fallback;
		},
		has(path) {
			return cache.has(path);
		},
		get size() {
			return cache.size;
		},
	});
}
