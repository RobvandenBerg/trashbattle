export async function loadSpriteAtlas({
	manifestUrl = '../generated/sprites/manifest.json',
	fetchImpl = globalThis.fetch,
	createImage = () => new Image(),
} = {}) {
	const response = await fetchImpl(manifestUrl, { cache: 'no-cache' });
	if (!response.ok) {
		throw new Error(`SPRITE_ATLAS_MANIFEST_FAILED: ${response.status}`);
	}
	const manifest = await response.json();
	const baseUrl = new URL(manifestUrl, globalThis.location?.href);
	const pages = await Promise.all(manifest.pages.map(async (file) => {
		const image = createImage();
		image.src = new URL(file, baseUrl).href;
		if (typeof image.decode === 'function') {
			await image.decode();
		} else {
			await new Promise((resolve, reject) => {
				image.onload = resolve;
				image.onerror = () => reject(new Error(
					`SPRITE_ATLAS_PAGE_FAILED: ${image.src}`,
				));
			});
		}
		return image;
	}));

	return Object.freeze({
		manifest,
		pages,
		get(name, frameIndex = 0) {
			const sprite = manifest.sprites[name];
			if (!sprite) throw new Error(`SPRITE_ATLAS_ENTRY_MISSING: ${name}`);
			const frame = sprite.frames[frameIndex];
			if (!frame) {
				throw new Error(`SPRITE_ATLAS_FRAME_MISSING: ${name}#${frameIndex}`);
			}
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
	});
}
