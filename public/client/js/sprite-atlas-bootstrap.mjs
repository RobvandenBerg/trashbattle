import { loadSpriteAtlas } from './sprite-atlas-loader.mjs';

export const SPRITE_ATLAS_MANIFEST_URL = new URL(
	'../generated/sprites/manifest.json',
	import.meta.url,
).href;

export async function materializeAtlasSprites({
	atlas,
	documentObject,
} = {}) {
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
				frame.sx,
				frame.sy,
				frame.swidth,
				frame.sheight,
				index * sprite.width,
				0,
				sprite.width,
				sprite.height,
			);
		}
		canvas.trashBattleFrameCount = frames.length;
		canvas.trashBattleFrameDurations = frames.map((frame) => frame.durationMs);
		images[`sprites/${name}`] = canvas;
	}
	return images;
}

export async function startSpriteAtlasBootstrap({
	browserWindow = window,
	documentObject = document,
	loadAtlas = loadSpriteAtlas,
	manifestUrl = SPRITE_ATLAS_MANIFEST_URL,
} = {}) {
	const atlas = await loadAtlas({ manifestUrl });
	const images = await materializeAtlasSprites({ atlas, documentObject });
	browserWindow.trashBattleSpriteAtlas = atlas;
	browserWindow.trashBattleSpriteAtlasImages = images;
	return images;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
	window.trashBattleSpriteAtlasReady = startSpriteAtlasBootstrap();
}
