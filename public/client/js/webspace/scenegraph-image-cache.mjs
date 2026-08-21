/**
 * scenegraph-image-cache.mjs
 *
 * Scene-graph variant of `worker-image-cache.mjs`. Instead of materialising the
 * atlas into per-sprite OffscreenCanvases (which the canvas-upload path draws),
 * it loads the atlas page ONCE as a single `THREE.Texture` and hands the SHARED
 * renderer synchronous HANDLE objects that carry the atlas texture plus the
 * sprite's frame regions. The scene-graph 2D context (`canvas2d-scenegraph.mjs`)
 * turns those handles into textured quads with sub-region UVs, so the atlas GPU
 * upload happens exactly once for the whole session (the whole point).
 *
 * A handle mirrors the shape the renderer reads off a drawable:
 *   {
 *     texture,                 // THREE.Texture (atlas page, or a raster image)
 *     texW, texH,              // texture pixel dimensions
 *     frames: [{x,y,w,h}],     // atlas sub-regions (absent for backgrounds/ui)
 *     frameWidth, frameCount,  // per-frame width and frame count
 *     width, height,           // STRIP width (frameWidth*count) x frameHeight
 *                              //   == what the per-sprite canvas exposed, so
 *                              //   `sprite.width`/`.height` reads still match
 *     naturalWidth, naturalHeight, complete   // imageIsValid() compatibility
 *   }
 * For backgrounds / ui images (no frames): width=texW, height=texH.
 */

export const BACKGROUND_ASSETS = Object.freeze([
	'backgrounds/lobby.png',
	'backgrounds/background2.png',
]);

export const UI_IMAGE_ASSETS = Object.freeze([
	'images/default_profile_picture.png',
]);

export const SPRITE_MANIFEST_PATH = 'generated/sprites/manifest.json';

async function fetchImageBitmap(url, { fetchImpl, createBitmap }) {
	const response = await fetchImpl(url, { cache: 'no-cache' });
	if (!response.ok) throw new Error(`TRASH_BATTLE_ASSET_FETCH_FAILED: ${response.status} ${url}`);
	const blob = await response.blob();
	return createBitmap(blob);
}

/**
 * @param {object} options
 * @param {typeof import('three')} options.THREE
 * @param {Record<string,string>|null} [options.bundledAssets] resource-path -> data: URL
 * @param {object|null} [options.bundledManifest] the sprite atlas manifest JSON
 * @param {string} [options.baseUrl] https FALLBACK base for the resources/ dir
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(blob: Blob) => Promise<any>} [options.createBitmap]
 */
