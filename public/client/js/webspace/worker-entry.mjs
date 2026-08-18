/**
 * worker-entry.mjs
 *
 * Webspace content-Worker entry for the Trash Battle port. Mirrors the Breakout
 * precedent (`breakout.js`): it builds an OffscreenCanvas-backed CanvasTexture
 * screen, wires the SHARED Trash Battle renderer + input hit-testing to it
 * through a worker RenderHost, drives an Easy Multiplayer session over the
 * Webspace `WorkerBridgeTransport`, and exposes the Webspace lifecycle globals
 * (Start / animate / ReceiveInteraction / GetSceneDataToSend / ReceiveSceneData
 * / Teardown).
 *
 * The renderer and the sim are REUSED, never reimplemented:
 *   - drawing / hit-testing: trash-battle-render.mjs + trash-battle-input.mjs
 *   - deterministic sim: trash-battle-game.js (inlined by the Plaza build as a
 *     data: URL define, else fetched from the package resources).
 */

import * as THREE from 'three';

import { renderFrame, renderProfile } from '../trash-battle-render.mjs';
import { pointerActivate, pointerMove, handleKey } from '../trash-battle-input.mjs';
import { createWorkerImageCache } from './worker-image-cache.mjs';
import { createWorkerInputController } from './worker-input-controller.mjs';
import { createWorkerRenderHost } from './worker-render-host.mjs';
import { createSceneGraphImageCache } from './scenegraph-image-cache.mjs';
import { createSceneGraphRenderHost } from './scenegraph-render-host.mjs';
import { createTrashBattleEmRuntime, EASY_MULTIPLAYER_V04_ENTRY } from './trash-battle-em.mjs';

export const TRASH_BATTLE_PACKAGE_ID = 'com.3dsplaza.trash-battle';
export const TRASH_BATTLE_PACKAGE_VERSION = '0.1.0';
export { EASY_MULTIPLAYER_V04_ENTRY };

const BRIDGE_NAMESPACE = 'content:trash-battle-em';
const WORKER_BRIDGE_TRANSPORT_URL = 'https://client.webspacebrowser.com/js/Networking/WorkerBridgeTransport.js';
const SCREEN_INTERACTION_ID = 'Trash Battle Screen';

// Game area aspect is 2730:2048 (~4:3). The draw surface carries that aspect.
const SCREEN_WIDTH = 1024;
const SCREEN_HEIGHT = 768;
// Pane placement in world units (shared by the canvas-texture pane AND the
// scene-graph container so both variants occupy the exact same footprint).
const SCREEN_WORLD_WIDTH = 5.0;
const SCREEN_WORLD_HEIGHT = SCREEN_WORLD_WIDTH * SCREEN_HEIGHT / SCREEN_WIDTH;
const SCREEN_POSITION = Object.freeze([0, 2.3, -6]);
// IMPORTANT: `import.meta.url` is NOT reliable in the Webspace content worker
// (es-module-shims leaves it undefined, and `new URL('./', undefined)` throws
// "Invalid URL" at module eval, killing the worker before it can render). So the
// base must be an explicit absolute URL, overridable via configuration.
const DEFAULT_RESOURCE_BASE_URL = 'https://3dsplaza.com/webspace/packages/games/trash-battle/resources/';

// The Plaza build inlines the atlas page, backgrounds and ui images as `data:`
// URLs, plus the sprite manifest JSON. The content worker CSP is
// `connect-src blob: data:`, so https asset fetches are BLOCKED; these bundled
// `data:` assets are the real (CSP-allowed) load path. `typeof` guards keep the
// module importable in the standalone/tests where the defines are absent.
const BUNDLED_ASSETS = typeof __TRASH_BATTLE_BUNDLED_ASSETS__ === 'object' ? __TRASH_BATTLE_BUNDLED_ASSETS__ : null;
const BUNDLED_SPRITE_MANIFEST = typeof __TRASH_BATTLE_SPRITE_MANIFEST__ === 'object' ? __TRASH_BATTLE_SPRITE_MANIFEST__ : null;

