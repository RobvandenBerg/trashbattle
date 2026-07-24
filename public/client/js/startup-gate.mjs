export function createStartupGate(onReady) {
	let pageInitialized = false;
	let sessionReady = false;
	let completed = false;

	function completeWhenReady() {
		if (completed || !pageInitialized || !sessionReady) return false;
		completed = true;
		onReady();
		return true;
	}

	return {
		markPageInitialized() {
			pageInitialized = true;
			return completeWhenReady();
		},
		markSessionReady() {
			sessionReady = true;
			return completeWhenReady();
		},
		getState() {
			return { pageInitialized, sessionReady, completed };
		},
	};
}

export function installBrowserStartupGate(browserWindow) {
	const gate = createStartupGate(() => {
		browserWindow.trashBattleCompleteStartup();
	});
	browserWindow.trashBattleStartupGate = gate;
	browserWindow.addEventListener('trashbattle:session-ready', () => {
		gate.markSessionReady();
	});
	return gate;
}

if (typeof window !== 'undefined') {
	installBrowserStartupGate(window);
}
