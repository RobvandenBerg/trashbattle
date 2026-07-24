'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const EASY_MULTIPLAYER_ROOT = path.resolve(__dirname, '../../Easy-Multiplayer');
const SESSION_MODULE = pathToFileURL(path.resolve(
	__dirname,
	'../public/client/js/easy-multiplayer-session.mjs',
)).href;
const GAME_PAGE = pathToFileURL(path.resolve(__dirname, '../public/client/game.html')).href;
const TICK_MS = 50;

function easyMultiplayerModule(relativePath) {
	return pathToFileURL(path.join(EASY_MULTIPLAYER_ROOT, relativePath)).href;
}

function createControls(slot) {
	return {
		claimSlot: slot,
		characterChoice: slot,
		left: false,
		right: false,
		jump: false,
		hold: false,
		presses: { left: 0, right: 0, jump: 0, hold: 0, start: 1, rematch: 0 },
	};
}

test('production Trash Battle queries keep common-input rollback noise bounded', async (t) => {
	const [easyModule, transportModule, networkModule, clockModule, sessionModule] =
		await Promise.all([
			import(easyMultiplayerModule('EasyMultiplayer.js')),
			import(easyMultiplayerModule('test-harness/MemoryTransport.js')),
			import(easyMultiplayerModule('test-harness/NetworkSim.js')),
			import(easyMultiplayerModule('test-harness/VirtualClock.js')),
			import(SESSION_MODULE),
		]);
	const { EasyMultiplayer: RealEasyMultiplayer } = easyModule;
	const { MemoryTransport } = transportModule;
	const { NetworkSim } = networkModule;
	const { VirtualClock } = clockModule;
	const { createTrashBattleSession } = sessionModule;
	const clock = new VirtualClock();
	const network = new NetworkSim(clock, { seed: 0x7b011 });
	const controls = {
		'peer-a': createControls(0),
		'peer-b': createControls(1),
	};
	const sessions = [];

	for (const id of Object.keys(controls)) {
		const transport = new MemoryTransport(network, { id });
		const EasyMultiplayer = {
			performanceMode: {
				createSession(config) {
					const { room, ...productionConfig } = config;
					assert.equal(room.id, 'rollback-noise-room');
					assert.equal(productionConfig.game.export, 'createTrashBattleGame');
					return RealEasyMultiplayer.performanceMode.createSession({
						...productionConfig,
						transport,
						getLocalInputs: () => ({
							discoverable: true,
							input: structuredClone(controls[id]),
						}),
						runtimeMode: 'time-sliced',
						advanced: { clock, engine: { syncClock: false } },
					});
				},
			},
		};
		const { session } = createTrashBattleSession({
			EasyMultiplayer,
			roomId: 'rollback-noise-room',
			pageUrl: GAME_PAGE,
		});
		sessions.push(session);
	}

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
	const rollbackCount = () => sessions.reduce(
		(total, session) => total + (session.getRuntimeStatus().rollbackCount ?? 0),
		0,
	);
	const measure = async (name, mutate, ticks = 30) => {
		const before = rollbackCount();
		mutate();
		await pump(ticks);
		const count = rollbackCount() - before;
		t.diagnostic(`${name}: ${count} rollback(s)`);
		return count;
	};

	try {
		for (const session of sessions) session.connect();
		await Promise.all(sessions.map((session) => session.ready()));
		await pump(145);
		assert.equal(sessions.every((session) => session.getMirror().state.phase === 'game'), true);

		controls['peer-a'].right = true;
		controls['peer-b'].right = true;
		await pump(20);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const steadyMovement = await measure('steady movement', () => {}, 35);
		assert.equal(steadyMovement, 0);

		network.setDefaultLink({ latency: 0, jitter: 0, dropRate: 0 });
		controls['peer-a'].right = false;
		controls['peer-b'].right = false;
		controls['peer-a'].jump = true;
		await pump(20);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const heldJump = await measure('held jump', () => {}, 35);
		assert.equal(heldJump, 0);

		network.setDefaultLink({ latency: 0, jitter: 0, dropRate: 0 });
		controls['peer-a'].jump = false;
		await pump(30);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const jumpEdge = await measure('late jump edge', () => {
			controls['peer-b'].jump = true;
			controls['peer-b'].presses.jump += 1;
		}, 35);
		assert.ok(jumpEdge >= 1 && jumpEdge <= 3, `late jump edge rollbacks: ${jumpEdge}`);

		network.setDefaultLink({ latency: 0, jitter: 0, dropRate: 0 });
		await pump(35);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const holdEdge = await measure('discrete hold edge', () => {
			controls['peer-b'].hold = true;
			controls['peer-b'].presses.hold += 1;
		}, 35);
		assert.ok(holdEdge <= 1, `hold edge rollbacks: ${holdEdge}`);
		network.setDefaultLink({ latency: 0, jitter: 0, dropRate: 0 });
		await pump(35);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const rematchEdge = await measure('discrete rematch edge', () => {
			controls['peer-b'].presses.rematch += 1;
		}, 35);
		assert.ok(rematchEdge <= 1, `rematch edge rollbacks: ${rematchEdge}`);

		network.setDefaultLink({ latency: 0, jitter: 0, dropRate: 0 });
		await pump(35);
		network.setDefaultLink({ latency: 220, jitter: 0, dropRate: 0 });
		const lateRelevant = await measure('late movement-axis edge', () => {
			controls['peer-b'].jump = false;
			controls['peer-b'].left = true;
			controls['peer-b'].presses.left += 1;
		}, 40);
		assert.ok(lateRelevant >= 1 && lateRelevant <= 3, `late axis rollbacks: ${lateRelevant}`);
	} finally {
		for (const session of sessions) {
			try { session.disconnect(); } catch { /* best-effort test cleanup */ }
		}
	}
});