/**
 * Scene-data bridge. COPIED from breakout.js createBreakoutSceneDataBridge with
 * the namespace changed to `content:trash-battle-em`; the transport batching /
 * presence protocol is identical.
 */
export function createTrashBattleSceneDataBridge(scope) {
	let connected = false;
	let destroyed = false;
	let lastPresenceSent = 0;
	let outbox = [];
	const listeners = new Set();
	const knownPeers = new Set();
	const localId = () => String(scope.myId || 'trash-battle-local-worker');
	const emit = (message) => {
		for (const listener of listeners) listener({ data: structuredClone(message) });
	};
	const queue = (message) => {
		if (destroyed) return;
		if (message.type === 'webspace-worker-bridge:connect') connected = true;
		else {
			if (message.type === 'webspace-worker-bridge:disconnect') connected = false;
			outbox.push(structuredClone(message));
		}
	};
	const addEventListener = (type, listener) => {
		if (destroyed) return () => {};
		if (type !== 'message') throw new Error('Trash Battle bridge only supports message listeners');
		listeners.add(listener);
		return () => listeners.delete(listener);
	};
	const receive = (from, dataArray) => {
		if (destroyed) return;
		for (const batch of dataArray || []) {
			if (batch?.type !== 'webspace-worker-bridge-batch' || batch.namespace !== BRIDGE_NAMESPACE) continue;
			for (const message of batch.messages || []) {
				if (!message || message.namespace !== BRIDGE_NAMESPACE) continue;
				const peerId = String(message.localId || message.from || from);
				if (!peerId || peerId === localId()) continue;
				if (message.type === 'webspace-worker-bridge:connect') {
					if (!knownPeers.has(peerId)) {
						knownPeers.add(peerId);
						emit({ type: 'webspace-worker-bridge:peer-joined', namespace: BRIDGE_NAMESPACE, peerId });
					}
				} else if (message.type === 'webspace-worker-bridge:disconnect') {
					if (knownPeers.delete(peerId)) emit({ type: 'webspace-worker-bridge:peer-left', namespace: BRIDGE_NAMESPACE, peerId });
				} else if (message.type === 'webspace-worker-bridge:broadcast') {
					emit({ type: 'webspace-worker-bridge:message', namespace: BRIDGE_NAMESPACE, from: peerId, payload: message.payload });
				} else if (message.type === 'webspace-worker-bridge:send' && String(message.to) === localId()) {
					emit({ type: 'webspace-worker-bridge:message', namespace: BRIDGE_NAMESPACE, from: peerId, payload: message.payload });
				} else if (message.type === 'webspace-worker-bridge:clock' && String(message.to) === localId()) {
					emit({ type: 'webspace-worker-bridge:clock', namespace: BRIDGE_NAMESPACE, from: peerId, payload: message.payload });
				}
			}
		}
	};
	const send = () => {
		if (destroyed) return null;
		const now = typeof scope.__trashBattleBridgeNow === 'function' ? scope.__trashBattleBridgeNow() : Date.now();
		const messages = [];
		if (connected && now - lastPresenceSent > 500) {
			lastPresenceSent = now;
			messages.push({ type: 'webspace-worker-bridge:connect', namespace: BRIDGE_NAMESPACE, localId: localId() });
		}
		messages.push(...outbox);
		outbox = [];
		return messages.length ? { type: 'webspace-worker-bridge-batch', namespace: BRIDGE_NAMESPACE, messages } : null;
	};
	const destroy = () => {
		destroyed = true;
		connected = false;
		outbox = [];
		listeners.clear();
		knownPeers.clear();
	};
	const diagnostics = () => Object.freeze({ destroyed, connected, listenerCount: listeners.size, peerCount: knownPeers.size, outboxCount: outbox.length });
	return { localId, queue, addEventListener, receive, send, destroy, diagnostics };
}

