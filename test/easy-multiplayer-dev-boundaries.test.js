'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const EASY_MULTIPLAYER_ROOT = path.resolve(__dirname, '../../Easy-Multiplayer');
const GAME_MODULE = pathToFileURL(path.resolve(
	__dirname,
	'../public/client/js/trash-battle-game.js',
)).href;
const TICK_MS = 50;

function easyMultiplayerModule(relativePath) {
	return pathToFileURL(path.join(EASY_MULTIPLAYER_ROOT, relativePath)).href;
}

test('Trash Battle normal round and automatic next round emit no Easy Multiplayer dev warnings', async () => {
	const [easyModule, transportModule, networkModule, clockModule, trashBattleModule] =
		await Promise.all([
			import(easyMultiplayerModule('EasyMultiplayer.js')),
			import(easyMultiplayerModule('test-harness/MemoryTransport.js')),
			import(easyMultiplayerModule('test-harness/NetworkSim.js')),
			import(easyMultiplayerModule('test-harness/VirtualClock.js')),
			import(GAME_MODULE),
		]);
	const { EasyMultiplayer } = easyModule;
	const { MemoryTransport } = transportModule;
	const { NetworkSim } = networkModule;
	const { VirtualClock } = clockModule;
	const { createTrashBattleGame } = trashBattleModule;
	const clock = new VirtualClock();
	const network = new NetworkSim(clock, { seed: 0x7b04 });
	const baseGame = createTrashBattleGame();
	const participantSlots = new Map([
		['peer-a', 0],
		['peer-b', 1],
	]);
	let startPress = 0;

	assert.deepEqual(baseGame.initialState().players, {});
	assert.deepEqual(baseGame.initialState().slotClaims, {});
	const game = {
		...baseGame,
		step(ctx) {
			baseGame.step(ctx);
			const world = ctx.state;
			// Deterministically model peer-a reaching the configured score after real admission
			// and active simulation have both occurred; win/score/rematch remain production paths.
			if (world.phase === 'game' && world.phaseTick >= 3 && world.winnerSlot === null) {
				const winner = world.players['peer-a'];
				if (winner) winner.coins = world.settings.maxCoins;
			}
		},
	};
	const warnings = [];
	const originalWarn = console.warn;
	console.warn = (...args) => warnings.push(args.map(String).join(' '));
	const sessions = [...participantSlots].map(([id, slot]) => (
		EasyMultiplayer.performanceMode.createSession({
			transport: new MemoryTransport(network, { id }),
			game,
			getLocalInputs: () => ({
				discoverable: true,
				input: {
					claimSlot: slot,
					left: false,
					right: false,
					jump: false,
					hold: false,
					characterChoice: slot,
					presses: {
						left: 0, right: 0, jump: 0, hold: 0,
						start: startPress, rematch: 0,
					},
				},
			}),
			runtimeMode: 'time-sliced',
			tickMs: TICK_MS,
			maxParticipants: 4,
			dev: true,
			advanced: { clock, engine: { syncClock: false } },
		})
	));

	const pump = async (ticks) => {
		for (let tick = 0; tick < ticks; tick += 1) {
			clock.advance(TICK_MS);
			for (const session of sessions) {
				session.pump({ advanceMs: 0, maxTicks: 1 });
				await session.settle();
				clock.advance(0);
			}
		}
	};

	try {
		for (const session of sessions) session.connect();
		await Promise.all(sessions.map((session) => session.ready()));
		assert.equal(sessions.every((session) => session.debug.enabled), true);

		await pump(10);
		assert.equal(sessions.every((session) => (
			session.getMirror().state.phase === 'waiting'
		)), true);

		startPress = 1;
		await pump(145);
		for (const session of sessions) {
			const state = session.getMirror().state;
			assert.equal(state.phase, 'game');
			assert.equal(state.roundStart.started, true);
			assert.deepEqual(state.roundStart.startedSlots, [0, 1]);
			assert.deepEqual(state.slotClaims, { 0: 'peer-a', 1: 'peer-b' });
			assert.deepEqual(Object.keys(state.players).sort(), ['peer-a', 'peer-b']);
		}

		await pump(130);
		assert.deepEqual(sessions.map((session) => session.getMirror().state.phase), [
			'score', 'score',
		]);

		await pump(420);
		assert.deepEqual(sessions.map((session) => {
			const state = session.getMirror().state;
			return { phase: state.phase, round: state.round, slots: state.roundStart.startedSlots };
		}), [
			{ phase: 'game', round: 2, slots: [0, 1] },
			{ phase: 'game', round: 2, slots: [0, 1] },
		]);
		assert.deepEqual(warnings, [], `unexpected Easy Multiplayer dev warning(s):\n${warnings.join('\n')}`);
	} finally {
		console.warn = originalWarn;
		for (const session of sessions) {
			try { session.disconnect(); } catch { /* best-effort test cleanup */ }
		}
	}
});
