const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(
	path.join(__dirname, '../public/client/js/mirror-render-adapter.mjs'),
);

function deepFreeze(value) {
	Object.freeze(value);
	for (const child of Object.values(value)) {
		if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child);
	}
	return value;
}

test('selects all gameplay render collections from the session mirror', async () => {
	const { createMirrorRenderSource } = await import(moduleUrl.href);
	const mirror = {
		tick: 42,
		players: {
			'peer:a': {
				id: 'peer:a', x: 100, y: 200, lastX: 80, lastY: 190,
				width: 128, height: 256, character: 'trashmanred',
			},
		},
		slotClaims: {},
		enemies: {
			'enemy:1': {
				id: 'enemy:1', x: 200, y: 300, lastX: 200, lastY: 300,
				width: 128, height: 128, character: 'trashbag',
			},
		},
		items: {
			'item:1': {
				id: 'item:1',
				x: 300,
				character: 'coin',
				disappearing: true,
				disappearsIn: 49,
			},
			'item:2': {
				id: 'item:2',
				x: 350,
				character: 'egg',
				disappearing: false,
				disappearsIn: 0,
			},
		},
		trashcans: {
			'can:1': {
				id: 'can:1',
				x: 400,
				sprite: 'closed',
				holdingId: 'peer:a',
			},
		},
		level: {
			id: 7,
			width: 2730,
			height: 2048,
			floors: { ground: { id: 'ground', x: -128, y: 1984, width: 2986 } },
		},
	};
	mirror.slotClaims[0] = 'peer:a';
	const before = structuredClone(mirror);
	deepFreeze(mirror);
	const session = { getMirror: () => mirror };

	const renderState = createMirrorRenderSource(session)();

	assert.deepEqual(renderState.players, [
		{ ...mirror.players['peer:a'], username: 'peer:a' },
	]);
	assert.deepEqual(renderState.enemies, [
		{ ...mirror.enemies['enemy:1'], identifier: 'enemy:1' },
	]);
	assert.deepEqual(renderState.items, [
		{ ...mirror.items['item:1'], identifier: 'item:1', disappearing: 49 },
		{ ...mirror.items['item:2'], identifier: 'item:2', disappearing: null },
	]);
	assert.deepEqual(renderState.trashcans, [
		{
			...mirror.trashcans['can:1'],
			identifier: 'can:1',
			holdingUsername: 'peer:a',
		},
	]);
	assert.deepEqual(renderState.level, {
		...mirror.level,
		levelId: 7,
		levelWidth: 2730,
		levelHeight: 2048,
		viewWidth: 2730,
		viewHeight: 2048,
		loop: true,
		floors: [mirror.level.floors.ground],
	});
	assert.deepEqual(renderState.renderTime, { tick: 42, timeMs: 2100 });
	assert.equal('presentationHints' in renderState, false);
	assert.deepEqual(mirror, before);
	assert.equal(Object.isFrozen(mirror), true);
	assert.equal(Object.isFrozen(mirror.trashcans['can:1']), true);
	assert.equal('holdingUsername' in mirror.trashcans['can:1'], false);

	const gameHtml = fs.readFileSync(
		path.join(__dirname, '../public/client/game.html'),
		'latin1',
	);
	assert.match(
		gameHtml,
		/mirrorFrame = window\.trashBattleMirrorRenderSource\(\)/,
	);
	assert.match(gameHtml, /game\.level = mirrorFrame\.level/);
	assert.match(gameHtml, /game\.state = mirrorFrame\.presentationPhase/);
	assert.doesNotMatch(gameHtml, /drawMirrorTrails|presentationHints\.trails/);
});

