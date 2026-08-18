/**
 * trash-battle-em.mjs
 *
 * Webspace-worker Easy Multiplayer runtime for Trash Battle. Mirrors the
 * Breakout precedent (`breakout-em.js`): it drives the EM performance-mode
 * session in TRANSPORT mode (the session talks to peers through the Webspace
 * `WorkerBridgeTransport`, NOT a nested Worker), running the deterministic sim
 * in-thread via the `time-sliced` runtime.
 *
 * It owns the LOCAL intent state (claim slot / character choice / start /
 * rematch / stop-participating) that `easy-multiplayer-session.mjs`
 * `sampleLocalInput()` owns on the standalone page, and combines it with the
 * worker input controller snapshot to produce the same `getLocalInputs` shape.
 */

// The mirror projection is the SHARED one from mirror-render-adapter.mjs.
import { selectMirrorRenderState as selectMirror } from '../mirror-render-adapter.mjs';

// The bundled sim data: URL is injected by the Plaza build via esbuild `define`.
// Falls back to the served package resource when running unbundled.
const BUNDLED_GAME_MODULE_URL = typeof __TRASH_BATTLE_BUNDLED_GAME_MODULE_URL__ === 'string'
	? __TRASH_BATTLE_BUNDLED_GAME_MODULE_URL__
	: null;

export const EASY_MULTIPLAYER_V04_ENTRY = 'https://libs.letsinspire.com/easy_multiplayer/releases/0.4/EasyMultiplayer.js';
export const TRASH_BATTLE_GAME_MODULE_URL = BUNDLED_GAME_MODULE_URL ||
	'https://3dsplaza.com/webspace/packages/games/trash-battle/resources/trash-battle-game.js';
export const TRASH_BATTLE_GAME_EXPORT = 'createTrashBattleGame';
export const TRASH_BATTLE_APP_ID = 'trash-battle-v04';
export const TRASH_BATTLE_DEFAULT_ROOM_ID = '3dsplaza-trash-battle-public-v1';
export const TRASH_BATTLE_TICK_MS = 50;
export const TRASH_BATTLE_MAX_PARTICIPANTS = 4;
export const TRASH_BATTLE_INPUT_DELAY_TICKS = 1;
// EM save-grid: ticks between full-state clone+hash (rollback anchors). Default
// 1 = every tick (per-tick allocation). Raising it makes steady-state gameplay
// cheaper at the cost of a coarser rollback anchor. Left at 1 (no behavior change)
// pending a gameplay-state profile + Rob's tuning call.

/** Copied from breakout-em.js createBreakoutLifecycleClock (renamed). */
export function createTrashBattleLifecycleClock({ now = () => performance.now() } = {}) {
	const handles = new Set();
	let disposed = false;
	return Object.freeze({
		now,
		schedule(delay, callback) {
			if (disposed) return null;
			const handle = { id: null };
			handle.id = setTimeout(() => { handles.delete(handle); if (!disposed) callback(); }, Math.max(0, Number.isFinite(delay) ? delay : 0));
			handles.add(handle);
			return handle;
		},
		cancel(handle) { if (handle && handles.delete(handle)) clearTimeout(handle.id); },
		dispose() { disposed = true; for (const handle of handles) clearTimeout(handle.id); handles.clear(); },
		diagnostics: () => Object.freeze({ disposed, pendingTimerCount: handles.size }),
	});
}

/** Copied VERBATIM from breakout-em.js requireSecureTransportRandomness (message id renamed). */
export function requireSecureTransportRandomness() {
	const secureCrypto = globalThis.crypto;
	if (!secureCrypto || typeof secureCrypto.getRandomValues !== 'function') throw new Error('TRASH_BATTLE_SECURE_RANDOM_REQUIRED');
	if (globalThis.window && typeof globalThis.window.crypto?.getRandomValues !== 'function') {
		Object.defineProperty(globalThis.window, 'crypto', { value: secureCrypto, configurable: true });
	}
	if (globalThis.window && globalThis.window !== globalThis) {
		for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection', 'RTCSessionDescription', 'RTCIceCandidate', 'WebSocket', 'navigator', 'location']) {
			if (globalThis.window[name] == null && globalThis[name] != null) Object.defineProperty(globalThis.window, name, { value: globalThis[name], configurable: true });
		}
	}
}

/**
 * Local intent state, matching easy-multiplayer-session.mjs module state.
 */
function createIntentState() {
	let claimSlot = null;
	let characterChoice = null;
	let startPress = 0;
	let rematchPress = 0;
	let stopParticipatingPending = false;

	return {
		setClaimSlot(slot) {
			const next = Number.isInteger(slot) && slot >= 0 && slot <= 3 ? slot : null;
			stopParticipatingPending = next === null && claimSlot !== null;
			claimSlot = next;
			if (claimSlot === null) characterChoice = null;
		},
		getClaimSlot() { return claimSlot; },
		setCharacter(choice) {
			characterChoice = Number.isInteger(choice) && choice >= 0 && choice <= 3 ? choice : null;
		},
		requestStart() { startPress += 1; return startPress; },
		requestRematch() { rematchPress += 1; return rematchPress; },
		/**
		 * Reproduces easy-multiplayer-session.mjs sampleLocalInput() using the
		 * supplied gameplay controls snapshot.
		 */
		sample(controls) {
			if (stopParticipatingPending) {
				stopParticipatingPending = false;
				return { stopParticipating: true };
			}
			return {
				discoverable: Number.isInteger(claimSlot),
				input: {
					claimSlot,
					characterChoice,
					...controls,
					presses: {
						...controls.presses,
						start: startPress,
						rematch: rematchPress,
					},
				},
			};
		},
	};
}