function createCanvasScreen(scope) {
	const canvas = scope.window?.createCanvas?.() || new OffscreenCanvas(SCREEN_WIDTH, SCREEN_HEIGHT);
	canvas.width = SCREEN_WIDTH;
	canvas.height = SCREEN_HEIGHT;
	const ctx = canvas.getContext('2d');
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.needsUpdate = true;
	const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
	material.userData = { webspaceCanvasTextureColorSpace: 'srgb' };
	const worldWidth = SCREEN_WORLD_WIDTH;
	const worldHeight = SCREEN_WORLD_HEIGHT;
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(worldWidth, worldHeight), material);
	mesh.name = 'trash-battle-screen';
	mesh.position.set(SCREEN_POSITION[0], SCREEN_POSITION[1], SCREEN_POSITION[2]);
	mesh.userData = {
		webspaceInteractive: true,
		webspacePointerCapture: true,
		webspaceKeyboardInput: true,
		webspaceCanvasTextureColorSpace: 'srgb',
		interactionId: SCREEN_INTERACTION_ID,
	};
	const frame = new THREE.Mesh(
		new THREE.BoxGeometry(worldWidth + 0.3, worldHeight + 0.3, 0.18),
		new THREE.MeshStandardMaterial({ color: 0x20242b, metalness: 0.35, roughness: 0.42 }),
	);
	frame.name = 'trash-battle-screen-frame';
	frame.position.set(0, 2.3, -6.12);
	return { mode: 'canvas', canvas, ctx, texture, material, mesh, frame };
}

/**
 * Scene-graph screen: a THREE.Group placed at the SAME transform the canvas
 * pane used, into which the scene-graph 2D context emits its quads. There is no
 * CanvasTexture and no per-frame whole-canvas upload. A single INVISIBLE
 * interactive quad (identical geometry/orientation/userData to the canvas pane)
 * covers the container so pointer/keyboard hit-testing maps uv->pixel exactly as
 * the canvas path does. The dark frame Box is kept for visual parity.
 */
function createSceneGraphScreen() {
	const worldWidth = SCREEN_WORLD_WIDTH;
	const worldHeight = SCREEN_WORLD_HEIGHT;
	const container = new THREE.Group();
	container.name = 'trash-battle-screen-scenegraph';
	container.position.set(SCREEN_POSITION[0], SCREEN_POSITION[1], SCREEN_POSITION[2]);

	// Invisible interactive quad: same PlaneGeometry footprint as the canvas
	// pane, so the host's raycast uv->pixel convention is unchanged.
	const interactiveMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
	const interactive = new THREE.Mesh(new THREE.PlaneGeometry(worldWidth, worldHeight), interactiveMaterial);
	interactive.name = 'trash-battle-screen-interactive';
	interactive.position.set(SCREEN_POSITION[0], SCREEN_POSITION[1], SCREEN_POSITION[2] - 0.001);
	interactive.renderOrder = -1;
	interactive.userData = {
		webspaceInteractive: true,
		webspacePointerCapture: true,
		webspaceKeyboardInput: true,
		interactionId: SCREEN_INTERACTION_ID,
	};

	const frame = new THREE.Mesh(
		new THREE.BoxGeometry(worldWidth + 0.3, worldHeight + 0.3, 0.18),
		new THREE.MeshStandardMaterial({ color: 0x20242b, metalness: 0.35, roughness: 0.42 }),
	);
	frame.name = 'trash-battle-screen-frame';
	frame.position.set(0, 2.3, -6.12);
	return { mode: 'scenegraph', container, interactive, frame, worldWidth, worldHeight };
}

function createScreens({ scope, configuration }) {
	const scene = configuration.parent?.add ? configuration.parent : new THREE.Scene();
	scope.scene = scene;
	if (!scope.camera) {
		const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 100);
		camera.position.set(0, 2.3, 8.5);
		camera.lookAt(0, 2.3, -6);
		scope.camera = camera;
	}
	if (configuration.reviewWorld === true) {
		scene.background = new THREE.Color(0x0d1b2a);
		scene.add(new THREE.HemisphereLight(0xd7f8ff, 0x08101f, 2.4));
		const light = new THREE.DirectionalLight(0xffffff, 3.2);
		light.position.set(-3, 7, 6);
		scene.add(light);
	}
	if (configuration.renderMode === 'scenegraph') {
		const screen = createSceneGraphScreen();
		scene.add(screen.frame, screen.container, screen.interactive);
		return { scene, screen };
	}
	const screen = createCanvasScreen(scope);
	scene.add(screen.frame, screen.mesh);
	return { scene, screen };
}

