const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const clientGamePath = path.join(__dirname, '../public/client/js/game.js');
const gameHtmlPath = path.join(__dirname, '../public/client/game.html');
const adapterUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/mirror-render-adapter.mjs',
));

test('gameplay rendering has no Socket.IO packet path and accepts a mirror frame', async () => {
	const clientGame = fs.readFileSync(clientGamePath, 'latin1');
	const gameHtml = fs.readFileSync(gameHtmlPath, 'latin1');

	assert.doesNotMatch(clientGame, /socket\.on\(['"]gamedata['"]/);
	assert.doesNotMatch(clientGame, /game\.packets|packets\s*:/);
	assert.doesNotMatch(gameHtml, /game\.packets|interpolate\(|prevPacket|mirrorMode/);
	assert.match(gameHtml, /mirrorFrame = window\.trashBattleMirrorRenderSource\(\)/);
	assert.match(gameHtml, /game\.state = mirrorFrame\.presentationPhase/);
	assert.match(gameHtml, /drawGame\(timestamp, mirrorFrame\)/);

	const mirror = Object.freeze({
		tick: 9,
		phase: 'waiting',
		round: 2,
		players: Object.freeze({
			'p:1': Object.freeze({ id: 'p:1', x: 10, y: 20, character: 'trashmanred' }),
		}),
		enemies: Object.freeze({
			'e:1': Object.freeze({ id: 'e:1', x: 30, y: 40, character: 'trashbag' }),
		}),
		items: Object.freeze({
			'i:1': Object.freeze({ id: 'i:1', x: 50, y: 60, character: 'coin' }),
		}),
		trashcans: Object.freeze({
			'c:1': Object.freeze({ id: 'c:1', x: 70, y: 80, character: 'trashcan' }),
		}),
		level: Object.freeze({
			id: 1,
			width: 2730,
			height: 2048,
			floors: Object.freeze({}),
		}),
	});
	const { createMirrorRenderSource } = await import(adapterUrl.href);
	const frame = createMirrorRenderSource({ getMirror: () => mirror })();

	assert.equal(frame.players.length, 1);
	assert.equal(frame.enemies.length, 1);
	assert.equal(frame.items.length, 1);
	assert.equal(frame.trashcans.length, 1);
	assert.equal(frame.level.levelId, 1);
	assert.equal(frame.phase, 'waiting');
	assert.equal(frame.round, 2);
	assert.deepEqual(frame.renderTime, { tick: 9, timeMs: 450 });
});
