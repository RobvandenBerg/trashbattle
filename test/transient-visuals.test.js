const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const adapterUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/mirror-render-adapter.mjs',
));
const gameUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/trash-battle-game.js',
));
const entityUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/entity-state.js',
));

function freezeDeep(value) {
	Object.freeze(value);
	for (const child of Object.values(value)) {
		if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeDeep(child);
	}
	return value;
}

function mirrorState(overrides = {}) {
	return {
		players: {}, enemies: {}, items: {}, trashcans: {}, presentationEvents: [],
		level: {
			id: 0, width: 2730, height: 2048,
			floors: {
				ground: { id: 'ground', x: -128, y: 1984, width: 2986 },
				upper: { id: 'upper', x: 500, y: 1000, width: 900 },
			},
		},
		floorEffects: {},
		goalTicks: 0,
		goalStartedTick: null,
		settings: { maxCoins: 10, itemSettings: { coin: 1, tnt: 0 } },
		...overrides,
	};
}

test('confirmed mirror projects renderer-compatible floor hit and goal data', async () => {
	const { createMirrorRenderSource } = await import(adapterUrl.href);
	const mirror = freezeDeep({
		tick: 20,
		state: mirrorState({
			floorEffects: {
				'floor-effect:1': {
					id: 'floor-effect:1', floorId: 'upper', x: 1200, tick: 20, age: 0,
				},
			},
			goalTicks: 40,
			goalStartedTick: 20,
		}),
	});
	const session = {
		getMirror: () => mirror,
		getRuntimeStatus: () => ({ finalizedFloor: 20 }),
	};

	const frame = createMirrorRenderSource(session)();

	assert.deepEqual(frame.floorHitpoints, [[1, 700]]);
	assert.deepEqual(frame.goal, {
		visible: true,
		ticks: 40,
		coins: 10,
		itemSettings: { coin: 1, tnt: 0 },
	});
	assert.equal(Object.isFrozen(mirror.state.floorEffects['floor-effect:1']), true);
	assert.equal(mirror.state.floorEffects['floor-effect:1'].age, 0);
});

test('speculative and corrected transient visuals stay absent before confirmation', async () => {
	const { createMirrorRenderSource } = await import(adapterUrl.href);
	let mirror = freezeDeep({
		tick: 20,
		state: mirrorState({
			floorEffects: {
				'floor-effect:speculative': {
					id: 'floor-effect:speculative', floorId: 'ground', x: 700, tick: 20, age: 0,
				},
			},
			goalTicks: 60,
			goalStartedTick: 20,
		}),
	});
	let finalizedFloor = 19;
	const source = createMirrorRenderSource({
		getMirror: () => mirror,
		getRuntimeStatus: () => ({ finalizedFloor }),
	});

	assert.deepEqual(source().floorHitpoints, []);
	assert.equal(source().goal.visible, false);

	mirror = freezeDeep({ tick: 21, state: mirrorState() });
	finalizedFloor = 20;
	assert.deepEqual(source().floorHitpoints, []);
	assert.deepEqual(source().goal, {
		visible: false,
		ticks: 0,
		coins: 10,
		itemSettings: { coin: 1, tnt: 0 },
	});

	const gameHtml = fs.readFileSync(path.join(__dirname, '../public/client/game.html'), 'latin1');
	assert.match(gameHtml, /drawGoal\(nextPacket\.goal\)/);
	assert.doesNotMatch(gameHtml, /game\.showingGoal/);
});

test('tick-20 floor hit survives tick 21 and projects exactly once after finalization', async () => {
	const { createMirrorRenderSource } = await import(adapterUrl.href);
	const { createPlayerState, createTrashBattleGame } = await import(gameUrl.href);
	const { hitFloor } = await import(entityUrl.href);
	const game = createTrashBattleGame();
	const state = game.initialState();
	state.phase = 'game';
	state.phaseTick = 20;
	state.players['player:keeper'] = createPlayerState({
		id: 'player:keeper', slot: 0, x: 500, y: 1728, onFloor: true,
	});
	const effect = hitFloor(state, state.level.floors.ground, 900);
	assert.equal(effect.tick, 20);
	game.step({ state, getStoppedParticipating: () => [] });
	assert.equal(state.phaseTick, 21);
	assert.equal(state.floorEffects[effect.id].age, 0);

	const mirror = freezeDeep({ tick: 21, state });
	const source = createMirrorRenderSource({
		getMirror: () => mirror,
		getRuntimeStatus: () => ({ finalizedFloor: 20 }),
	});
	assert.deepEqual(source().floorHitpoints, [[0, 1028]]);
	assert.deepEqual(source().floorHitpoints, []);
	assert.equal(state.floorEffects[effect.id].age, 0);
});
