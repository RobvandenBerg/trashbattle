export function createSoundEventConsumer(playSound) {
	const playedKeys = new Set();
	return {
		consume(events = []) {
			for (const event of events) {
				if (event?.confirmed !== true || event.confirm !== 'rollback-confirmed' || !event.key
					|| playedKeys.has(event.key)) continue;
				playedKeys.add(event.key);
				playSound(event.name);
			}
		},
		hasAcknowledged(key) {
			return playedKeys.has(key);
		},
	};
}
