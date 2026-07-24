function values(collection) {
	return Object.values(collection ?? {}).filter(Boolean);
}

function projectEntities(collection, identityKey) {
	return values(collection).map((entity) => ({
		...entity,
		[identityKey]: entity[identityKey] ?? entity.id,
	}));
}

const SELECTABLE_CHARACTERS = Object.freeze([
	'trashmanred',
	'trashmanblue',
	'trashmangreen',
	'trashmanyellow',
]);

function projectPlayers(collection, slotClaims) {
	const players = projectEntities(collection, 'username')
		.filter((player) => (
			!slotClaims
			|| !Number.isInteger(player.slot)
			|| slotClaims[player.slot] === player.id
		))
		.map((player) => Number.isInteger(player.slot) ? ({
			...player,
			username: `Player ${player.slot + 1}`,
			playerNumber: player.slot + 1,
			userid: player.userid ?? 0,
			ranking: player.ranking ?? 0,
		}) : player)
		.sort((first, second) => first.slot - second.slot);
	if (!players.some((player) => Number.isInteger(player.slot))) return players;
	const slottedPlayers = [];
	for (const player of players) {
		if (Number.isInteger(player.slot)) slottedPlayers[player.slot] = player;
	}
	return slottedPlayers;
}

function projectScorePlayers(players, winnerSlot, gameEndReason) {
	const dense = values(players);
	const scores = [...new Set(dense.map((player) => player.totalScore ?? 0))]
		.sort((first, second) => second - first);
	return dense.map((player) => {
		const winner = player.slot === winnerSlot;
		return {
			...player,
			coinsTotal: player.coinsUser ?? 0,
			coinsGained: player.coins ?? 0,
			ranking: player.ranking ?? 0,
			rankingGained: 0,
			place: scores.indexOf(player.totalScore ?? 0) + 1,
			expression: winner ? 'happy' : (gameEndReason === 'somebodyWon' ? 'sad' : 'normal'),
			showWinBin: true,
		};
	});
}

function projectSelectablePlayers(players) {
	return SELECTABLE_CHARACTERS.map((character, index) => {
		const selected = values(players)
			.find((player) => player.selectedCharacter === index);
		return {
			character,
			sprite: character,
			x: index % 2 + 1,
			y: Math.floor(index / 2) + 1,
			hoveringUsers: [],
			selectedUser: selected ? [selected.id, ['red', 'blue', 'yellow', 'green'][selected.slot]] : null,
		};
	});
}

function projectTrashcans(collection) {
	return values(collection).map((trashcan) => ({
		...trashcan,
		identifier: trashcan.identifier ?? trashcan.id,
		holdingUsername: trashcan.holdingUsername ?? trashcan.holdingId,
	}));
}

function projectItems(collection) {
	return projectEntities(collection, 'identifier').map((item) => ({
		...item,
		// The legacy renderer blinks on odd countdown values. A boolean true
		// would hide the sprite continuously because true % 2 is 1.
		disappearing: item.disappearing ? item.disappearsIn : null,
	}));
}

function projectLevel(level = {}) {
	return {
		...level,
		levelId: level.levelId ?? level.id,
		levelWidth: level.levelWidth ?? level.width,
		levelHeight: level.levelHeight ?? level.height,
		viewWidth: level.viewWidth ?? level.width,
		viewHeight: level.viewHeight ?? level.height,
		loop: level.loop ?? true,
		floors: values(level.floors),
	};
}

function projectFloorEffects(state, confirmedThroughTick) {
	const floors = state.level?.floors ?? {};
	const floorIds = Object.keys(floors);
	return values(state.floorEffects)
		.filter((effect) => Number.isInteger(effect.tick) && effect.tick <= confirmedThroughTick)
		.map((effect) => ({
			key: effect.id,
			point: [
				floorIds.indexOf(effect.floorId),
				effect.x - (floors[effect.floorId]?.x ?? 0),
			],
		}))
		.filter(({ point }) => point[0] >= 0);
}

