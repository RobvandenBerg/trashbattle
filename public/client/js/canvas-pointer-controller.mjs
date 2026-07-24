export function canvasPoint(canvas, event) {
	const rect = canvas.getBoundingClientRect();
	if (!(rect.width > 0) || !(rect.height > 0)) return null;
	return {
		x: (event.clientX - rect.left) * canvas.width / rect.width,
		y: (event.clientY - rect.top) * canvas.height / rect.height,
	};
}

export function bindCanvasPointerController({
	canvas,
	onMove,
	onActivate,
	maxActivationDistance = 12,
}) {
	let activePointer = null;
	let suppressNextClick = false;

	function pointerMove(event) {
		const point = canvasPoint(canvas, event);
		if (!point) return;
		if (event.pointerType === 'mouse') onMove(point, event);
	}

	function pointerDown(event) {
		if (activePointer !== null || event.button !== 0) return;
		const point = canvasPoint(canvas, event);
		if (!point) return;
		activePointer = {
			id: event.pointerId,
			clientX: event.clientX,
			clientY: event.clientY,
		};
		canvas.setPointerCapture?.(event.pointerId);
		event.preventDefault();
	}

	function pointerUp(event) {
		if (!activePointer || activePointer.id !== event.pointerId) return;
		const start = activePointer;
		activePointer = null;
		const point = canvasPoint(canvas, event);
		canvas.releasePointerCapture?.(event.pointerId);
		if (!point) return;
		const distance = Math.hypot(
			event.clientX - start.clientX,
			event.clientY - start.clientY,
		);
		if (distance <= maxActivationDistance) {
			suppressNextClick = true;
			onActivate(point, event);
		}
		event.preventDefault();
	}

	function pointerCancel(event) {
		if (!activePointer || activePointer.id !== event.pointerId) return;
		activePointer = null;
		canvas.releasePointerCapture?.(event.pointerId);
	}

	function click(event) {
		if (suppressNextClick) {
			suppressNextClick = false;
			event.preventDefault();
			return;
		}
		if (event.button !== 0) return;
		const point = canvasPoint(canvas, event);
		if (!point) return;
		onActivate(point, event);
		event.preventDefault();
	}

	canvas.style.touchAction = 'none';
	canvas.addEventListener('pointermove', pointerMove);
	canvas.addEventListener('pointerdown', pointerDown);
	canvas.addEventListener('pointerup', pointerUp);
	canvas.addEventListener('pointercancel', pointerCancel);
	canvas.addEventListener('click', click);

	return Object.freeze({
		destroy() {
			canvas.removeEventListener('pointermove', pointerMove);
			canvas.removeEventListener('pointerdown', pointerDown);
			canvas.removeEventListener('pointerup', pointerUp);
			canvas.removeEventListener('pointercancel', pointerCancel);
			canvas.removeEventListener('click', click);
			activePointer = null;
		},
	});
}

export function installCanvasPointerController(browserWindow = globalThis.window) {
	const canvas = browserWindow.document.getElementById('game');
	if (!canvas) return null;
	return bindCanvasPointerController({
		canvas,
		onMove: ({ x, y }) => browserWindow.canvasPointerMove(x, y),
		onActivate: ({ x, y }) => browserWindow.canvasPointerActivate(x, y),
	});
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', () => installCanvasPointerController(window), {
			once: true,
		});
	} else {
		installCanvasPointerController(window);
	}
}
