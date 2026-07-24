const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const bootstrapUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/sprite-atlas-bootstrap.mjs',
));

test('atlas bootstrap materializes source-compatible sprite canvases', async () => {
	const { materializeAtlasSprites } = await import(bootstrapUrl.href);
	const draws = [];
	const canvas = {
		width: 0,
		height: 0,
		getContext: () => ({
			drawImage(...arguments_) {
				draws.push(arguments_);
			},
		}),
	};
	const page = { id: 'atlas-page' };
	const atlas = {
		manifest: {
			sprites: {
				'coin/gain.png': {
					width: 128,
					height: 128,
					frames: [{}, {}],
				},
			},
		},
		get(name, index) {
			return {
				image: page,
				sx: index * 128,
				sy: 10,
				swidth: 128,
				sheight: 128,
				durationMs: 50,
			};
		},
	};

	const images = await materializeAtlasSprites({
		atlas,
		documentObject: { createElement: () => canvas },
	});

	assert.equal(images['sprites/coin/gain.png'], canvas);
	assert.equal(canvas.width, 256);
	assert.equal(canvas.height, 128);
	assert.equal(canvas.trashBattleFrameCount, 2);
	assert.deepEqual(canvas.trashBattleFrameDurations, [50, 50]);
	assert.deepEqual(draws, [
		[page, 0, 10, 128, 128, 0, 0, 128, 128],
		[page, 128, 10, 128, 128, 128, 0, 128, 128],
	]);
});

test('browser bootstrap resolves the manifest beside the deployed module tree', async () => {
	const {
		SPRITE_ATLAS_MANIFEST_URL,
		startSpriteAtlasBootstrap,
	} = await import(bootstrapUrl.href);
	let receivedOptions;
	const browserWindow = {};
	const documentObject = {
		createElement() {
			return { getContext: () => ({ drawImage() {} }) };
		},
	};

	await startSpriteAtlasBootstrap({
		browserWindow,
		documentObject,
		loadAtlas: async (options) => {
			receivedOptions = options;
			return { manifest: { sprites: {} }, get() {} };
		},
	});

	assert.equal(receivedOptions.manifestUrl, SPRITE_ATLAS_MANIFEST_URL);
	assert.match(
		SPRITE_ATLAS_MANIFEST_URL,
		/public\/client\/generated\/sprites\/manifest\.json$/,
	);
});

test('playable startup decodes the atlas before resource registration', () => {
	const html = fs.readFileSync(
		path.join(__dirname, '../public/client/game.html'),
		'latin1',
	);
	const resources = fs.readFileSync(
		path.join(__dirname, '../public/client/js/resources.js'),
		'latin1',
	);

	assert.ok(
		html.indexOf('js/sprite-atlas-bootstrap.mjs')
			< html.indexOf('js/resources.js'),
	);
	assert.match(
		html,
		/await window\.trashBattleSpriteAtlasReady;\s*loadResources\(\)/,
	);
	assert.match(resources, /window\.trashBattleSpriteAtlasImages\[url\]/);
	assert.doesNotMatch(html, /sprites\/" \+ url \+ "\/open_up\.png/);
});