/**
 * @param {object} options
 * @param {any} options.EasyMultiplayer resolved EM v0.4 namespace
 * @param {any} options.transport a WorkerBridgeTransport instance
 * @param {{ snapshot: () => object }} options.inputController worker input controller
 * @param {string} [options.roomId] only used when transport is absent (tests)
 * @param {string} [options.gameModuleUrl]
 * @param {any} [options.clock]
 * @param {boolean} [options.dev]
 */
export function createTrashBattleEmRuntime({
	EasyMultiplayer,
	transport = null,
	inputController,
	roomId = TRASH_BATTLE_DEFAULT_ROOM_ID,
	gameModuleUrl = TRASH_BATTLE_GAME_MODULE_URL,
	clock = null,
	dev = true,
} = {}) {
	if (!EasyMultiplayer?.performanceMode?.createSession) throw new Error('TRASH_BATTLE_EM_V04_REQUIRED');
	if (!inputController || typeof inputController.snapshot !== 'function') throw new Error('TRASH_BATTLE_INPUT_CONTROLLER_REQUIRED');
	requireSecureTransportRandomness();

	const intents = createIntentState();
	let connected = false;
	let destroyed = false;
	let pumpInFlight = null;
	let disconnectInFlight = null;
	const lifecycleClock = clock || createTrashBattleLifecycleClock();

	const getLocalInputs = () => intents.sample(inputController.snapshot());

	const session = EasyMultiplayer.performanceMode.createSession({
		...(transport ? { transport } : { room: { id: roomId, appId: TRASH_BATTLE_APP_ID } }),
		game: { module: new URL(gameModuleUrl), export: TRASH_BATTLE_GAME_EXPORT },
		getLocalInputs,
		runtimeMode: 'time-sliced',
		tickMs: TRASH_BATTLE_TICK_MS,
		maxParticipants: TRASH_BATTLE_MAX_PARTICIPANTS,
		// NOTE: the deployed EM 0.4 release facade REJECTS `snapshotInterval` as a
		// top-level option (EM_PERF_FACADE_UNKNOWN_OPTION) -> createSession throws
		// -> EM never connects -> the world is stuck on the loading screen. Do NOT
		// pass it here. (If a save-grid tune is ever wanted, it must go through a
		// facade-supported path, verified against the deployed release.)
		advanced: { clock: lifecycleClock, engine: { inputDelay: TRASH_BATTLE_INPUT_DELAY_TICKS } },
		dev,
	});

	// Mirror render source shaped exactly like mirror-render-adapter.mjs
	// createMirrorRenderSource: reads session.getMirror()/getRuntimeStatus().
	let mirrorSource = null;
	const ensureMirrorSource = () => {
		if (!mirrorSource) {
			const acknowledgedFloorEffects = new Set();
			mirrorSource = () => {
				const status = session.getRuntimeStatus?.() ?? {};
				const frame = selectMirror(session.getMirror?.(), {
					confirmedThroughTick: status.finalizedFloor ?? -1,
					localParticipantId: status.localId ?? null,
				});
				if (!frame) return frame;
				const pendingPoints = [];
				const pendingKeys = [];
				for (let index = 0; index < frame.floorEffectKeys.length; index += 1) {
					const key = frame.floorEffectKeys[index];
					if (acknowledgedFloorEffects.has(key)) continue;
					acknowledgedFloorEffects.add(key);
					pendingKeys.push(key);
					pendingPoints.push(frame.floorHitpoints[index]);
				}
				frame.floorEffectKeys = pendingKeys;
				frame.floorHitpoints = pendingPoints;
				return frame;
			};
		}
		return mirrorSource;
	};

	return Object.freeze({
		session,
		localId: () => String(session.getRuntimeStatus?.()?.localId ?? 'trash-battle-local-worker'),
		async connect() {
			if (destroyed) throw new Error('TRASH_BATTLE_RUNTIME_DESTROYED');
			if (!connected) { connected = true; session.connect(); await session.ready(); }
			return true;
		},
		pump() {
			if (destroyed || !connected) return Promise.resolve(null);
			if (pumpInFlight) return pumpInFlight;
			pumpInFlight = Promise.resolve().then(() => session.pump()).finally(() => { pumpInFlight = null; });
			return pumpInFlight;
		},
		getMirrorFrame() {
			return ensureMirrorSource()();
		},
		getMirrorSource() {
			return ensureMirrorSource();
		},
		status: () => session.getRuntimeStatus?.() || null,
		// Intent setters (delegated to by the render host).
		setClaimSlot: (slot) => intents.setClaimSlot(slot),
		getClaimSlot: () => intents.getClaimSlot(),
		setCharacter: (choice) => intents.setCharacter(choice),
		requestStart: () => intents.requestStart(),
		requestRematch: () => intents.requestRematch(),
		diagnostics: () => Object.freeze({ connected, destroyed, pumpInFlight: pumpInFlight !== null, ...lifecycleClock.diagnostics() }),
		disconnect() {
			if (disconnectInFlight) return disconnectInFlight;
			if (destroyed) return Promise.resolve(false);
			destroyed = true;
			disconnectInFlight = Promise.resolve(pumpInFlight).catch(() => null)
				.then(() => session.disconnect())
				.then(() => { lifecycleClock.dispose(); connected = false; return true; });
			return disconnectInFlight;
		},
	});
}