test('released slot claims suppress stale local player rows', async () => {
	const { selectMirrorRenderState } = await import(moduleUrl.href);
	const mirror = deepFreeze({
		tick: 20,
		state: {
			phase: 'waiting',
			players: {
				'peer:stale-local': {
					id: 'peer:stale-local',
					slot: 2,
					x: 1200,
					y: 1700,
					character: 'trashmangreen',
				},
				'peer:survivor': {
					id: 'peer:survivor',
					slot: 0,
					x: 300,
					y: 1700,
					character: 'trashmanred',
				},
			},
			slotClaims: { 0: 'peer:survivor' },
			level: { floors: {} },
		},
	});

	const frame = selectMirrorRenderState(mirror, {
		localParticipantId: 'peer:stale-local',
	});

	assert.deepEqual(
		frame.players.filter(Boolean).map((player) => player.id),
		['peer:survivor'],
	);
	assert.equal(frame.localParticipantName, null);
	assert.equal(frame.players[2], undefined);
});

test('mirror frame selection is the exclusive gameplay render source', () => {
	const gameHtml = fs.readFileSync(
		path.join(__dirname, '../public/client/game.html'),
		'latin1',
	);
	const selectionStart = gameHtml.indexOf(
		'if(typeof window.trashBattleMirrorRenderSource',
		gameHtml.indexOf('function draw(timestamp)'),
	);
	const selectionEnd = gameHtml.indexOf('\n\n\t// Standard dimensions', selectionStart);
	const frameSelection = gameHtml.slice(selectionStart, selectionEnd);

	assert.match(frameSelection, /mirrorFrame = window\.trashBattleMirrorRenderSource\(\)/);
	assert.match(frameSelection, /game\.state = mirrorFrame\.presentationPhase/);
	assert.match(gameHtml, /currentRenderTime = nextPacket\.renderTime\.timeMs/);
	assert.match(gameHtml, /drawGame\(timestamp, mirrorFrame\)/);
	assert.doesNotMatch(gameHtml, /game\.packets|interpolate\(|prevPacket|mirrorMode/);
});

test('slot-indexed players preserve the legacy sparse renderer contract', async () => {
	const { selectMirrorRenderState } = await import(moduleUrl.href);
	const player = {
		id: 'peer:slot-3',
		slot: 2,
		x: 1200,
		y: 1700,
		character: 'trashmangreen',
	};
	const mirror = deepFreeze({
		tick: 5,
		state: {
			phase: 'waiting',
			players: { [player.id]: player },
			enemies: {},
			items: {},
			trashcans: {},
			level: { floors: {} },
		},
	});

	const frame = selectMirrorRenderState(mirror, {
		localParticipantId: player.id,
	});

	assert.equal(frame.players.length, 3);
	assert.equal(0 in frame.players, false);
	assert.equal(1 in frame.players, false);
	assert.deepEqual(frame.players[2], {
		...player,
		username: 'Player 3',
		playerNumber: 3,
		userid: 0,
		ranking: 0,
	});
	assert.equal(frame.localParticipantName, 'Player 3');
	assert.equal(Object.isFrozen(mirror), true);
});

test('score projection is dense and supplies the legacy score renderer contract', async () => {
	const { selectMirrorRenderState } = await import(moduleUrl.href);
	const state = {
		phase: 'score',
		scoreState: 6,
		winnerSlot: 2,
		gameEndReason: null,
		settings: { maxScore: 5 },
		enemies: {},
		items: {},
		trashcans: {},
		level: { floors: {} },
		players: {
		'peer:zero': {
			id: 'peer:zero', slot: 0, character: 'trashmanred',
			totalScore: 1, coins: 2,
		},
		'peer:two': {
			id: 'peer:two', slot: 2, character: 'trashmangreen',
			totalScore: 3, coins: 4,
		},
		},
	};
	const frame = selectMirrorRenderState({ tick: 100, state }, {
		confirmedThroughTick: 100,
		localParticipantId: 'peer:zero',
	});

	assert.equal(frame.players.length, 2);
	assert.equal(frame.players.every(Boolean), true);
	assert.deepEqual(frame.players.map((player) => ({
		slot: player.slot,
		totalScore: player.totalScore,
		coinsGained: player.coinsGained,
		place: player.place,
		showWinBin: player.showWinBin,
	})), [
		{ slot: 0, totalScore: 1, coinsGained: 2, place: 2, showWinBin: true },
		{ slot: 2, totalScore: 3, coinsGained: 4, place: 1, showWinBin: true },
	]);
	assert.equal(frame.won, 'Player 3');
});
