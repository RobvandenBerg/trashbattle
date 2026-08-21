/**
 * scenegraph-render-host.mjs
 *
 * Scene-graph variant of `worker-render-host.mjs`. It builds a `RenderHost`
 * with the SAME shape the canvas host provides, so the SHARED
 * `trash-battle-render.mjs` / `trash-battle-input.mjs` run VERBATIM against it.
 * The only difference: `ctx` is the Canvas2D->scene-graph adapter
 * (`canvas2d-scenegraph.mjs`), which emits Three quads instead of rasterising.
 *
 * `beginFrame()` / `endFrame()` are added (passthroughs to the shim) so the
 * worker entry can reset the draw counter before `renderFrame` and hide unused
 * pooled quads after it.
 */

import { createCanvas2DSceneContext } from './canvas2d-scenegraph.mjs';

/**
 * @param {object} options
 * @param {typeof import('three')} options.THREE
 * @param {THREE.Scene} options.scene
 * @param {THREE.Group} options.container placed at the pane transform
 * @param {number} options.canvasWidth
 * @param {number} options.canvasHeight
 * @param {number} options.worldWidth
 * @param {number} options.worldHeight
 * @param {{ getImage: (path: string) => any }} options.imageCache
 * @param {any} options.runtime the trash-battle-em runtime (intents + mirror)
 * @param {any} [options.inputController]
 * @param {object} [options.soundConsumer]
 * @param {boolean} [options.soundEnabled]
 * @returns {import('./render-host.mjs').RenderHost & { ctx: any, beginFrame: Function, endFrame: Function }}
 */
export function createSceneGraphRenderHost({
	THREE,
	scene,
	container,
	canvasWidth,
	canvasHeight,
	worldWidth,
	worldHeight,
	imageCache,
	runtime,
	inputController = null,
	soundConsumer = null,
	soundEnabled = false,
}) {
	if (!THREE) throw new Error('SCENEGRAPH_RENDER_HOST_THREE_REQUIRED');
	if (!container) throw new Error('SCENEGRAPH_RENDER_HOST_CONTAINER_REQUIRED');
	if (!imageCache || typeof imageCache.getImage !== 'function') throw new Error('SCENEGRAPH_RENDER_HOST_IMAGE_CACHE_REQUIRED');
	if (!runtime) throw new Error('SCENEGRAPH_RENDER_HOST_RUNTIME_REQUIRED');

	const ctx = createCanvas2DSceneContext({
		scene, container, canvasWidth, canvasHeight, worldWidth, worldHeight, THREE,
	});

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
		// The in-game level/tint/pattern scratch buffers still allocate real
		// OffscreenCanvases (the scene-graph path escape-hatches those draws, but
		// the renderer must not crash allocating them).
		createScratchCanvas: (width, height) => new OffscreenCanvas(Math.max(1, width | 0), Math.max(1, height | 0)),
		sendKeyDown: routeKey('keyDown'),
		sendKeyUp: routeKey('keyUp'),
		consumeSoundEvents: (events) => { (soundConsumer?.consume || noop)(events); },
		// Keep the rainbow star tint disabled (worker cannot convert a canvas to
		// an Image synchronously, and the scene-graph path does not emit it).
		supportsCanvasToImage: false,
		inputController,
		// Non-standard frame-lifecycle passthroughs the worker entry calls.
		beginFrame: () => ctx.beginFrame(),
		endFrame: () => ctx.endFrame(),
	});
}
