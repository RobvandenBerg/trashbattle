/**
 * worker-render-host.mjs
 *
 * Builds a `RenderHost` (see render-host.mjs) for a Webspace content Worker so
 * the SHARED `trash-battle-render.mjs` / `trash-battle-input.mjs` draw + hit-test
 * code runs verbatim against an OffscreenCanvas 2D context.
 *
 * Every environment boundary the contract names is funnelled here:
 *   - ctx / canvasWidth / canvasHeight are fixed (the host owns the surface).
 *   - getImage -> the worker image cache (synchronous, never throws).
 *   - now -> performance.now().
 *   - getMirrorFrame -> the EM runtime's mirror source.
 *   - localName -> the EM runtime's local id (overwritten each frame by the
 *     mirror frame's localParticipantName, exactly as game.html does).
 *   - sound hooks -> an optional sound consumer, else no-ops.
 *   - createScratchCanvas -> new OffscreenCanvas(w, h).
 *   - intent callbacks -> the EM runtime's intent setters.
 */

/**
 * @param {object} options
 * @param {OffscreenCanvasRenderingContext2D} options.ctx game-area 2D context
 * @param {number} options.canvasWidth backing pixel width (2730:2048 aspect)
 * @param {number} options.canvasHeight backing pixel height
 * @param {{ getImage: (path: string) => any }} options.imageCache
 * @param {any} options.runtime the trash-battle-em runtime (intents + mirror)
 * @param {any} [options.inputController] reserved (gameplay input is driven by
 *   the worker entry directly); accepted for contract completeness.
 * @param {{ playSound?: Function, stopSound?: Function, setMusic?: Function }} [options.soundConsumer]
 * @param {boolean} [options.soundEnabled]
 * @returns {import('./render-host.mjs').RenderHost}
 */
export function createWorkerRenderHost({
	ctx,
	canvasWidth,
	canvasHeight,
	imageCache,
	runtime,
	inputController = null,
	soundConsumer = null,
	soundEnabled = false,
}) {
	if (!ctx) throw new Error('TRASH_BATTLE_RENDER_HOST_CTX_REQUIRED');
	if (!imageCache || typeof imageCache.getImage !== 'function') throw new Error('TRASH_BATTLE_RENDER_HOST_IMAGE_CACHE_REQUIRED');
	if (!runtime) throw new Error('TRASH_BATTLE_RENDER_HOST_RUNTIME_REQUIRED');

	const noop = () => {};
	const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now());
	const routeKey = (method) => (action) => {
		if (inputController && typeof inputController[method] === 'function') inputController[method](action);
	};

	return Object.freeze({
		ctx,
		canvasWidth,
		canvasHeight,
		getImage: (path) => imageCache.getImage(path),
		now,
		soundEnabled,
		playSound: (name) => { (soundConsumer?.playSound || noop)(name); },
		stopSound: (name) => { (soundConsumer?.stopSound || noop)(name); },
		setMusic: (name) => { (soundConsumer?.setMusic || noop)(name); },
		getMirrorFrame: () => runtime.getMirrorFrame(),
		localName: typeof runtime.localId === 'function' ? runtime.localId() : null,
		setLocalClaimSlot: (slot) => runtime.setClaimSlot(slot),
		setLocalCharacter: (index) => runtime.setCharacter(index),
		requestStart: () => runtime.requestStart(),
		requestRematch: () => runtime.requestRematch(),
		// REQUIRED (M2): in-game level/tint/pattern scratch buffers.
		createScratchCanvas: (width, height) => new OffscreenCanvas(Math.max(1, width | 0), Math.max(1, height | 0)),
		// In-game gameplay key intent (M2). game.keyDownSend/keyUpSend route here;
		// we forward to the worker input controller so the EM input sampler sees
		// the same held/press state.
		sendKeyDown: routeKey('keyDown'),
		sendKeyUp: routeKey('keyUp'),
		// Frame presentation events -> sound consumer (no-op for a silent host).
		consumeSoundEvents: (events) => { (soundConsumer?.consume || noop)(events); },
		// WORKER LIMIT: a content worker cannot convert an OffscreenCanvas to an
		// <Image> synchronously (toDataURL is host-shimmed to 'OC:<id>' and
		// `new Image()` is unavailable). The renderer's rainbow star tint
		// (generateRGBKs) checks this flag and falls back to the untinted sprite.
		supportsCanvasToImage: false,
		// setCursor intentionally absent: no cursor element in a worker.
		inputController,
	});
}
