'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const EASY_MULTIPLAYER_ROOT = path.resolve(__dirname, '../../Easy-Multiplayer');
const TICK_MS = 50;

function easyMultiplayerModule(relativePath) {
	return pathToFileURL(path.join(EASY_MULTIPLAYER_ROOT, relativePath)).href;
}

function inputTick(message) {
	try {
		const packet = JSON.parse(message);
		if (packet.type !== 'em-input') return null;
		return packet.tick ?? packet.startTick ?? packet.fromTick ?? null;
	} catch {
		return null;
	}
}

function isInputEntry(entry) {
	return Number.isInteger(inputTick(entry.msg));
}

function hasReorderedInputDelivery(log) {
	const latestByLink = new Map();
	for (const entry of log) {
		if (entry.event !== 'deliver') continue;
		const tick = inputTick(entry.msg);
		if (!Number.isInteger(tick)) continue;
		const link = `${entry.from}->${entry.to}`;
		const latest = latestByLink.get(link);
		if (Number.isInteger(latest) && tick < latest) return true;
		latestByLink.set(link, Math.max(latest ?? tick, tick));
	}
	return false;
}

test('Easy Multiplayer sessions converge after delay, loss, reordering, and reconnect', async () => {
	const [easyModule, sessionModule, transportModule, networkModule, clockModule] = await Promise.all([
		import(easyMultiplayerModule('EasyMultiplayer.js')),
		import(easyMultiplayerModule('runtime/session/performance-mode-session.js')),
		import(easyMultiplayerModule('test-harness/MemoryTransport.js')),
		import(easyMultiplayerModule('test-harness/NetworkSim.js')),
		import(easyMultiplayerModule('test-harness/VirtualClock.js')),
	]);
	const { entityTable, schemaRecord, schemaScalar, schemaTable } =
		easyModule.EasyMultiplayer.performanceMode;
	const { createPerformanceModeSession } = sessionModule;
	const { MemoryTransport } = transportModule;
	const { NetworkSim } = networkModule;
	const { VirtualClock } = clockModule;
	const clock = new VirtualClock();
	const network = new NetworkSim(clock, { seed: 0x7a45b });
	const controls = new Map([
		['peer-a', 1],
		['peer-b', 2],
		['peer-c', 3],
	]);
	let impairing = true;

	const schema = {
		players: schemaTable(schemaRecord({
			position: schemaScalar('number'),
			updates: schemaScalar('number'),
		}), { id: 'string', order: 'id' }),
	};
	const initialState = () => ({
		players: entityTable({}, { id: 'string', order: 'id' }),
	});
	const step = (ctx) => {
		class Player {
			static table = 'players';
			bind(record, metadata) {
				this.state = record;
				this.id = metadata.id;
			}
		}
		const world = ctx.world();
		world.discoverParticipants(() => true, 4);
		for (const participantId of world.participants()) {
			let player = world.get(Player, participantId);
			if (!player) player = world.spawn(Player, participantId, { position: 0, updates: 0 });
			const sampled = world.input(participantId);
			const input = sampled?.input ?? sampled ?? {};
			player.state.position += input.axis ?? 0;
			player.state.updates += 1;
		}
	};
	const sessions = [...controls].map(([id]) => createPerformanceModeSession({
		transport: new MemoryTransport(network, {
			id,
			heartbeat: { intervalMs: TICK_MS, timeoutMs: TICK_MS * 8, sweepMs: TICK_MS },
		}),
		runtimeMode: 'time-sliced',
		tickMs: TICK_MS,
		clock,
		maxParticipants: 4,
		participationRetention: true,
		engine: {
			syncClock: false,
			attendanceInterval: TICK_MS,
			attendanceTimeout: TICK_MS * 8,
		},
		schema,
		initialState,
		step,
		getLocalInputs: () => ({
			discoverable: true,
			input: {
				axis: impairing
					? ((Math.floor(clock.now() / TICK_MS) + controls.get(id)) % 3) - 1
					: 0,
			},
		}),
	}));

	const pump = async (ticks) => {
		await Promise.all(sessions.map((session) => session.ready()));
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
		network.setDefaultLink({ latency: 35, jitter: 180, dropRate: 0.12 });
		await pump(90);

		// A real halt removes peer-b from the transport, dropping in-flight traffic.
		sessions[1].disconnect();
		await pump(14);
		const reconnectedAt = clock.now();
		sessions[1].connect();
		await pump(100);

		const impairedLog = network.log().slice();
		assert.ok(
			impairedLog.some((entry) => entry.reason === 'loss' && isInputEntry(entry)),
			'seeded loss drops at least one em-input packet',
		);
		assert.ok(
			impairedLog.some((entry) => entry.reason === 'no-target' && isInputEntry(entry)),
			'disconnect drops an em-input packet addressed to the absent peer',
		);
		assert.ok(hasReorderedInputDelivery(impairedLog), 'jitter reorders input delivery');
		const postReconnectInputs = impairedLog.filter((entry) => (
			entry.at >= reconnectedAt && entry.event === 'deliver' && isInputEntry(entry)
		));
		assert.ok(
			postReconnectInputs.some((entry) => entry.from === 'peer-b'),
			'post-reconnect em-input traffic is delivered from peer-b',
		);
		assert.ok(
			postReconnectInputs.some((entry) => entry.to === 'peer-b'),
			'post-reconnect em-input traffic is delivered to peer-b',
		);

		// Stop changing controls and drain over a clean link so every correction can settle.
		impairing = false;
		network.setDefaultLink({ latency: 20, jitter: 0, dropRate: 0 });
		await pump(260);

		const canonicalStates = sessions.map((session) => Object.fromEntries(
			Object.keys(schema).map((tableName) => [
				tableName,
				[...session.mirror.table(tableName).entries()]
					.sort(([left], [right]) => left.localeCompare(right)),
			]),
		));
		assert.deepEqual(
			canonicalStates[0].players.map(([id]) => id),
			['peer-a', 'peer-b', 'peer-c'],
			'all connected and reconnected participants reached canonical state',
		);
		for (const [, player] of canonicalStates[0].players) {
			assert.deepEqual(Object.keys(player).sort(), ['position', 'updates']);
			assert.equal(Number.isFinite(player.position), true);
			assert.ok(player.updates > 0);
		}
		assert.deepEqual(canonicalStates[1], canonicalStates[0]);
		assert.deepEqual(canonicalStates[2], canonicalStates[0]);
	} finally {
		for (const session of sessions) {
			try { session.disconnect(); } catch { /* best-effort test cleanup */ }
		}
	}
});