export function createSceneGraphImageCache({
	THREE,
	bundledAssets = null,
	bundledManifest = null,
	baseUrl = null,
	fetchImpl = globalThis.fetch,
	createBitmap = (blob) => globalThis.createImageBitmap(blob),
} = {}) {
	if (!THREE) throw new Error('SCENEGRAPH_IMAGE_CACHE_THREE_REQUIRED');
	if (!baseUrl && !bundledAssets) throw new Error('SCENEGRAPH_IMAGE_CACHE_BASE_URL_REQUIRED');
	const base = baseUrl ? new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`) : null;

	const resolveAssetUrl = (path) => {
		if (bundledAssets && bundledAssets[path]) return bundledAssets[path];
		if (base) return new URL(path, base).href;
		throw new Error(`TRASH_BATTLE_ASSET_UNRESOLVED: ${path}`);
	};

	// handle cache keyed by the EXACT string the renderer passes to getImage.
	const handles = new Map();
	let manifest = bundledManifest;
	let atlasTexture = null;
	let atlasPageTextures = [];   // one texture per atlas page
	let atlasPageDims = [];       // { w, h } per page
	let ready = null;

	// 1x1 transparent fallback handle (never actually drawn).
	const transparentTexture = (() => {
		const data = new Uint8Array([0, 0, 0, 0]);
		const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
		tex.needsUpdate = true;
		return tex;
	})();
	const fallbackHandle = Object.freeze({
		texture: transparentTexture, texW: 1, texH: 1,
		width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, complete: true,
	});

	function makeTexture(imageBitmap) {
		// The Webspace host only ships pixels for OffscreenCanvas-backed textures
		// (it snapshots them via transferToImageBitmap). A plain Texture(ImageBitmap)
		// gets a 1x1 placeholder on the host -> blank. So draw the bitmap into an
		// OffscreenCanvas and use a STATIC CanvasTexture: needsUpdate is set ONCE, so
		// the host snapshots it a single time at creation (uploaded once) and never
		// re-snapshots it per frame (its version never changes again).
		const w = Math.max(1, imageBitmap.width | 0);
		const h = Math.max(1, imageBitmap.height | 0);
		const canvas = new OffscreenCanvas(w, h);
		canvas.getContext('2d').drawImage(imageBitmap, 0, 0);
		const tex = new THREE.CanvasTexture(canvas);
		tex.flipY = false;                    // top-left origin UV convention
		tex.colorSpace = THREE.SRGBColorSpace;
		tex.minFilter = THREE.LinearFilter;   // smooth scaling (no mip blur, no aliasing)
		tex.magFilter = THREE.LinearFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;               // snapshotted ONCE at creation
		return tex;
	}

	async function loadManifest() {
		if (manifest) return manifest;
		const response = await fetchImpl(resolveAssetUrl(SPRITE_MANIFEST_PATH), { cache: 'no-cache' });
		if (!response.ok) throw new Error(`SPRITE_ATLAS_MANIFEST_FAILED: ${response.status}`);
		manifest = await response.json();
		return manifest;
	}

	async function preloadAtlas() {
		await loadManifest();
		const pages = manifest.pages || [];
		atlasPageTextures = await Promise.all(pages.map(async (page) => {
			const bitmap = await fetchImageBitmap(resolveAssetUrl(`generated/sprites/${page}`), { fetchImpl, createBitmap });
			atlasPageDims.push({ w: bitmap.width, h: bitmap.height });
			return makeTexture(bitmap);
		}));
		atlasTexture = atlasPageTextures[0] || null;

		// Build a handle per sprite name.
		for (const [name, sprite] of Object.entries(manifest.sprites)) {
			const frames = sprite.frames || [];
			const page = frames[0] ? frames[0].page : 0;
			const dims = atlasPageDims[page] || { w: 1, h: 1 };
			const frameRegions = frames.map((f) => ({ x: f.x, y: f.y, w: f.width, h: f.height, durationMs: f.durationMs }));
			const frameCount = frameRegions.length || 1;
			handles.set(`sprites/${name}`, Object.freeze({
				texture: atlasPageTextures[page] || atlasTexture,
				texW: dims.w,
				texH: dims.h,
				frames: frameRegions,
				frameWidth: sprite.width,
				frameCount,
				// STRIP dims == the per-sprite canvas the DOM/canvas path exposed.
				width: sprite.width * frameCount,
				height: sprite.height,
				naturalWidth: sprite.width * frameCount,
				naturalHeight: sprite.height,
				complete: true,
			}));
		}
	}

	async function preloadRasters() {
		const paths = [...BACKGROUND_ASSETS, ...UI_IMAGE_ASSETS];
		await Promise.all(paths.map(async (path) => {
			const bitmap = await fetchImageBitmap(resolveAssetUrl(path), { fetchImpl, createBitmap });
			const tex = makeTexture(bitmap);
			handles.set(path, Object.freeze({
				texture: tex,
				texW: bitmap.width,
				texH: bitmap.height,
				width: bitmap.width,
				height: bitmap.height,
				naturalWidth: bitmap.width,
				naturalHeight: bitmap.height,
				complete: true,
			}));
		}));
	}

	function preload() {
		if (!ready) {
			ready = Promise.allSettled([preloadAtlas(), preloadRasters()]).then((results) => {
				for (const r of results) {
					if (r.status === 'rejected') console.warn('Trash Battle scene-graph asset preload partial failure', r.reason);
				}
				return handles;
			});
		}
		return ready;
	}

	return Object.freeze({
		preload,
		getImage(path) {
			return handles.get(path) || fallbackHandle;
		},
		has(path) { return handles.has(path); },
		get size() { return handles.size; },
		get atlasTexture() { return atlasTexture; },
		dispose() {
			for (const tex of atlasPageTextures) tex.dispose();
			for (const handle of handles.values()) {
				if (handle.texture && handle.texture !== atlasTexture && !atlasPageTextures.includes(handle.texture)) {
					handle.texture.dispose();
				}
			}
			transparentTexture.dispose();
			handles.clear();
		},
	});
}
