'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(path.join(
	__dirname,
	'../public/client/js/canvas-pointer-controller.mjs',
));

function createCanvas() {
	const listeners = new Map();
	return {
		width: 1000,
		height: 500,
		style: {},
		captured: [],
		released: [],
		getBoundingClientRect: () => ({ left: 50, top: 25, width: 500, height: 250 }),
		addEventListener(type, listener) { listeners.set(type, listener); },
		removeEventListener(type) { listeners.delete(type); },
		setPointerCapture(id) { this.captured.push(id); },
		releasePointerCapture(id) { this.released.push(id); },
		dispatch(type, overrides = {}) {
			let prevented = false;
			listeners.get(type)?.({
				clientX: 300,
				clientY: 150,
				pointerId: 7,
				pointerType: 'mouse',
				button: 0,
				preventDefault() { prevented = true; },
				...overrides,
			});
			return prevented;
		},
		has(type) { return listeners.has(type); },
	};
}

test('pointer controller normalizes CSS coordinates and activates a completed primary pointer', async () => {
	const { bindCanvasPointerController, canvasPoint } = await import(moduleUrl.href);
	const canvas = createCanvas();
	assert.deepEqual(canvasPoint(canvas, { clientX: 300, clientY: 150 }), { x: 500, y: 250 });

	const moves = [];
	const activations = [];
	const controller = bindCanvasPointerController({
		canvas,
		onMove: (point) => moves.push(point),
		onActivate: (point) => activations.push(point),
	});
	assert.equal(canvas.style.touchAction, 'none');
	canvas.dispatch('pointermove');
	assert.deepEqual(moves, [{ x: 500, y: 250 }]);
	assert.equal(canvas.dispatch('pointerdown'), true);
	assert.deepEqual(canvas.captured, [7]);
	assert.equal(canvas.dispatch('pointerup', { clientX: 304, clientY: 152 }), true);
	assert.deepEqual(activations, [{ x: 508, y: 254 }]);
	assert.equal(canvas.dispatch('click', { clientX: 304, clientY: 152 }), true);
	assert.deepEqual(activations, [{ x: 508, y: 254 }], 'native click is suppressed after pointer activation');
	assert.deepEqual(canvas.released, [7]);

	controller.destroy();
	for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'click']) {
		assert.equal(canvas.has(type), false);
	}
});

test('pointer controller ignores drags, secondary buttons, mismatched pointers, and cancellation', async () => {
	const { bindCanvasPointerController } = await import(moduleUrl.href);
	const canvas = createCanvas();
	const activations = [];
	bindCanvasPointerController({
		canvas,
		onMove() {},
		onActivate: (point) => activations.push(point),
	});

	canvas.dispatch('pointerdown', { button: 1 });
	canvas.dispatch('pointerup');
	canvas.dispatch('pointerdown');
	canvas.dispatch('pointerup', { pointerId: 8 });
	canvas.dispatch('pointerup', { clientX: 400, clientY: 200 });
	canvas.dispatch('pointerdown');
	canvas.dispatch('pointercancel');
	canvas.dispatch('pointerup');
	assert.deepEqual(activations, []);
});

test('activation tolerance uses CSS pixels when the canvas is scaled', async () => {
	const { bindCanvasPointerController } = await import(moduleUrl.href);
	const canvas = createCanvas();
	canvas.width = 2000;
	canvas.height = 1000;
	const activations = [];
	bindCanvasPointerController({
		canvas,
		onMove() {},
		onActivate: (point) => activations.push(point),
	});

	canvas.dispatch('pointerdown', { clientX: 300, clientY: 150 });
	canvas.dispatch('pointerup', { clientX: 308, clientY: 156 });

	assert.deepEqual(activations, [{ x: 1032, y: 524 }]);
});

test('native desktop click activates when no pointer sequence is delivered', async () => {
	const { bindCanvasPointerController } = await import(moduleUrl.href);
	const canvas = createCanvas();
	const activations = [];
	bindCanvasPointerController({
		canvas,
		onMove() {},
		onActivate: (point) => activations.push(point),
	});

	assert.equal(canvas.dispatch('click', { clientX: 304, clientY: 152 }), true);
	assert.deepEqual(activations, [{ x: 508, y: 254 }]);
});
