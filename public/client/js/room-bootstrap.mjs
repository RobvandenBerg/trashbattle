export function generateSecureRoomId(cryptoApi, byteLength = 16) {
	if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
		throw new Error('Secure room generation requires crypto.getRandomValues');
	}

	const bytes = new Uint8Array(byteLength);
	cryptoApi.getRandomValues(bytes);
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function ensureRoomUrl({ location, history, cryptoApi }) {
	const roomUrl = new URL(location.href);
	const existingRoomId = roomUrl.searchParams.get('room');

	if (existingRoomId) {
		return {
			roomId: existingRoomId,
			shareUrl: location.href,
			replaced: false,
		};
	}

	const roomId = generateSecureRoomId(cryptoApi);
	roomUrl.searchParams.set('room', roomId);
	const shareUrl = roomUrl.href;
	history.replaceState(history.state ?? null, '', shareUrl);

	return { roomId, shareUrl, replaced: true };
}

export function bindShareRoomAction({ button, clipboard, shareUrl }) {
	button.dataset.shareUrl = shareUrl;
	button.addEventListener('click', async () => {
		await clipboard.writeText(shareUrl);
		button.textContent = 'Copied';
	});
}

export function bootstrapRoomPage({ window, document, navigator }) {
	const room = ensureRoomUrl({
		location: window.location,
		history: window.history,
		cryptoApi: window.crypto,
	});
	const shareButton = document.getElementById('share-room-button');

	if (shareButton) {
		bindShareRoomAction({
			button: shareButton,
			clipboard: navigator.clipboard,
			shareUrl: room.shareUrl,
		});
	}

	return room;
}

function startBrowserBootstrap() {
	return bootstrapRoomPage({ window, document, navigator });
}

export const roomBootstrapReady = typeof window !== 'undefined' && typeof document !== 'undefined'
	? new Promise((resolve) => {
	if (document.readyState === 'loading') {
		document.addEventListener(
			'DOMContentLoaded',
			() => resolve(startBrowserBootstrap()),
			{ once: true },
		);
	} else {
		resolve(startBrowserBootstrap());
	}
	})
	: Promise.resolve(null);