function projectPresentationEvents(state, confirmedThroughTick) {
	const encoded = values(state.presentationEventLog).map((record) => {
		if (typeof record !== 'string') return null;
		try {
			return JSON.parse(record);
		} catch {
			return null;
		}
	});
	return [...values(state.presentationEvents), ...encoded]
		.filter((event) => event && Number.isInteger(event.tick)
			&& event.tick <= confirmedThroughTick)
		.map((event) => ({ ...event, confirmed: true }));
}

export function selectMirrorRenderState(mirror, {
	confirmedThroughTick = -1,
	localParticipantId = null,
} = {}) {
	if (!mirror || typeof mirror !== 'object') return null;
	const state = mirror.state ?? mirror;
	const tick = Number.isInteger(mirror.tick)
		? mirror.tick
		: (Number.isInteger(state.phaseTick) ? state.phaseTick : 0);
	const floorEffects = projectFloorEffects(state, confirmedThroughTick);
	const slottedPlayers = projectPlayers(state.players, state.slotClaims);
	const players = state.phase === 'score'
		? projectScorePlayers(slottedPlayers, state.winnerSlot, state.gameEndReason)
		: slottedPlayers;
	const localPlayer = values(players).find((player) => player.id === localParticipantId);
	const lobbyCountdown = state.phase === 'waiting'
		? (state.roundStart?.countdownTicks ?? 0)
		: 0;
	const selectionCountdown = state.phase === 'playerselection'
		&& (state.selectionTicks ?? 0) <= 200
		? (state.selectionTicks ?? 0)
		: 0;
	const scoreCountdown = state.phase === 'score' && state.scoreState === 10
		? Math.max(400 - (state.scoreTicks ?? 0), 0)
		: 0;
	const visibleCountdown = lobbyCountdown || selectionCountdown || scoreCountdown;

	return {
		phase: state.phase ?? 'waiting',
		presentationPhase: state.phase === 'waiting' ? 'lobby' : (state.phase ?? 'lobby'),
		round: state.round ?? 0,
		gameStarting: visibleCountdown > 0,
		gameStarts: Math.ceil(visibleCountdown / 20),
		getready: state.phase === 'playerselection'
			? state.selectionCutoff === true
			: state.phase === 'score' && state.scoreState === 11,
		localParticipantId,
		localParticipantName: localPlayer?.username ?? null,
		players,
		selectablePlayers: projectSelectablePlayers(players),
		scoreState: state.phase === 'score' ? (state.scoreState ?? 0) : 0,
		won: Number.isInteger(state.winnerSlot)
			? values(players).find((player) => player.slot === state.winnerSlot)?.username ?? null
			: null,
		gameEnd: state.gameEndReason ?? null,
		maxScore: state.settings?.maxScore ?? 5,
		enemies: projectEntities(state.enemies, 'identifier'),
		items: projectItems(state.items),
		trashcans: projectTrashcans(state.trashcans),
		level: projectLevel(state.level),
		renderTime: { tick, timeMs: tick * 50 },
		presentationEvents: projectPresentationEvents(state, confirmedThroughTick),
		floorHitpoints: floorEffects.map(({ point }) => point),
		floorEffectKeys: floorEffects.map(({ key }) => key),
		goal: {
			visible: Number.isInteger(state.goalStartedTick)
				&& state.goalStartedTick <= confirmedThroughTick
				&& (state.goalTicks ?? 0) > 0,
			ticks: state.goalTicks ?? 0,
			coins: state.settings?.maxCoins ?? 0,
			itemSettings: { ...(state.settings?.itemSettings ?? {}) },
		},
		sounds: [],
	};
}

export function createMirrorRenderSource(session) {
	const acknowledgedFloorEffects = new Set();
	return () => {
		const status = session.getRuntimeStatus?.() ?? {};
		const frame = selectMirrorRenderState(session.getMirror(), {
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
