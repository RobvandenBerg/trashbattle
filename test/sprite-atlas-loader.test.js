const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(
	path.join(__dirname, '../public/client/js/sprite-atlas-loader.mjs'),
);

test('atlas loader fetches hashed pages, decodes them, and exposes draw rectangles', async () => {
	const { loadSpriteAtlas } = await import(moduleUrl.href);
	const requested = [];
	const images = [];
	const manifest = {
		pages: ['atlas-0-contenthash.png'],
		sprites: {
			'coin/normal.png': {
				frames: [{
					page: 0,
					x: 12,
					y: 34,
					width: 128,
					height: 128,
					durationMs: 0,
				}],
			},
		},
	};
	const atlas = await loadSpriteAtlas({
		manifestUrl: 'https://trash.example/client/generated/sprites/manifest.json',
		fetchImpl: async (url, options) => {
			requested.push({ url, options });
			return { ok: true, json: async () => manifest };
		},
		createImage: () => {
			const image = {
				src: '',
				decoded: false,
				async decode() {
					this.decoded = true;
				},
			};
			images.push(image);
			return image;
		},
	});

	assert.deepEqual(requested, [{
		url: 'https://trash.example/client/generated/sprites/manifest.json',
		options: { cache: 'no-cache' },
	}]);
	assert.equal(
		images[0].src,
		'https://trash.example/client/generated/sprites/atlas-0-contenthash.png',
	);
	assert.equal(images[0].decoded, true);
	assert.deepEqual(atlas.get('coin/normal.png'), {
		image: images[0],
		sx: 12,
		sy: 34,
		swidth: 128,
		sheight: 128,
		durationMs: 0,
		frameCount: 1,
	});
});

test('atlas loader rejects missing sprite and frame names explicitly', async () => {
	const { loadSpriteAtlas } = await import(moduleUrl.href);
	const atlas = await loadSpriteAtlas({
		manifestUrl: 'https://trash.example/manifest.json',
		fetchImpl: async () => ({
			ok: true,
			json: async () => ({
				pages: ['atlas.png'],
				sprites: { coin: { frames: [] } },
			}),
		}),
		createImage: () => ({ src: '', decode: async () => {} }),
	});

	assert.throws(() => atlas.get('missing'), /SPRITE_ATLAS_ENTRY_MISSING/);
	assert.throws(() => atlas.get('coin'), /SPRITE_ATLAS_FRAME_MISSING/);
});