export function bootTrashBattleObject({ scope = globalThis, configuration = scope.TRASH_BATTLE_CONFIGURATION || {} } = {}) {
	// handleKey's game-state branch references a bare `window`; ensure it resolves
	// to an object in the worker so the (falsy) trashBattleLocalInputController
	// guard cannot throw a ReferenceError. Gameplay input is driven directly
	// through the worker input controller below.
	if (typeof globalThis.window === 'undefined') {
		globalThis.window = scope.window || scope;
	}

	const sceneGraphMode = configuration.renderMode === 'scenegraph';
	const display = createScreens({ scope, configuration });
	const resourceBaseUrl = configuration.resourceBaseUrl || DEFAULT_RESOURCE_BASE_URL;
	const imageCache = sceneGraphMode
		? createSceneGraphImageCache({
			THREE,
			baseUrl: resourceBaseUrl,
			bundledAssets: BUNDLED_ASSETS,
			bundledManifest: BUNDLED_SPRITE_MANIFEST,
		})
		: createWorkerImageCache({
			baseUrl: resourceBaseUrl,
			bundledAssets: BUNDLED_ASSETS,
			bundledManifest: BUNDLED_SPRITE_MANIFEST,
		});
	const inputController = createWorkerInputController();
	const bridge = createTrashBattleSceneDataBridge(scope);

	let runtime = null;
	let destroyed = false;
	let frameInFlight = null;

	// A stable proxy so the RenderHost (and the loading-screen frame) exist from
	// boot; it forwards to the real EM runtime once connected, and stays inert
	// (null mirror -> loading screen, no-op intents) until then.
	// Diagnostics counters (read by the input debug log below).
	const intentDiag = { start: 0, rematch: 0, lastClaim: undefined };
	const runtimeProxy = Object.freeze({
		getMirrorFrame: () => (runtime ? runtime.getMirrorFrame() : null),
		localId: () => (runtime ? runtime.localId() : null),
		setClaimSlot: (slot) => { intentDiag.lastClaim = slot; return runtime?.setClaimSlot(slot); },
		setCharacter: (choice) => runtime?.setCharacter(choice),
		requestStart: () => { intentDiag.start += 1; return runtime?.requestStart(); },
		requestRematch: () => { intentDiag.rematch += 1; return runtime?.requestRematch(); },
		status: () => (runtime ? runtime.status() : null),
		pump: () => (runtime ? runtime.pump() : Promise.resolve(null)),
	});

	const host = sceneGraphMode
		? createSceneGraphRenderHost({
			THREE,
			scene: display.scene,
			container: display.screen.container,
			canvasWidth: SCREEN_WIDTH,
			canvasHeight: SCREEN_HEIGHT,
			worldWidth: SCREEN_WORLD_WIDTH,
			worldHeight: SCREEN_WORLD_HEIGHT,
			imageCache,
			runtime: runtimeProxy,
			inputController,
		})
		: createWorkerRenderHost({
			ctx: display.screen.ctx,
			canvasWidth: SCREEN_WIDTH,
			canvasHeight: SCREEN_HEIGHT,
			imageCache,
			runtime: runtimeProxy,
			inputController,
		});

	const connectRuntime = Promise.all([
		import(EASY_MULTIPLAYER_V04_ENTRY),
		import(WORKER_BRIDGE_TRANSPORT_URL),
	]).then(async ([{ EasyMultiplayer }, { WorkerBridgeTransport }]) => {
		const transport = new WorkerBridgeTransport({
			localId: bridge.localId(),
			namespace: BRIDGE_NAMESPACE,
			postMessage: bridge.queue,
			addEventListener: bridge.addEventListener,
		});
		runtime = createTrashBattleEmRuntime({
			EasyMultiplayer,
			transport,
			inputController,
			dev: configuration.dev !== false,
		});
		await runtime.connect();
		return runtime;
	});

	const ready = Promise.all([imageCache.preload(), connectRuntime])
		.then(() => runtime)
		.catch((error) => {
			console.error('Trash Battle Webspace startup failed', error);
			return null;
		});


	// --- profiler: splits each frame into EM (sim/rollback/mirror) vs render
	// (model sync vs canvas draw), logged to the console every few seconds so we
	// can see where the compute goes. Toggle with configuration.profile (default
	// on in dev).
	const perfNow = () => (globalThis.performance && globalThis.performance.now ? globalThis.performance.now() : Date.now());
	// Explicit `profile:true` forces profiling on even with dev:false; otherwise
	// it defaults on only in dev.
	const PROFILE_ENABLED = configuration.profile === true
		|| (configuration.profile !== false && configuration.dev !== false);
	const PROFILE_INTERVAL_MS = Number.isFinite(configuration.profileIntervalMs) ? configuration.profileIntervalMs : 3000;
	const newProf = () => ({ frames: 0, em: 0, emMax: 0, render: 0, sync: 0, syncMax: 0, draw: 0, drawMax: 0, over16: 0, over33: 0, worstTotal: 0, worstWhere: '', windowStart: perfNow() });
	let prof = newProf();
	function profileRecord(emMs, renderMs) {
		const syncMs = renderProfile.syncMs || 0;
		const drawMs = Math.max(0, renderMs - syncMs);
		const total = emMs + renderMs;
		prof.frames += 1;
		prof.em += emMs; if (emMs > prof.emMax) prof.emMax = emMs;
		prof.render += renderMs;
		prof.sync += syncMs; if (syncMs > prof.syncMax) prof.syncMax = syncMs;
		prof.draw += drawMs; if (drawMs > prof.drawMax) prof.drawMax = drawMs;
		if (total > 16.7) prof.over16 += 1;
		if (total > 33.3) prof.over33 += 1;
		if (total > prof.worstTotal) {
			prof.worstTotal = total;
			// Attribute the worst frame to its dominant stage.
			prof.worstWhere = emMs >= Math.max(syncMs, drawMs) ? 'EM' : (drawMs >= syncMs ? 'draw' : 'sync');
		}
		const nowMs = perfNow();
		const elapsed = nowMs - prof.windowStart;
		if (elapsed >= PROFILE_INTERVAL_MS && prof.frames > 0) {
			const f = prof.frames;
			const fps = (f / elapsed) * 1000;
			console.log(
				`[TrashBattle perf] ${f}f ${fps.toFixed(0)}fps/${(elapsed / 1000).toFixed(1)}s phase=${renderProfile.phase} | `
				+ `EM ${(prof.em / f).toFixed(2)}avg/${prof.emMax.toFixed(1)}max | `
				+ `sync ${(prof.sync / f).toFixed(2)}avg/${prof.syncMax.toFixed(1)}max | `
				+ `draw ${(prof.draw / f).toFixed(2)}avg/${prof.drawMax.toFixed(1)}max | `
				+ `dropped ${prof.over16}(>16ms) ${prof.over33}(>33ms) | worst ${prof.worstTotal.toFixed(1)}ms in ${prof.worstWhere}`,
			);
			prof = newProf();
		}
	}

	function frame() {
		if (destroyed) return Promise.resolve(false);
		if (frameInFlight) return frameInFlight;
		const tStart = PROFILE_ENABLED ? perfNow() : 0;
		frameInFlight = Promise.resolve(runtimeProxy.pump())
			.then(() => {
				if (destroyed) return false;
				const tAfterPump = PROFILE_ENABLED ? perfNow() : 0;
				if (sceneGraphMode) {
					// No CanvasTexture: reset the draw counter, emit quads, then hide
					// any pooled quads left over from a busier previous frame.
					host.beginFrame();
					renderFrame(host, host.now());
					host.endFrame();
				} else {
					renderFrame(host, host.now());
					display.screen.texture.needsUpdate = true;
				}
				if (PROFILE_ENABLED) profileRecord(tAfterPump - tStart, perfNow() - tAfterPump);
				return true;
			})
			.catch((error) => {
				console.error('Trash Battle frame failed', error);
				return false;
			})
			.finally(() => { frameInFlight = null; });
		return frameInFlight;
	}

	function pixelFromUv(uv) {
		if (!uv || !Number.isFinite(uv.x) || !Number.isFinite(uv.y)) return null;
		// uv in 0..1, origin top-left, NO y-flip (the renderer draws with a
		// top-left origin so uv maps straight to canvas pixels).
		return { x: uv.x * SCREEN_WIDTH, y: uv.y * SCREEN_HEIGHT };
	}

	function receiveInteraction(event) {
		if (destroyed || !host || !event) return false;
		const type = event.type;
		if (type === 'keydown' || type === 'keyup') {
			const releasing = type === 'keyup';
			// Forward to the SHARED handleKey. In lobby/select it drives joins and
			// character selection; in the game state it routes gameplay intent to
			// host.sendKeyDown/sendKeyUp, which feed the worker input controller
			// (the single source for the EM input sampler). No double-drive.
			const keyFunction = inputController.keyFunctionForEvent(event);
			if (keyFunction) handleKey(host, keyFunction, releasing);
			return keyFunction !== null;
		}
		if (event.interactionId !== SCREEN_INTERACTION_ID) return false;
		if (type === 'pointerdown') {
			const point = pixelFromUv(event.uv);
			if (point) {
				const startBefore = intentDiag.start;
				pointerActivate(host, point.x, point.y);
				if (PROFILE_ENABLED) {
					const mf = runtimeProxy.getMirrorFrame();
					const players = (mf && mf.players ? mf.players : []).filter(Boolean).length;
					console.log(
						`[TrashBattle input] pointerdown uv=(${event.uv.x.toFixed(3)},${event.uv.y.toFixed(3)}) `
						+ `px=(${point.x.toFixed(0)},${point.y.toFixed(0)}) phase=${mf ? mf.presentationPhase : '?'} `
						+ `players=${players} claim=${String(intentDiag.lastClaim)} `
						+ `start=${intentDiag.start > startBefore ? 'FIRED' : 'no'}`,
					);
				}
			}
			return true;
		}
		if (type === 'pointermove') {
			const point = pixelFromUv(event.uv);
			if (point) pointerMove(host, point.x, point.y);
			return true;
		}
		if (type === 'pointerup' || type === 'pointercancel') return true;
		return false;
	}

	const previousAnimate = scope.animate;
	const previousReceiveInteraction = scope.ReceiveInteraction;
	const previousGetSceneDataToSend = scope.GetSceneDataToSend;
	const previousReceiveSceneData = scope.ReceiveSceneData;
	const animate = () => frame();
	scope.Start = () => true;
	scope.animate = animate;
	scope.ReceiveInteraction = receiveInteraction;
	scope.GetSceneDataToSend = bridge.send;
	scope.ReceiveSceneData = bridge.receive;
	scope.InspectTrashBattle = () => (runtime ? runtime.status() : null);
	scope.Teardown = () => {
		if (destroyed) return false;
		destroyed = true;
		const disconnected = runtime?.disconnect() || Promise.resolve(true);
		if (sceneGraphMode) {
			display.scene.remove(display.screen.container, display.screen.interactive, display.screen.frame);
			host.ctx.dispose?.();
			display.screen.interactive.geometry.dispose();
			display.screen.interactive.material.dispose();
			display.screen.frame.geometry.dispose();
			display.screen.frame.material.dispose();
			imageCache.dispose?.();
		} else {
			display.scene.remove(display.screen.mesh, display.screen.frame);
			display.screen.mesh.geometry.dispose();
			display.screen.material.dispose();
			display.screen.texture.dispose();
			display.screen.frame.geometry.dispose();
			display.screen.frame.material.dispose();
		}
		if (scope.animate === animate) scope.animate = previousAnimate;
		if (scope.ReceiveInteraction === receiveInteraction) scope.ReceiveInteraction = previousReceiveInteraction;
		if (scope.GetSceneDataToSend === bridge.send) scope.GetSceneDataToSend = previousGetSceneDataToSend;
		if (scope.ReceiveSceneData === bridge.receive) scope.ReceiveSceneData = previousReceiveSceneData;
		delete scope.InspectTrashBattle;
		return Promise.resolve(disconnected).then(() => { bridge.destroy(); return true; });
	};

	scope.postMessage?.({
		type: 'hostControl',
		data: {
			type: 'trash-battle-ready-v1',
			packageId: TRASH_BATTLE_PACKAGE_ID,
			packageVersion: TRASH_BATTLE_PACKAGE_VERSION,
			easyMultiplayerEntry: EASY_MULTIPLAYER_V04_ENTRY,
			secureRandomness: typeof globalThis.crypto?.getRandomValues === 'function',
		},
	});

	// Render the loading screen immediately (host is not ready yet, so guard).
	void frame();
	return Object.freeze({
		get runtime() { return runtime; },
		get host() { return host; },
		display,
		imageCache,
		inputController,
		receiveInteraction,
		frame,
		ready,
		teardown: scope.Teardown,
	});
}

