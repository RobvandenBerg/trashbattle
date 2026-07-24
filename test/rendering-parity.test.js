const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const gameHtmlPath = path.join(__dirname, '../public/client/game.html');
const adapterUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/mirror-render-adapter.mjs',
));

function freezeDeep(value) {
	Object.freeze(value);
	for (const child of Object.values(value)) {
		if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeDeep(child);
	}
	return value;
}

test('mirror frame preserves existing sprite, scaling, HUD, and canvas contracts', async () => {
	const { selectMirrorRenderState } = await import(adapterUrl.href);
	const mirror = freezeDeep({
		tick: 12,
		players: {
			'player:one': {
				id: 'player:one', x: 100, y: 200, height: 128,
				character: 'trashmanred', sprite: 'walk_right', lives: 2, coins: 3,
				dead: false, intrashcan: false, invincibility: 4, close: true, starred: false,
			},
		},
		enemies: {
			'enemy:one': {
				id: 'enemy:one', x: 300, y: 400, height: 128,
				character: 'trashbag', sprite: 'walk_left', intrashcan: false, angle: 15,
			},
		},
		items: {
			'item:one': {
				id: 'item:one', x: 500, y: 600, height: 64,
				character: 'coin', sprite: 'normal', intrashcan: false,
				angle: 25, disappearing: false,
			},
		},
		trashcans: {
			'can:one': {
				id: 'can:one', x: 700, y: 800, character: 'trashcan',
				sprite: 'closed', holdingId: 'player:one',
			},
		},
		level: {
			id: 2, width: 5460, height: 4096, viewWidth: 3640, viewHeight: 2731,
			loop: true,
			floors: { ground: { id: 'ground', x: -128, y: 4032, width: 5588 } },
		},
	});
	const before = structuredClone(mirror);
	const frame = selectMirrorRenderState(mirror);

	assert.deepEqual(frame.players[0], { ...mirror.players['player:one'], username: 'player:one' });
	assert.deepEqual(frame.enemies[0], { ...mirror.enemies['enemy:one'], identifier: 'enemy:one' });
	assert.deepEqual(frame.items[0], {
		...mirror.items['item:one'],
		identifier: 'item:one',
		disappearing: null,
	});
	assert.deepEqual(frame.trashcans[0], {
		...mirror.trashcans['can:one'],
		identifier: 'can:one',
		holdingUsername: 'player:one',
	});
	assert.deepEqual(frame.level, {
		...mirror.level,
		levelId: 2,
		levelWidth: 5460,
		levelHeight: 4096,
		floors: [mirror.level.floors.ground],
	});
	assert.deepEqual(mirror, before);

	const html = fs.readFileSync(gameHtmlPath, 'latin1');
	const drawGame = html.slice(
		html.indexOf('function drawGame(timestamp, nextPacket)'),
		html.indexOf('function drawInterpolError'),
	);
	assert.match(drawGame, /new player\(nextPacket\.players\[i\]\.username,nextPacket\.players\[i\]\.x,nextPacket\.players\[i\]\.y\)/);
	assert.match(drawGame, /p\.loadSprites\(nextPacket\.players\[i\]\.character\)/);
	assert.match(drawGame, /p\.setCurrentSprite\(nextPacket\.players\[i\]\.sprite\)/);
	assert.match(drawGame, /new enemy\(nextPacket\.enemies\[i\]\.identifier,nextPacket\.enemies\[i\]\.x,nextPacket\.enemies\[i\]\.y\)/);
	assert.match(drawGame, /e\.loadSprites\(nextPacket\.enemies\[i\]\.character\)/);
	assert.match(drawGame, /new item\(nextPacket\.items\[i\]\.identifier,nextPacket\.items\[i\]\.x,nextPacket\.items\[i\]\.y\)/);
	assert.match(drawGame, /it\.loadSprites\(nextPacket\.items\[i\]\.character\)/);
	assert.match(drawGame, /new trashcan\(nextPacket\.trashcans\[i\]\.x,nextPacket\.trashcans\[i\]\.y\)/);
	assert.match(drawGame, /trashcans\[i\]\.setHolding\(nextPacket\.trashcans\[i\]\.holdingUsername\)/);
	assert.match(drawGame, /drawCorner\(i,nextPacket\.players\[i\]\.username,nextPacket\.players\[i\]\.character,nextPacket\.players\[i\]\.lives,nextPacket\.players\[i\]\.coins\)/);
	assert.match(drawGame, /ctx\.drawImage\(tempCanvas,-tx,0,drawLevelCanvasWidth,drawLevelCanvasHeight\)/);
	assert.match(html, /drawLevelCanvasWidth = newDimension\(game\.level\.levelWidth \+ 128,1\)/);
	assert.match(html, /drawLevelCanvasHeight = newDimension\(game\.level\.levelHeight,1\)/);
});
