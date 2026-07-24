'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');

const EASY_MULTIPLAYER_ROOT = path.resolve(__dirname, '../../Easy-Multiplayer');
const SESSION_MODULE = pathToFileURL(path.resolve(
	__dirname,
	'../public/client/js/easy-multiplayer-session.mjs',
)).href;
const GAME_MODULE = pathToFileURL(path.resolve(
	__dirname,
	'../public/client/js/trash-battle-game.js',
)).href;
const GAME_PAGE = pathToFileURL(path.resolve(__dirname, '../public/client/game.html')).href;
const TICK_MS = 50;

function easyMultiplayerModule(relativePath) {
	return pathToFileURL(path.join(EASY_MULTIPLAYER_ROOT, relativePath)).href;
}

test('production Trash Battle module reference boots in worker runtime without fallback', async () => {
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
	const network = new NetworkSim(clock, { seed: 0x74b });
	const transport = new MemoryTransport(network, { id: 'worker-peer' });
	const workerEntry = new URL(
		'tests/fixtures/performance-mode/generic-worker-bus.js',
		pathToFileURL(`${EASY_MULTIPLAYER_ROOT}/`),
	);
	let productionConfig = null;
	let runtimeOptions = null;
	const EasyMultiplayer = {
		performanceMode: {
			createSession(config) {
				productionConfig = config;
				const { room, ...withoutRoom } = config;
				runtimeOptions = {
					...withoutRoom,
					transport,
					advanced: {
						clock,
						workerBootTimeoutMs: 10_000,
						workerFactory: () => {
							const worker = new Worker(workerEntry);
							worker.unref();
							return worker;
						},
					},
				};
				return RealEasyMultiplayer.performanceMode.createSession(runtimeOptions);
			},
		},
	};

	const { config, session } = createTrashBattleSession({
		EasyMultiplayer,
		roomId: 'worker-runtime-room',
		pageUrl: GAME_PAGE,
	});
	try {
		assert.equal(config, productionConfig);
		assert.deepEqual(config.game, {
			module: GAME_MODULE,
			export: 'createTrashBattleGame',
		});
		assert.equal(Object.hasOwn(config, 'runtimeMode'), false);
		assert.equal(Object.hasOwn(runtimeOptions, 'runtimeMode'), false);

		session.connect();
		await session.ready();
		let status = session.getRuntimeStatus();
		assert.equal(status.runtimeMode, 'worker-multi-bus');
		assert.equal(status.runtimeFallback, null);

		for (let tick = 0; tick < 12; tick += 1) {
			clock.advance(TICK_MS);
			session.pump({ advanceMs: 0, maxTicks: 1 });
			await session.settle();
			clock.advance(0);
		}
		status = session.getRuntimeStatus();
		const mirror = session.getMirror();
		assert.equal(status.runtimeMode, 'worker-multi-bus');
		assert.equal(status.runtimeFallback, null);
		assert.ok(status.tick >= 1, 'worker runtime advances canonical ticks');
		assert.equal(mirror.state.phase, 'waiting');
		assert.ok(mirror.state.phaseTick >= 1, 'worker loaded and stepped the Trash Battle factory');
		assert.deepEqual(mirror.state.players, {});
		assert.deepEqual(mirror.state.slotClaims, {});
	} finally {
		try { session.disconnect(); } catch { /* best-effort worker cleanup */ }
		const rawSession = session.advanced?.session;
		for (const pooled of rawSession?._workerPool ?? []) {
			try { pooled.host?.terminate?.(); } catch { /* best-effort worker cleanup */ }
		}
		try { rawSession?._workerHost?.terminate?.(); } catch { /* best-effort worker cleanup */ }
	}
});