// renderMode is baked in at build time via `__TRASH_BATTLE_RENDER_MODE__`
// (default 'canvas'). A WORLD entry auto-boots with THIS default; a world
// manifest's objects[].configuration only reaches PLACED objects, not the
// world's own entry, so the scene-graph showcase world needs its own bundle
// built with the 'scenegraph' define.
const DEFAULT_RENDER_MODE = typeof __TRASH_BATTLE_RENDER_MODE__ === 'string'
	? __TRASH_BATTLE_RENDER_MODE__
	: 'canvas';

const packageConfiguration = globalThis.TRASH_BATTLE_CONFIGURATION || Object.freeze({
	reviewWorld: true,
	dev: true,
	profile: true,
	renderMode: DEFAULT_RENDER_MODE,
	resourceBaseUrl: DEFAULT_RESOURCE_BASE_URL,
});

// Resilience: an incidental async failure in a co-loaded module or in the EM
// connect path should NOT terminate the whole content worker (which would blank
// the pane). We surface diagnostics to the host but keep the worker alive so the
// renderer/loading screen still paints. Critical boot errors still throw.
function installWorkerResilience(scope) {
	if (!scope || typeof scope.addEventListener !== 'function') return;
	const report = (kind, message, stack) => {
		try { scope.postMessage?.({ type: 'hostControl', data: { type: 'trash-battle-diag', kind, message, stack } }); } catch (_) { /* ignore */ }
	};
	scope.addEventListener('unhandledrejection', (event) => {
		const reason = event?.reason;
		report('unhandledrejection', reason?.message ?? String(reason), reason?.stack ? String(reason.stack) : null);
		event?.preventDefault?.();
	});
	// Report-only (no preventDefault): the content code shares this worker with
	// the host workerloader, so we must not swallow errors the host relies on.
	scope.addEventListener('error', (event) => {
		report('error', event?.message ?? 'worker error', event?.error?.stack ? String(event.error.stack) : `${event?.filename}:${event?.lineno}:${event?.colno}`);
	});
}

function bootTrashBattleSafely() {
	if (packageConfiguration.autoBoot === false) return null;
	installWorkerResilience(typeof self !== 'undefined' ? self : globalThis);
	try {
		return bootTrashBattleObject({ configuration: packageConfiguration });
	} catch (error) {
		// Cross-origin worker onerror sanitizes the stack; smuggle it through the
		// (leaked) error message so a /dev preview can pinpoint the failing line.
		const detail = error && error.stack ? String(error.stack).replace(/\s+/g, ' ') : String(error);
		throw new Error('TB_BOOT_FAILED :: ' + detail);
	}
}

export const trashBattleObjectRuntime = bootTrashBattleSafely();
