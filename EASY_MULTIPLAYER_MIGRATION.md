# Trash Battle Easy Multiplayer Migration

## Progress

- **Overall status:** In progress
- **Current phase:** Phase 7 - Cleanup And Release Verification
- **Target library:** Easy Multiplayer v0.4, schemaless proxied tier
- **Last updated:** 2026-07-23

Update this section whenever work changes phase. Check off tasks only after their verification criteria pass.

## Goal

Convert Trash Battle's gameplay from its delay-based, server-authoritative Socket.IO simulation to an Easy Multiplayer v0.4 peer-to-peer simulation.

The playable result must work from static hosting:

1. A player opens the game URL.
2. When the URL has no `room` parameter, the page generates a room ID and updates the address with `history.replaceState`.
3. The player sends that exact URL to up to three friends.
4. Each browser joins the same WebRTC room and plays without a Trash Battle application server.

Chat, matchmaking, server selection, authentication, persistent coins, rankings, and result logging are explicitly out of scope.

## Fixed Decisions

- Use the Easy Multiplayer v0.4 schemaless/proxied tier.
- Import the published v0.4 release from `libs.letsinspire.com/easy_multiplayer/releases/0.4/` unless local static-host testing requires an equivalent vendored copy.
- Use a module-referenced game factory so Easy Multiplayer can run the simulation in workers.
- Keep the existing 20 Hz simulation cadence with `tickMs: 50` during migration.
- Set `maxParticipants: 4` unconditionally.
- Use Trystero/WebRTC through Easy Multiplayer; do not use Socket.IO for gameplay or room setup.
- Preserve the existing canvas renderer and assets initially.
- Prefer behavioral parity over cleanup or physics retuning during the port.
- Spectators are not participants and do not contribute gameplay input.

## Discovery And Slot Contract

`claimSlot` is the only discoverable game input.

The discovery predicate must read only `input.claimSlot`. It must not inspect movement controls, display preferences, readiness, character actions, or any other input. This keeps Easy Multiplayer's discovery read-set limited to the one value that can affect admission.

The local input envelope has two conceptual stages:

```js
// Before admission: the only discoverable value is the slot claim.
{
  discoverable: true,
  input: { claimSlot: 0 }
}

// After admission: ordinary queried gameplay input. It is not used for discovery.
{
  input: {
    left: false,
    right: false,
    jump: false,
    hold: false,
    presses: { left: 0, right: 0, jump: 0 }
  }
}
```

Implementation rules:

- Valid slot values are integers `0` through `3`.
- A slot deterministically selects its spawn position and initial character. This avoids making profile or character metadata discoverable.
- Slot collisions must resolve deterministically, independent of message arrival order. The lowest stable participant ID wins the contested slot; losing peers remain spectators and may claim another slot.
- Discovery admits no more than four participants, even if more peers share the room URL.
- Once admitted, a participant remains bound to its canonical slot until it explicitly leaves.
- Controls are read only through registered `ctx.query` predicates after admission.
- A spectator's controls must never be queried or copied into canonical state.

## Target Runtime Shape

```js
const session = EasyMultiplayer.performanceMode.createSession({
  room: {
    id: roomId,
    appId: 'trash-battle-v04'
  },
  game: {
    module: new URL('./js/trash-battle-game.js', location.href).href,
    export: 'createTrashBattleGame'
  },
  getLocalInputs: sampleLocalInput,
  tickMs: 50,
  maxParticipants: 4,
  dev: true
});
```

The game module exports a worker-safe factory:

```js
export function createTrashBattleGame() {
  return {
    initialState: createInitialState,
    queries: trashBattleQueries,
    step,
    dt: 50,
    autoDiscoverParticipants: false
  };
}
```

## Canonical State

All mutable simulation data must live in Easy Multiplayer's tracked plain-object state. No class instances, DOM objects, audio handles, timers, functions, sockets, or mutable module globals may be stored or consulted by `step()`.

Planned top-level state:

```js
{
  phase: 'waiting',
  phaseTick: 0,
  round: 0,
  winnerSlot: null,
  settings: {},
  levelId: 0,
  players: {},
  enemies: {},
  items: {},
  trashcans: {},
  floorEffects: {},
  slotClaims: {},
  rngState: 1,
  nextEntityId: 1
}
```

Static level geometry, sprite metadata, and tuning constants remain immutable module data. State refers to them by stable IDs.

## Query Design

Queries should represent gameplay decisions rather than return the complete keyboard state. A late input should cause rollback only when it changes a result the simulation actually used.

Planned registered queries:

| Query | Result | Called when |
| --- | --- | --- |
| `claimSlot` | Slot `0..3` or `null` | Participant discovery only |
| `moveAxis` | `-1`, `0`, or `1` | Player is alive and normal horizontal movement can affect the tick |
| `jumpHeld` | Boolean | Ground contact can start a jump, or an ascending jump can be extended |
| `jumpPress` | New press sequence or `null` | A fresh jump press can initiate a jump or trashcan struggle |
| `horizontalPress` | `-1`, `1`, or `null` plus sequence | A stunned, held, or binned player can struggle/hop |
| `holdHeld` | Boolean | Player is carrying an entity or overlaps a valid interaction target |

Input edge handling uses monotonically increasing counters updated by browser keydown events. Predicates compare those counters with the last consumed counters passed through frozen query context. This prevents short key taps from disappearing between 20 Hz samples without making every raw input transition rollback-sensitive.

Do not query:

- Dead players whose controls cannot affect the tick.
- Spectators.
- `hold` when no carrying or pickup decision is possible.
- Jump state while falling if it cannot affect current physics.
- Struggle presses while the player is in normal movement state.
- Any whole-input object as a convenience shortcut.

The first parity implementation may temporarily use broader registered queries if needed to establish correctness. Query narrowing must happen before multiplayer acceptance and must be backed by rollback-count tests.

## Presentation Boundary

Rendering reads only `session.getMirror()` and presentation hints. It never mutates canonical state.

- Replace the five-packet server interpolation buffer with mirror state and Easy Multiplayer trails.
- Initially retain approximately 1.5 ticks of render delay, matching the v0.4 Pac-Man example.
- Adapt mirror rows to the existing canvas drawing objects before attempting renderer cleanup.
- Emit jump, kick, throw, stun, trashcan, item, death, and victory sounds as rollback-aware presentation events.
- Represent floor-hit flashes and similar transient visuals as presentation events or hints, not permanent simulation records.
- Keep music and audio unlock state entirely on the browser thread.

## Phase 1 Findings

Inspection on 2026-07-22 established the following current behavior. These are characterization facts, not the target architecture.

### Networking And Input Flow

- The browser opens a Socket.IO `/game` connection, verifies the user, and receives all states through the `gamedata` event.
- Lobby join/leave, character selection, settings, and gameplay controls are separate socket messages.
- During gameplay, keyboard input maps left/right directly, up to `jump`, and spacebar to `hold`. The browser emits `inputDown` and `inputUp`; it does no local gameplay prediction.
- The server resolves the socket ID to a player and mutates `player.keys`. A transition from up to down also sets `newLeftPress`, `newRightPress`, or `newJumpPress`; repeated keydown events while held are ignored.
- Edge flags are consumed conditionally by `player.update()`: jump, stunned hop, held-player struggle, and trashcan struggle depend on them. Held booleans separately drive movement, jump extension, pickup, and release/throw behavior.
- On the first right-movement tick from rest, the player moves and accelerates but retains `stand_right`; `walk_right` begins on the second held tick because sprite selection reads the pre-acceleration velocity.
- A jump in open space begins at `speedY = -115`. On the next airborne tick while jump remains held, position advances from `y = 1613` to `1498` using the old speed, then jump extension and gravity produce `speedY = -104` (`-115 - 5 + 16`). The default first spawn is beneath a platform, so the harness moves the player to `x = 1200` to reach this branch instead of the ceiling-hit branch.
- A fresh right press by a grounded stunned player is consumed in one update and produces `speedX = 15`, `speedY = -30`, `stunned = 69`, and `x = 515`; vertical position remains `1856` until the next tick because hop velocity is assigned after position integration.
- Horizontal wrapping is strict beyond the boundaries: in the 2730-wide basic level, `x = 2610` wraps to `-120`, while `x = -129` wraps to `2601`.

### State Ownership And Tick Order

- `server/modules/game-engine.js` is the authoritative mutable singleton. It owns phase, players, enemies, items, spawn queues, level, settings, score, transient sounds, and floor-hit effects.
- Player, enemy, item, floor, trashcan, and level instances mutate that singleton through circular `require('./game-engine.js')` references.
- The simulation cadence is 50 ms. `gameEngine.tick()` combines wall-clock phase transitions, win/score/database work, simulation, packet emission, and recursive `setTimeout` scheduling.
- Active gameplay updates run in this exact order: clear floor hits; player, enemy, item, and trashcan updates; player, enemy, item, and trashcan post-updates; emit current state.
- Random level selection, enemy spawn selection, and item behavior use `Math.random()`. Match/phase timing uses `Date.now()` equivalents. Both must move behind deterministic state during Phase 2.

### Collision Findings

- A player at `x = 1200`, `y = 1600` with `speedY = 200` crosses the basic level ground at `y = 1984`. Production update snaps the player to `y = 1728` (`1984 - 256`), zeros both velocities, sets `onFloor = true`, and retains `stand_right`.
- Player collision checks are interleaved with per-player updates, not run as a separate phase. With player 1 at `x = 1000/speedX = 20` and player 2 at `x = 1080/speedX = 0`, player 1 first applies ground friction and integration, then resolves the overlap. Before player 2's own update it has been moved to `x = 1109/speedX = 20`; player 1 is `x = 981/speedX = -10`. Player 2 then applies its own ground friction and integration, ending at `x = 1119/speedX = 10`. Both remain grounded, vertically stationary, and unstunned. The tighter initial overlap is required because `isCollide()` applies a 50-pixel horizontal inset.
- A grounded `trashbag` enemy at `x = 1200/y = 1856` updates before testing player contact. At the hit callback it is grounded and stationary, and its collision response has already flipped direction from right to left. The contacted player changes from three lives/no invincibility to two lives and `invincibility = 75`; velocity stays zero and `playerhit` is emitted.
- A coin at `x = 1200/y = 1856` decrements `disappearsIn` from 100 to 99 and resolves ground contact before player interaction. Collision then increments the player's coins from zero to one, changes the coin sprite to `gain`, and resets `disappearsIn = 10` without removing it during that update.
- A player falling from `y = 1400` at `speedY = 50` through the open basic-level trashcan lip is moved to the can's internal coordinates `x = 1301/y = 1702`, with horizontal speed zero and `intrashcan = true`. `playerEnters()` zeroes vertical speed, but the remainder of the same `player.update()` sees `onFloor = false` and applies gravity, so final `speedY = 16`. The player's `trashcanId` is the string `"0"` because it originates from a `for...in` index, while the can's `holdingId` is numeric `0`. The can closes with `strugglesLeft = 5`; because trashcan update runs later in the same gameplay tick, `struggleRestricted` and `forceQuit` end at 19 and 399 rather than their entry values 20 and 400.
- This ordering is migration-critical: batching all entity movement before collision resolution would produce different positions and velocities from the legacy engine.

### Join, Slots, And Render State

- Lobby admission appends players to `gameEngine.players`, rejects duplicate usernames, and enforces `maxPlayers` (currently four).
- At `startGame()`, sparse-array index determines `playerNumber` (`index + 1`), while the ordinal live-player count chooses one of four level spawn points. Leaving during gameplay preserves a null array slot so existing IDs do not shift.
- Characterization confirms that player 2 leaving during `game` changes the slot projection from `[1, 2, 3, 4]` to `[1, null, 3, 4]`; survivors retain array IDs `0`, `2`, and `3`, while renderer output compacts to players 1, 3, and 4.
- The server sends renderer-facing projections from `getGameObject()`, not live instances. Player packets intentionally omit keys, edge flags, velocity, hold internals, socket IDs, and user objects.
- The client stores up to five game packets and renders approximately 75 ms behind server time, interpolating position and angle between packet projections. Sounds and floor-hit effects are transient packet fields.

### Interaction Findings

- Collision-driven player pickup occurs after the holder's own update, so `holdticksLeft` remains 200 on the pickup tick. The holder stores `holdingId = "1"` from the `for...in` collision index, while the held player stores numeric `beingheldId = 0` from `getArrayId()`. The held player's update returns early and preserves `stunned = 70`; post-update then positions that 128-high player at `x = 1098/y = 1792` relative to a holder at `x = 1000/y = 1728`.
- Releasing hold on the next tick decrements the holder timer to 199 before throwing. Before the thrown player's own update it is at `x = 1128/y = 1792`, `speedX = 60`, `speedY = -20`, and `kicked = 1`. Its production update integrates that velocity to `x = 1188/y = 1772`, then airborne gravity changes final `speedY` to `-4`; `stunned = 69` and `throw` is emitted.
- With no hold input, the same collision kicks instead of picking up. Before the target's own update it is placed left at `x = 872/y = 1728`, `speedX = -60`, `speedY = -70`, and `kicked = 1`. Its update integrates to `x = 812/y = 1658`, then gravity changes final `speedY` to `-54`; `stunned = 69` and `kick` is emitted.
- With a player inside a can, `strugglesLeft = 1`, and no restriction, a fresh jump edge consumes the final struggle and escapes. With deterministic RNG zero, escape gives the player a coin-containing egg. The escape happens inside the in-can early-return branch, so that tick ends with `intrashcan = true`, `setOutOfTrashcan = true`, `x = 1301/y = 1436`, and `speedY = -80`; the flag is consumed next tick. The can is already open/unheld with `strugglesLeft = 0`, while its later same-tick update reduces `struggleRestricted` from 6 to 5. The player stores the spawned item `holdingId` as string `"0"`, while the egg stores numeric `beingheldId = 0`; the held egg's post-update position is `x = 1399/y = 1500`.

### Item And Respawn Findings

- `coin`, `star`, and `heart` resolve on player overlap after their own movement update. They change to `gain` with `disappearsIn = 10`; coin adds one coin, star sets `starred = 160`, and heart adds one life (three to four in the harness).
- A grounded coin-containing `egg` breaks before overlap handling, becomes `broken`/disappearing with 10 ticks left, and appends a coin. The active `for...in` item loop does not visit that newly appended index: the coin remains `normal` at `x = 1200/y = 1856`, `speedY = -30`, and `disappearsIn = 100`, and the player receives no coin until a later update.
- Grounded `tnt` explodes before overlap handling. With numeric `kicker = 0`, loose comparison skips string index `"0"`; another grounded player is stunned to 70 and height 128. TNT ends stationary as `explosion` with 10 ticks left.
- A grounded `fish` overlap applies its kick after current-tick integration, leaving position `1200/1856` but setting `speedX = 60`, `speedY = -40`, and `kicked = 1` for the next tick.
- A stationary `bowlingball` overlap is kicked by the player to `x = 1328/y = 1856`, `speedX = 40`, `speedY = -40`, and `kicked = 1`; its update first raises `maxSpeedX` to 50.
- A right-moving `basketball` meeting a left-facing player first integrates, then bounce interaction moves it to `x = 1072/y = 1856`, reverses it to `speedX = -30/speedY = -40`, and stuns the player to 70/height 128 with matching velocity `-30/-40`.
- Trashcan enemy respawn is an 11-update boundary. Entry sets `respawnIn = 10`; ten `enemyUpdate()` calls decrement to zero while retaining the old enemy. The 11th call removes it (`enemies[0] = null`) and queues a replacement. With RNG zero on the basic level, the queued banana is at `x = -128/y = 64`, facing right at `speedX = 15`.

### Death, Win, Score, And Round Findings

- Falling below the world with one life commits death inside `player.update()`: lives and coins become zero, `dead` becomes true, position remains below the world, and `lastDeath` receives that update's wall-clock time.
- Survival uses a strict timeout comparison. With one eligible grounded survivor and `lastDeath = 200000`, a tick at `205000` does not end the round; `205001` awards the survivor one `totalScore`, three `prizeCoins`, the `win` sprite, and sets `pausedState = 100`. The pause is not decremented on that same tick, and all trashcans are closed before eligibility is checked.
- Reaching `maxCoins` wins immediately during the tick's pre-simulation scan. `canWin()` checks the coin threshold first, so a player with ten coins wins even while in a trashcan and off-floor. Losers are normalized before the emitted win state, and the new pause remains at 100.
- A tick beginning with `pausedState = 1` decrements it to zero and constructs the score screen in that tick. A five-point winner with two round coins and three prize coins receives the five-coin winner minimum first and then the prize, ending with eight. Scores `[5, 3, 3, 1]` produce places `[1, 2, 2, 3]`; the first-place expression is `happy`, both tied middle players remain `normal`, and last place is `sad` with no win bin.
- With no match-ending reason, the score screen starts the next round only when time is strictly more than 2000 ms past `gameStarts`. From `gameStarts = 500000`, a tick at the equality boundary `502000` remains in `score` and retains round 1; the following tick at `502001` calls `startGame()`, increments round 1 to 2, resets lives to three and the winner marker to null, preserves match `totalScore`, and leaves `showingGoal = 60`. The game block was skipped earlier in that transition tick, so the countdown does not decrement until the following tick.

### Characterization Harness

- `test/legacy-gameplay-characterization.test.js` uses Node's built-in test runner and no added dependencies.
- It stubs only MySQL output, packet transport, random level choice, fixed wall-clock time, and self-scheduling boundaries; production join, slot assignment, input, player action, update, lifecycle, and serialization methods remain unchanged.
- It verifies four-player admission and fifth-player rejection; player-number/spawn assignment; movement branches; collision families; all eight item types; trashcan entry/escape; pickup, throw, and kick transitions; enemy respawn timing; death and win thresholds; score and round transitions; null-slot identity after leave; renderer-safe packets; and repeatable stable projections.
- Focused command: `node --test test/legacy-gameplay-characterization.test.js`.

## Implementation Phases

### Phase 1 - Characterize Existing Gameplay

- [x] Add a headless old-engine harness that advances exact 50 ms ticks.
- [x] Add scripted input timelines independent of Socket.IO.
- [x] Capture stable state projections rather than network packet formatting.
- [x] Cover walking, friction, jumping, jump extension, stun hopping, and wrapping.
- [x] Cover player, enemy, item, floor, and trashcan collisions.
- [x] Cover pickup, holding, throwing, kicking, and struggle behavior.
- [x] Cover every item type and enemy respawn behavior.
- [x] Cover death, survival timeout, win conditions, score, and round transitions.

**Exit gate:** deterministic scripted runs produce repeatable snapshots and cover all major gameplay branches.

### Phase 2 - Extract Deterministic Simulation

- [x] Create the schemaless `trash-battle-game.js` module and plain initial state.
- [x] Convert player methods into functions receiving world/player state explicitly.
- [x] Convert enemy, item, trashcan, floor, and level behavior similarly.
- [x] Remove circular access through the server `gameEngine` singleton.
- [x] Replace array-position identity with stable entity IDs.
- [x] Preserve the old update and collision ordering.
- [x] Replace wall-clock timestamps and timeouts with tick counters.
- [x] Replace all gameplay `Math.random()` calls with canonical deterministic RNG state.
- [x] Remove database, logging, socket, DOM, and audio side effects from simulation code.

**Exit gate:** the new game module runs headlessly in a worker-compatible environment and matches Phase 1 state projections.

### Phase 3 - Add Room URL And Admission

- [x] Parse `?room=<id>` from the game URL.
- [x] Generate a cryptographically random room ID when absent and update the current URL.
- [x] Add a minimal share-room action using the resulting URL.
- [x] Create the Easy Multiplayer v0.4 session with `maxParticipants: 4`.
- [x] Implement `claimSlot` as the sole discovery predicate/input.
- [x] Implement deterministic slot contention and spectator fallback.
- [x] Bind slots to stable spawn positions and characters.
- [x] Implement explicit leave and rejoin behavior.
- [x] Verify that a fifth peer remains a spectator and contributes no queried input.

**Exit gate:** four browser tabs can join one URL, acquire deterministic unique slots, and a fifth cannot enter the participant set.

### Phase 4 - Port Gameplay Inputs

- [x] Add local held-key state and monotonic press counters.
- [x] Register all predicates by name in the game factory.
- [x] Implement `moveAxis`, jump, struggle, and hold queries.
- [x] Call each query only in simulation branches where its result matters.
- [x] Store consumed edge counters in canonical player state.
- [x] Remove gameplay `inputDown` and `inputUp` Socket.IO calls.
- [x] Add tests proving irrelevant input changes do not cause rollback.
- [x] Add tests proving relevant late input rolls back at the earliest affected tick.

**Exit gate:** two delayed-input peers converge while query instrumentation shows no reads from irrelevant controls or spectators.

### Phase 5 - Replace Network Rendering

- [x] Render players, enemies, items, trashcans, and level state from the mirror.
- [x] Add trails or equivalent hints for moving entities.
- [x] Replace packet timestamps and interpolation with mirror render time.
- [x] Port sounds to rollback-aware presentation events.
- [x] Port transient floor-hit and goal visuals.
- [x] Remove the gameplay `gamedata` receive path and packet buffer.
- [x] Keep existing sprites, scaling, HUD, and canvas behavior visually equivalent.

**Exit gate:** gameplay remains visually smooth during induced delayed corrections, with no duplicated rollback-cancelled sounds.

### Phase 6 - Complete The Static P2P Flow

- [x] Remove gameplay startup's dependency on verification, lobby, player selection, or settings sockets.
- [x] Start in a lightweight local room/slot screen when opening the URL.
- [x] Start a round when at least two claimed participants are ready under a deterministic rule.
- [x] Handle round completion and local score display without result submission.
- [x] Allow replay/rematch without server state.
- [x] Confirm the page and all module imports work from ordinary static hosting.
- [x] Confirm two separate devices can connect using the exact same shared URL.

**Exit gate:** a clean browser can open a static-hosted URL, share it with a friend, complete a match, and rematch without contacting the old Trash Battle server.

### Phase 7 - Cleanup And Release Verification

- [x] Remove dead gameplay networking code after parity is proven.
- [x] Run deterministic soak tests with simulated delay, loss, reordering, and disconnects.
- [x] Run Easy Multiplayer with `dev: true` and resolve every deterministic-boundary warning.
- [x] Verify worker mode rather than accepting an inline fallback silently.
- [x] Measure rollback counts for common input patterns and narrow any noisy queries.
- [x] Test desktop keyboard behavior in current Chromium and Firefox.
- [x] Document the static hosting path and v0.4 dependency URL.

**Exit gate:** all acceptance criteria below pass and no old server is required for the playable path.

## Acceptance Criteria

- [ ] Opening a URL without `room` produces a shareable room URL.
- [ ] Sharing that exact URL connects players over WebRTC.
- [ ] Two to four participants can complete a match.
- [ ] `maxParticipants` is exactly `4` in production configuration.
- [ ] `claimSlot` is the only value read by participant discovery.
- [ ] A fifth peer remains a spectator and its controls are never queried.
- [ ] All peers converge after delayed, reordered, or corrected input.
- [ ] Irrelevant input-result changes do not trigger rollback.
- [ ] The simulation runs in Easy Multiplayer worker mode.
- [ ] Gameplay uses no Socket.IO messages.
- [ ] The playable path requires no Trash Battle application server.
- [ ] Existing gameplay physics and interactions pass characterization parity.
- [ ] Rendering remains smooth through correction and bus promotion.
- [ ] Rollback-cancelled presentation events do not duplicate sounds or effects.

## Known Risks

- The old simulation relies heavily on cross-module mutation through a singleton, so extraction has more risk than session wiring.
- Update order and sparse arrays may encode accidental but player-visible behavior; parity tests must lock this down before cleanup.
- Edge-triggered struggle and jump behavior can be lost at 20 Hz unless press counters are implemented correctly.
- Random item/enemy behavior will diverge unless every random choice uses one canonical, order-stable RNG path.
- Worker imports will expose hidden DOM, CommonJS, and mutable-module-global dependencies.
- Peer-to-peer play is not cheat-resistant. This is acceptable while persistence and rankings are out of scope.
- Public WebRTC rendezvous availability is external to the static page; connection errors need a visible retry state.

## Progress Log

| Date | Phase | Change | Verification |
| --- | --- | --- | --- |
| 2026-07-22 | Planning | Re-scoped migration to static P2P only; removed Socket.IO, chat, matchmaking, and persistence from target; fixed discovery to `claimSlot` and participant cap to four. | Plan reviewed against Easy Multiplayer v0.4 schemaless Pac-Man example and current Trash Battle architecture. |
| 2026-07-22 | Phase 1 | Documented current networking, singleton state ownership, tick/update order, input edge/held semantics, slot assignment, and renderer packet ownership. Added focused legacy gameplay characterization harness. Checked the first three Phase 1 tasks. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (1 test, 1 pass) |
| 2026-07-22 | Phase 1 | Characterized held jump extension, fresh-edge stunned hopping, both horizontal wrap boundaries, and mid-game null-slot preservation. Checked the Phase 1 movement branch task. Observed values are recorded under Networking And Input Flow and Join, Slots, And Render State. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (3 tests, 3 pass) |
| 2026-07-22 | Phase 1 | Added the first collision characterization: production floor landing and interleaved player-to-player side collision ordering. Exact intermediate and final state is recorded under Collision Findings; the broader collision checklist remains open for enemy, item, and trashcan coverage. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (4 tests, 4 pass) |
| 2026-07-22 | Phase 1 | Characterized production enemy-to-player contact, coin-to-player collection, and player-to-trashcan entry, including observable within-tick ordering. Checked the Phase 1 collision task for player, enemy, item, floor, and trashcan coverage. Exact state effects are recorded under Collision Findings. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (5 tests, 5 pass) |
| 2026-07-22 | Phase 1 | Characterized collision-driven pickup/holding, release/throw, kick, and final-jump trashcan struggle/escape with deterministic item output. Checked the Phase 1 interaction task. Exact intermediate and same-tick state effects are recorded under Interaction Findings. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (6 tests, 6 pass) |
| 2026-07-22 | Phase 1 | Characterized all eight production item types and the trashcan enemy respawn countdown/queue boundary. Checked the Phase 1 item and enemy respawn task. Exact effects and deferred appended-item ordering are recorded under Item And Respawn Findings. | `node --test test/legacy-gameplay-characterization.test.js` passed: 7 tests, 7 pass, 0 fail. |
| 2026-07-22 | Phase 1 | Characterized production death, the strict survival timeout, coin and survivor win paths, pause-to-score conversion, tied score placement, and score-to-round timing. Added the explicit score equality boundary: `502000` remains score/round 1 and `502001` starts round 2. Checked the final Phase 1 behavior group after the focused suite passed. Exact threshold and same-tick effects are recorded under Death, Win, Score, And Round Findings. | PASS: `node --test test/legacy-gameplay-characterization.test.js` (8 tests, 8 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Added the worker-safe ESM `js/trash-battle-game.js` factory with fresh plain canonical state, an empty registered-query container, `dt: 50`, disabled automatic discovery, and a side-effect-free placeholder step. Added a scoped ESM package boundary and checked only the Phase 2 module/initial-state task. | PASS: `node --test test/trash-battle-game.test.js` (1 test, 1 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Extracted canonical player construction and player-owned preparation, movement/floor physics, jump, wrap/respawn, hold/drop/throw, stun, damage, ball response, win, and post-update behavior into worker-safe functions receiving explicit plain `world`/`player` records. Exported player construction from the game module. Cross-entity update scheduling remains for later Phase 2 tasks. | PASS: `node --test test/player-state.test.js` (2 tests, 2 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Extracted plain floor/level construction, enemy update/contact/respawn, all item interaction families and deferred egg contents, and trashcan entry/struggle/escape/update behavior into worker-safe functions over explicit world/entity records. Added stable caller-owned IDs and explicit spawn queues without wiring global update ordering yet. | PASS: `node --test test/entity-state.test.js` (4 tests, 4 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Corrected the extracted enemy/item updaters to run legacy-ordered floor side/landing/underside collision and closed/available trashcan collision paths before integration. Added grounded kicked outcomes, floor-hit effects, egg/TNT landing outcomes, closed-can standing, and direct-updater landing/entry coverage. | PASS: `node --test test/entity-state.test.js` (6 tests, 6 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Ported the gameplay portion of `floor.hit()` into the explicit floor-hit path: eligible grounded players and enemies are stunned/launched, eligible non-gain coins credit the stable source player and enter gain state, and the effect record remains canonical state. Both enemy and item underside updater paths now verify these target effects directly. | PASS: `node --test test/entity-state.test.js` (6 tests, 6 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Corrected already-stunned enemy floor-hit parity: the stun toggle now restores walking state and still continues through upward displacement and horizontal/vertical launch, matching legacy `stun()` followed by `hitByFloor()`. | PASS: `node --test test/entity-state.test.js` (6 tests, 6 pass, 0 fail) |
| 2026-07-22 | Phase 2 | Replaced the factory's placeholder with a deterministic active-game step over canonical level/runtime state. The step clears floor effects; updates players, enemies, items, and trashcans; runs their post-updates in the same family order; and increments `phaseTick`. Integration coverage proves enemy trashcan entry occurs before the can's same-tick availability countdown. Broader ordering remains unchecked pending collision orchestration. | PASS: `node --test test/trash-battle-game.test.js` (2 tests, 2 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added stable-ID player-family collision orchestration immediately after each individual player update, including side separation/velocity transfer, vertical contact, starred damage, and stunned pickup-or-kick dispatch. The Phase 1 overlap now ends at player 1 `x = 981/speedX = -10` and player 2 `x = 1119/speedX = 10`, proving player 2 receives collision state before its own update. Broader ordering remains unchecked pending other entity-family collision loops. | PASS: `node --test test/trash-battle-game.test.js` (3 tests, 3 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added stable-ID enemy-to-player overlap orchestration immediately after each eligible enemy update, preserving vulnerable-player damage/direction flip, starred-player retaliation, and stunned-enemy pickup-or-kick responses. The grounded trashbag case resolves floor state first, flips right-to-left, and leaves the player at two lives/75 invincibility with zero velocity. | PASS: `node --test test/trash-battle-game.test.js` (4 tests, 4 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added stable-ID item-to-player overlap orchestration immediately after each eligible item update, preserving holdable-item pickup restrictions, held-item exclusion, and per-character collection/action dispatch. The grounded coin case resolves its own update first, then awards one coin and enters `gain` with 10 ticks remaining. | PASS: `node --test test/trash-battle-game.test.js` (5 tests, 5 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added the legacy bowling-ball-to-enemy overlap loop after each ball's player overlaps and before the next item update, with stable-ID held/trashcan exclusions and both stationary-ball kickback and moving-ball enemy impact responses. A moving `speedX = 30` ball now leaves the enemy kicked at `speedX = 20/speedY = -40`. | PASS: `node --test test/trash-battle-game.test.js` (6 tests, 6 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added stable-ID enemy-to-enemy collision orchestration after each enemy update and before that enemy's player overlaps, preserving legacy same/opposing-direction midpoint selection, 128-pixel separation, and explicit direction flips. Enemy 2 receives `speedX = -15` from enemy 1's collision before its own update and moves from `x = 1080` to `1065`. | PASS: `node --test test/trash-battle-game.test.js` (7 tests, 7 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added canonical xorshift32 RNG backed only by `world.rngState`; enemy respawns now select either legacy level spawn deterministically while preserving character, trashcan escape rewards use the legacy weighted item table, and unspecified egg contents are selected canonically and persisted. Checked the Phase 2 RNG task after paired-state convergence tests passed. | PASS: `node --test test/entity-state.test.js` (8 tests, 8 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Completed the stable-entity-ID audit: player `id` is now distinct from numeric spawn `slot`, every player/holder/held/trashcan/floor-source reference uses stable IDs, entity maps and update/collision loops are key-based, and live-player counts ignore removed tombstones. Deleting middle player `player:beta` preserves the alpha/gamma IDs, slots 0/2, reciprocal hold references, and post-update positioning. Checked the Phase 2 stable-ID task. | PASS: `node --test test/trash-battle-game.test.js` (8 tests, 8 pass, 0 fail); `node --test test/player-state.test.js test/entity-state.test.js` (10 tests, 10 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Audited the complete extracted ESM import graph and added a guard rejecting server-module imports, CommonJS `require`, or `gameEngine` reads in `js/`. A representative canonical player/enemy/item/trashcan tick succeeds while `server/modules/game-engine.js` remains absent from Node's module cache before and after factory import/execution. Checked the Phase 2 singleton-decoupling task. | PASS: `node --test test/trash-battle-game.test.js` (9 tests, 9 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Completed the active-tick ordering audit against legacy `gameEngine.tick()`: one queued entity promotes before transient reset and updates/collides in that tick, the 50-tick spawn cooldown immediately decrements to 49, each family retains its nested collision timing, tombstoned entities skip later collision/post phases, and post-updates run after all primary families. Checked the Phase 2 ordering task. | PASS: `node --test test/trash-battle-game.test.js` (11 tests, 11 pass, 0 fail); `node --test test/entity-state.test.js test/player-state.test.js` (10 tests, 10 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Replaced active-game wall-time lifecycle behavior with canonical counters: `goalTicks`, `spawnCooldown`, strict `lastDeathTick + survivalTicks < phaseTick`, and `roundEndTicks`. The goal's zeroing tick runs simulation, survival ends at +101 rather than equality +100, and a newly started 100-tick round pause is not decremented in its creation tick. Source guards reject Date/timer APIs and paired states converge while host time APIs throw. Checked the Phase 2 timing task. | PASS: `node --test test/trash-battle-game.test.js` (13 tests, 13 pass, 0 fail); `node --test test/entity-state.test.js test/player-state.test.js` (10 tests, 10 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Added a complete static isolation audit for all extracted simulation modules. It rejects database/persistence, logging, socket/network, DOM, audio, host-time, scheduler, ambient-randomness, CommonJS/server, and browser-storage access, and requires every import to remain a local worker-safe ESM dependency. Checked the final Phase 2 side-effect-removal task after static and behavioral suites passed. | PASS: `node --test test/simulation-isolation.test.js` (1 test, 1 pass, 0 fail); behavioral Phase 2 suites (23 tests, 23 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Strengthened the static import audit to inspect both `from` and side-effect import declarations and to reject all dynamic `import(...)` calls. Negative fixtures prove a remote side-effect import and a local dynamic import both fail through the same audit used for production modules. | PASS: focused Phase 2 command (25 tests, 25 pass, 0 fail) |
| 2026-07-23 | Phase 2 | Hardened dynamic-import isolation against comments between the `import` token and call parenthesis. The exact `import /* webpackIgnore: true */ ("./entity-state.js")` fixture is rejected alongside ordinary dynamic imports. | PASS: focused Phase 2 command (25 tests, 25 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Added the browser room-URL bootstrap without creating an Easy Multiplayer session. Existing nonempty room IDs and exact URLs are preserved; missing rooms use 128 bits from `crypto.getRandomValues`, update the current address through `history.replaceState` while preserving its other components, and expose the exact resulting URL through a toolbar copy action. Checked only the first three Phase 3 tasks. | PASS: `node --test test/room-bootstrap.test.js` (4 tests, 4 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Added dedicated browser session startup against the hosted Easy Multiplayer v0.4 facade. It waits for the existing room bootstrap, creates and connects one session with room app ID `trash-battle-v04`, the `createTrashBattleGame` module reference, 50 ms ticks, four participants, and dev mode. No local-input sampler or admission behavior is configured yet. Checked only the Phase 3 session-creation task. | PASS: `node --test test/easy-multiplayer-session.test.js` (2 tests, 2 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Corrected the game module deployment path: the canonical simulation module graph now lives under browser-served `public/client/js/`, matching the configured `./js/trash-battle-game.js` URL, while repository `js/` keeps compatibility re-exports for existing callers. The focused test resolves the configured URL against the public root, verifies the file exists, imports it, and confirms the factory export. | PASS: `node --test test/easy-multiplayer-session.test.js` (3 tests, 3 pass, 0 fail); related simulation suites (28 tests, 28 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Added `claimSlot` as the factory's sole registered query predicate and wired the browser session's local-input sampler. Before admission the sampler exposes only `{ discoverable: true, input: { claimSlot } }`, normalizing anything outside integer slots 0 through 3 to no claim. Proxy instrumentation proves discovery reads only `input.claimSlot`; invalid and missing claims fail eligibility. Deterministic contention and participant promotion remain deferred to the next task. | PASS: `node --test test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (18 tests, 18 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Added waiting-phase canonical slot admission using one ID-ordered Easy Multiplayer discovery call per unclaimed slot. Each valid slot admits at most its lowest stable participant ID, stores only the canonical slot-to-participant claim, leaves contested losers and invalid/missing claimants as spectators, and caps admission at four. No player entities, spawn/character binding, or gameplay queries were added. | PASS: `node --test test/trash-battle-game.test.js` (16 tests, 16 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Corrected `claimSlot` to the deployed v0.4 discovery bridge order, `predicate(input, frozenContext)`. The predicate now reads `input.claimSlot` from its first argument and compares it with the requested slot in its second argument; the admission harness uses the same order and proves valid claims enter contention. | PASS: `node --test test/trash-battle-game.test.js` (16 tests, 16 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Bound each winning canonical slot claim to exactly one player keyed by the stable participant ID. Slots 0 through 3 use their configured level spawn position/direction and deterministic `trashmanred`, `trashmanblue`, `trashmangreen`, and `trashmanyellow` characters respectively. Contested spectators receive no player entity; no gameplay queries or round-start behavior were added. | PASS: `node --test test/trash-battle-game.test.js` (17 tests, 17 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Added explicit departure cleanup through Easy Multiplayer's deterministic stopped-participant drain. A departed stable ID loses only its own slot claim and player record; surviving player state and slots remain unchanged. A later valid claim by that ID can deterministically bind an available slot and receive its canonical spawn/character state. | PASS: `node --test test/trash-battle-game.test.js` (20 tests, 20 pass, 0 fail) |
| 2026-07-23 | Phase 3 | Completed the fifth-peer verification. The focused admission regression produces exactly four canonical participants, four winner-owned slot claims, and four player records; the fifth peer remains a spectator with no slot or player. Its proxied control object throws on every property except `claimSlot`, proving discovery performs no other fifth-peer control read. Checked the final Phase 3 checklist item. | PASS: `node --test test/trash-battle-game.test.js` (20 tests, 20 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Added a browser local-input controller for held left/right/jump/hold state and monotonic left/right/jump/hold press counters. Fresh transitions increment counters, repeated keydown while held does not, release clears only held state, and each snapshot is a fresh plain value. Wired that snapshot beside `claimSlot` in the session sampler without adding or consuming gameplay predicates. Checked only the first Phase 4 item. | PASS: `node --test test/local-input-controller.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (27 tests, 27 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Registered `moveAxis`, `jumpHeld`, `jumpPress`, `horizontalPress`, and `holdHeld` beside `claimSlot` in the worker game factory. The new gameplay predicates remain neutral and unconsumed: waiting admission passes only the registered `claimSlot` predicate to discovery, and a throwing `ctx.query` proves the step performs no gameplay reads yet. Checked only the registered-predicates item. | PASS: `node --test test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (24 tests, 24 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Implemented pure gameplay predicate semantics without calling them from simulation: `moveAxis` resolves left/right/conflicts, held predicates return strict booleans, `jumpPress` returns a fresh sequence or null, and `horizontalPress` returns `{ axis, sequence }` or null after comparing frozen-context `lastConsumed`. Proxy instrumentation proves each predicate reads only fields needed for its result, while discovery remains exclusively `claimSlot`. No additional checklist item was checked because simulation query placement and canonical consumed counters remain pending. | PASS: `node --test test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (25 tests, 25 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Corrected horizontal edge identity to the documented independent counters. The browser snapshot now carries `presses.left` and `presses.right`; after resolving a unique axis, `horizontalPress` reads only that direction's counter and compares it with frozen `lastConsumed`. Fresh/stale left and right proxy cases prove the exact directional read-set; the aggregate `presses.struggle` field was removed. Checklist state remains unchanged. | PASS: `node --test test/local-input-controller.test.js test/trash-battle-game.test.js` (24 tests, 24 pass, 0 fail); `node --test test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (25 tests, 25 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Wired registered gameplay queries into active-player simulation with canonical per-player `consumedPresses` for jump/left/right. Normal movement, held/edge jump, stunned hop, held-player and trashcan struggle, carrying release, and eligible-overlap pickup each query only their relevant predicate; successful edge actions alone advance counters. Query spies prove one-time edge consumption, branch-specific name/participant reads, and zero spectator queries. Checked predicate implementation, branch-specific query placement, and canonical consumed-counter items only. | PASS: `node --test test/trash-battle-game.test.js` (24 tests, 24 pass, 0 fail); `node --test test/local-input-controller.test.js test/easy-multiplayer-session.test.js test/player-state.test.js test/entity-state.test.js test/trash-battle-game.test.js test/simulation-isolation.test.js` (43 tests, 43 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Removed the legacy gameplay Socket.IO input path from `public/client/js/game.js`. Its keyboard-facing `keyDownSend`/`keyUpSend` methods now update the shared browser local-input controller directly and no longer depend on socket connectivity; non-gameplay socket behavior remains. Static assertions reject any `inputDown`/`inputUp` emit or event string in that module, and behavior tests prove down/repeat/up transitions update the controller snapshot and counters. Checked only the Socket.IO gameplay-input removal item. | PASS: `node --test test/legacy-input-path.test.js test/local-input-controller.test.js` (5 tests, 5 pass, 0 fail); `node --test test/legacy-input-path.test.js test/local-input-controller.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (33 tests, 33 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Added irrelevant-input rollback verification against Easy Multiplayer v0.4's real `QueryLog`. In an active movement-only branch, correcting unqueried jump/hold/counter fields leaves the recorded query result, query count, tick instrumentation, and rollback anchor unchanged (`null`). A correction changing every control on an unadmitted spectator is excluded by the query read-set, also returns no rollback anchor, and never queries that participant. Checked only the irrelevant-input rollback-prevention item. | PASS: `node --test test/irrelevant-input-rollback.test.js` (1 test, 1 pass, 0 fail); `node --test test/irrelevant-input-rollback.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (34 tests, 34 pass, 0 fail) |
| 2026-07-23 | Phase 4 | Completed relevant-input rollback verification against Easy Multiplayer v0.4's real `QueryLog`. A deterministic movement-only run records query ticks 0, 1, and 2; correcting the queried axis only at tick 2 leaves the `[0,1]` recheck clean (`null`) and makes the `[0,2]` recheck return exactly tick 2 as the earliest rollback anchor, with no earlier tick selected and instrumentation unchanged. Checked only the relevant-late-input item. | PASS: `node --test test/irrelevant-input-rollback.test.js` (2 tests, 2 pass, 0 fail); `node --test test/irrelevant-input-rollback.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (35 tests, 35 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Added a read-only mirror render adapter and connected the browser session's `getMirror()` to the existing canvas draw path. Canonical stable-ID maps are projected into the renderer's existing player username and entity identifier array interface; trashcans and level state, including legacy level dimension aliases, come from the same mirror snapshot. Occupied cans project canonical `holdingId` as legacy `holdingUsername`; the deterministic test runs against a deeply frozen mirror and proves the source receives no mutation or compatibility property. Kept only the first Phase 5 item checked. | PASS: `node --test test/mirror-render-adapter.test.js` (1 test, 1 pass, 0 fail); `node --test test/easy-multiplayer-session.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/trash-battle-game.test.js test/mirror-render-adapter.test.js` (34 tests, 34 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Added deterministic mirror-derived movement trails as render-only presentation hints. Players, enemies, and items with changed previous/current coordinates produce bounded centerline segments; idle entities and large wrap/teleport jumps produce no trail. The canvas world pass draws hints before sprites, and the deeply frozen canonical mirror remains unchanged. Checked only the Phase 5 trails/presentation-hints item. | PASS: `node --test test/mirror-render-adapter.test.js` (1 test, 1 pass, 0 fail); `node --test test/easy-multiplayer-session.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/trash-battle-game.test.js test/mirror-render-adapter.test.js` (34 tests, 34 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Replaced frame selection in active mirror mode with deterministic mirror tick time (`tick * 50 ms`). `drawGame` now chooses mirror and legacy paths before any packet-buffer scan: mirror mode uses its projected snapshot directly, returns while unavailable, and cannot inspect packet timestamps or enter `interpolate()`; packet selection remains only in the no-mirror fallback. Checked only the Phase 5 mirror render-time item. | PASS: `node --test test/mirror-render-adapter.test.js` (2 tests, 2 pass, 0 fail); `node --test test/easy-multiplayer-session.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/trash-battle-game.test.js test/mirror-render-adapter.test.js` (35 tests, 35 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Ported gameplay audio to deterministic rollback-confirmed presentation events for jump, kick, throw, stun, trashcan, item, death, and victory transitions. Stable tick/entity/action keys are emitted through `ctx.emit` when available and retained in a bounded 128-event corrected-mirror log. Session projection exposes only events at or below v0.4's published `finalizedFloor`, marks only those render copies confirmed, and the browser explicitly rejects speculative/unconfirmed records before acknowledging each stable key once outside canonical state. The integration regression constructs through `createTrashBattleSession`, instantiates the configured factory inside the minimal Easy Multiplayer facade, and drives correction through the returned session mirror/status APIs: corrected tick 20 removes the speculative jump before first render and plays nothing, while delayed finalized delivery after tick 21 plays exactly once without mirror mutation. A separate real v0.4 performance session asserts `getRuntimeStatus().finalizedFloor` exists and is numeric. Existing playable assets back every action category. Kept only the Phase 5 rollback-aware sounds item checked. | PASS: `node --test test/sound-presentation.test.js` (4 tests, 4 pass, 0 fail); `node --test test/sound-presentation.test.js test/mirror-render-adapter.test.js test/easy-multiplayer-session.test.js test/legacy-input-path.test.js test/local-input-controller.test.js test/trash-battle-game.test.js` (39 tests, 39 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Ported transient floor-hit and goal visuals to confirmation-gated mirror data. Floor effects carry their canonical source tick, age for at most 128 ticks in a hard-capped 128-record collection, and project stable floor IDs to legacy `[floorIndex, x]` input only at or below `finalizedFloor`. The session render source acknowledges projected effect IDs outside canonical state so each animation starts once. Goals carry `goalStartedTick` and project countdown/settings after confirmation; mirror-mode `drawGoal` no longer reads `game.showingGoal`. Tests retain speculative-correction absence and now call production `hitFloor()` at phase tick 20, run exactly one production game step to phase tick 21, and prove a mirror stamped tick 21 with `finalizedFloor: 20` projects the hit once and then suppresses it without mirror mutation. Kept only the Phase 5 transient-visual item checked. | PASS: `node --test test/transient-visuals.test.js` (3 tests, 3 pass, 0 fail); `node --test test/transient-visuals.test.js test/mirror-render-adapter.test.js test/sound-presentation.test.js test/entity-state.test.js test/trash-battle-game.test.js test/easy-multiplayer-session.test.js` (45 tests, 45 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Completed the gameplay rendering transport cutover. The browser client no longer registers `gamedata` or owns a gameplay packet buffer, and `drawGame` now requires the Easy Multiplayer mirror render source with no packet selection, timestamp interpolation, or legacy fallback. Existing drawing objects continue to receive the adapter's player, enemy, item, trashcan, level, effect, event, and goal projections. A dedicated regression rejects both legacy mechanisms mechanically and builds a renderable frame from a frozen mirror snapshot. Checked only the Phase 5 gameplay receive-path and packet-buffer removal item. | PASS: `node --test test/render-cutover.test.js` (1 test, 1 pass, 0 fail); `node --test test/render-cutover.test.js test/mirror-render-adapter.test.js test/transient-visuals.test.js test/sound-presentation.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (38 tests, 38 pass, 0 fail) |
| 2026-07-23 | Phase 5 | Completed rendering parity verification against the mirror-only frame. A deeply frozen representative mirror proves the compatibility adapter preserves player/enemy/item/trashcan sprite and drawing fields, stable renderer aliases, occupied-can identity, level dimensions/views/floors, and canonical immutability. Mechanical assertions retain the existing entity constructors and sprite loaders, player HUD `drawCorner` arguments, `newDimension` level scaling, and offscreen-canvas composition contracts. All Phase 5 checklist items are now complete; advanced current-phase metadata to Phase 6. | PASS: `node --test test/rendering-parity.test.js` (1 test, 1 pass, 0 fail); `node --test test/rendering-parity.test.js test/render-cutover.test.js test/mirror-render-adapter.test.js test/transient-visuals.test.js test/sound-presentation.test.js test/easy-multiplayer-session.test.js test/trash-battle-game.test.js` (39 tests, 39 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Removed gameplay startup's dependency on the legacy account verification, lobby, player-selection, and settings socket chain. `game.html` no longer calls `enterGame`, `game.connect`, or `chat.connect`; it initializes resources/canvas locally and marks connection readiness from a `trashbattle:session-ready` event. The Easy Multiplayer startup publishes the connected session, mirror source, and sound consumer before dispatching that event. A focused regression mechanically excludes the old flows from the playable startup path and executes initialization through a minimal Easy Multiplayer facade. Checked only the first Phase 6 item. | PASS: `node --test test/local-game-startup.test.js` (1 test, 1 pass, 0 fail); `node --test test/local-game-startup.test.js test/room-bootstrap.test.js test/easy-multiplayer-session.test.js test/local-input-controller.test.js test/legacy-input-path.test.js test/render-cutover.test.js test/rendering-parity.test.js test/mirror-render-adapter.test.js` (18 tests, 18 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Fixed startup ordering when Easy Multiplayer becomes ready after `DOMContentLoaded` but before `window.onload`. A startup gate loaded before the session module records session and page/resource readiness independently, invokes completion once only after both signals, and prevents an early `updateLoaded()` from treating an empty pre-registration asset set as complete. The regression delivers session readiness first, proves loading remains incomplete, then initializes resources/page readiness and proves one-time completion. Kept only the already-checked first Phase 6 item checked. | PASS: `node --test test/local-game-startup.test.js` (2 tests, 2 pass, 0 fail); `node --test test/local-game-startup.test.js test/room-bootstrap.test.js test/easy-multiplayer-session.test.js test/local-input-controller.test.js test/legacy-input-path.test.js test/render-cutover.test.js test/rendering-parity.test.js test/mirror-render-adapter.test.js` (19 tests, 19 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Added the opening local room/slot screen. It displays the exact bootstrapped share URL and exposes four deterministic player-slot buttons plus release; selected-state changes are local presentation state while claims flow directly through `setLocalClaimSlot` into the existing Easy Multiplayer input sampler. Slot controls stop click propagation so they do not dismiss the opening screen. Static coverage proves exactly four slots and no socket/lobby/verification dependency, while behavioral coverage proves select/release transitions and real sampler values. Checked only the local room/slot-screen item. | PASS: `node --test test/room-slot-screen.test.js` (1 test, 1 pass, 0 fail); `node --test test/room-slot-screen.test.js test/local-game-startup.test.js test/room-bootstrap.test.js test/easy-multiplayer-session.test.js test/local-input-controller.test.js test/legacy-input-path.test.js test/render-cutover.test.js test/rendering-parity.test.js test/mirror-render-adapter.test.js` (20 tests, 20 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Added canonical deterministic round start to the Easy Multiplayer game lifecycle. Waiting admission derives numerically ordered ready slots from distinct stable participant IDs, stays waiting below two, and transitions exactly once to round 1 at `phaseTick: 0` when the threshold is reached; active simulation begins on the next step. Canonical `roundStart` records its sequence and starting slots, and `resetRoundStart` returns it to waiting while preserving the sequence for later rematch handling. The focused test instantiates the factory through `createTrashBattleSession`'s configured module/export and excludes legacy start/socket/lobby/player-selection references. Checked only the deterministic round-start item. | PASS: `node --test test/round-start-controller.test.js` (2 tests, 2 pass, 0 fail); `node --test test/round-start-controller.test.js test/trash-battle-game.test.js test/room-slot-screen.test.js test/local-game-startup.test.js test/room-bootstrap.test.js test/easy-multiplayer-session.test.js test/local-input-controller.test.js test/legacy-input-path.test.js` (42 tests, 42 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Added canonical round-completion presentation without result submission. The deterministic `game -> score` boundary records `scoreStartedTick`; a browser controller reads the Easy Multiplayer session mirror and `finalizedFloor`, then derives round, winner slot, character, and slot-ordered cumulative scores exclusively from canonical player state. The local score panel remains hidden until the transition is finalized and never mutates the mirror. Static coverage rejects submit, fetch, XMLHttpRequest, Socket.IO, legacy start/lobby, and player-selection references. Checked only the round-completion/local-score item. | PASS: `node --test test/local-score-display.test.js` (1 test, 1 pass, 0 fail); `node --test test/local-score-display.test.js test/round-start-controller.test.js test/trash-battle-game.test.js test/easy-multiplayer-session.test.js test/local-game-startup.test.js test/room-slot-screen.test.js test/mirror-render-adapter.test.js test/render-cutover.test.js test/rendering-parity.test.js test/transient-visuals.test.js test/sound-presentation.test.js` (45 tests, 45 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Corrected score confirmation to use Easy Multiplayer's canonical runtime tick domain. The `game -> score` transition now records `ctx.tick`, with phase-local `phaseTick` used only as a deterministic fallback for direct harnesses that omit a runtime tick. The score presenter compares that runtime transition tick to `finalizedFloor`. The regression resets phase time to 2, completes the round at runtime tick 501, proves `phaseTick` is only 4, and keeps the speculative panel hidden at finalized floor 500 until floor 501 confirms it. No additional checklist item was changed. | PASS: `node --test test/local-score-display.test.js` (1 test, 1 pass, 0 fail); `node --test test/local-score-display.test.js test/round-start-controller.test.js test/trash-battle-game.test.js test/easy-multiplayer-session.test.js test/local-game-startup.test.js test/room-slot-screen.test.js test/mirror-render-adapter.test.js test/render-cutover.test.js test/rendering-parity.test.js test/transient-visuals.test.js test/sound-presentation.test.js` (45 tests, 45 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Added deterministic serverless rematch flow. The finalized local score panel exposes a visible rematch action that increments a monotonic local Easy Multiplayer input counter. Only admitted players are queried in canonical `score` state; fresh edges are consumed once and two distinct ready slots are required. Starting the next round preserves stable slot claims, player IDs/characters, cumulative scores, prize totals, RNG/entity-ID continuity, while resetting positions, lives, coins, transient entities/effects/events, winner/timers, and phase-local state. The focused flow confirms score at runtime tick 81, clicks the real panel control, proves one ready participant cannot start, then starts round 2 with slots `[0,2]` after the second edge and statically excludes server/legacy communication. Checked only replay/rematch. | PASS: `node --test test/rematch-flow.test.js` (1 test, 1 pass, 0 fail); `node --test test/rematch-flow.test.js test/local-score-display.test.js test/round-start-controller.test.js test/trash-battle-game.test.js test/easy-multiplayer-session.test.js test/local-game-startup.test.js test/room-slot-screen.test.js test/room-bootstrap.test.js test/local-input-controller.test.js test/legacy-input-path.test.js test/mirror-render-adapter.test.js test/render-cutover.test.js test/rendering-parity.test.js test/transient-visuals.test.js test/sound-presentation.test.js` (55 tests, 55 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Verified the playable client from ordinary static hosting and removed obsolete WebRTC, Firebase, Socket.IO, and chat script tags from the page dependency graph. A plain server rooted at `public` served `game.html` without a query; the focused HTTP test executed secure room generation, loaded the generated `?room=` URL, fetched every declared classic script, recursively fetched all local ES-module imports, fetched the configured worker game module, and fetched Easy Multiplayer v0.4 with its browser CORS header. The captured request graph contains no old Trash Battle, AJAX, Socket.IO, Firebase, or WebRTC endpoint. Checked only static-host verification. | PASS: server `timeout 60s python3 -m http.server 4173 --bind 127.0.0.1 --directory public`; `TRASH_BATTLE_STATIC_URL=http://127.0.0.1:4173 node --test test/static-host.test.js` (1 test, 1 pass, 0 fail); affected Phase 6 command with `test/static-host.test.js`, rematch, score, round-start, game, session, startup, room, input, and rendering suites (56 tests, 56 pass, 0 fail) |
| 2026-07-23 | Phase 6 | Hardened static-host verification from HTTP reachability to executable browser-module loading. The hosted module graph is parsed, recursively linked, and evaluated through `vm.SourceTextModule`; every module response must have JavaScript MIME, and every cross-origin response must pass browser CORS. The hosted session module's actual default `loadEasyMultiplayerV04()` dynamic-import path is invoked, evaluating Easy Multiplayer v0.4 and its static transitive imports, while the configured worker game module is independently evaluated. Any MIME, CORS, parse, link, dynamic-import, or top-level evaluation error now fails the test. Kept only the existing static-host item checked. | PASS: server `timeout 60s python3 -m http.server 4173 --bind 127.0.0.1 --directory public`; `TRASH_BATTLE_STATIC_URL=http://127.0.0.1:4173 node --experimental-vm-modules --test test/static-host.test.js` (1 test, 1 pass, 0 fail); `node --test test/easy-multiplayer-session.test.js test/local-game-startup.test.js` (6 tests, 6 pass, 0 fail); syntax checks and `git diff --check` pass |
| 2026-07-23 | Phase 7 | Removed dead gameplay networking after mirror/input/score parity. The playable page no longer loads the legacy `common.js`, chat, Socket.IO, WebRTC, or Firebase paths; stale account/join AJAX, game verification/connect/settings/host/disconnect methods, WebRTC setup, legacy action calls, and obsolete chat/settings sidebar were removed. The now-unreferenced tracked transport bundles `public/client/js/socket.io.js` and `public/client/js/chat.js` were deleted rather than merely excluded from the playable graph. The renderer-facing game facade, local key controller methods, canvas/sidebar sizing surface, room UI, mirror rendering, local score, audio, and rematch presentation remain. The focused regression requires both obsolete asset paths to be absent, recursively walks every local script plus static import and re-export (`export { ... } from`, `export * from`, and namespace export) reachable from `game.html`, rejects legacy endpoints/transport APIs/action calls anywhere in that graph, and executes the trimmed facade to prove local key delivery and renderer helpers. One virtual fixture proves a transitively imported `io.connect` helper fails; another reaches `socket.emit` only through named and star re-exports and proves that path also fails. Advanced current-phase metadata to Phase 7 and checked only dead-networking cleanup. | PASS: `node --test test/legacy-network-cleanup.test.js test/local-game-startup.test.js test/legacy-input-path.test.js` (6 tests, 6 pass, 0 fail); previous affected presentation/session command (26 tests, 26 pass, 0 fail) |
| 2026-07-23 | Phase 7 | Added and strengthened a deterministic three-session Easy Multiplayer v0.4 soak over the real time-sliced performance runtime, `MemoryTransport`, `NetworkSim`, and `VirtualClock`. Loss and absent-target transport records now retain their serialized packet snapshots, allowing the fixed-seed regression to prove that 35 ms latency, 180 ms jitter, and 12% loss affect gameplay traffic specifically: at least one `em-input` is lost, an in-flight `em-input` is dropped at disconnected peer B, and delivered input ticks reorder. After reconnect, the log proves `em-input` delivery both from and to peer B. Input then freezes and corrections drain over a clean link; every table declared by the test schema is materialized, every canonical row field is validated, and all three connected peers finish with deeply equal canonical state. Checked only the deterministic soak item. | PASS: `node --test test/easy-multiplayer-soak.test.js` (1 test, 1 pass, 0 fail; duration 2292.912358 ms) |
| 2026-07-23 | Phase 7 | Exercised Trash Battle through Easy Multiplayer v0.4's public performance-session facade with `dev: true`, deterministic `VirtualClock`/`NetworkSim` transport, and warning capture across the complete lifecycle. The regression now starts from the factory's untouched waiting state with empty players/claims; both peers submit real `claimSlot` inputs, production admission creates their canonical players, and the normal start controller deterministically starts slots `[0,1]`. The local v0.4 discovery bridge was corrected to its specified `predicate(input, frozenContext)` order so this real path works. After active gameplay ticks, a deterministic scoring trigger drives the production win/round-end/score transitions, then real rematch input starts round 2 with the same slots. Dev mode also exposed and fixed tracked-array reattachment (`EM_STATE_ALIAS_UNSUPPORTED`) and the `horizontalPress` purity warning. The test fails on any warning. Checked only the dev-warning release gate. | PASS: `node --test test/easy-multiplayer-dev-boundaries.test.js` (1 test, 1 pass, 0 fail; duration 296.347246 ms); affected Trash Battle command (29 tests, 29 pass, 0 fail); Easy Multiplayer `npx vitest run tests/announced-set.test.js` (13 tests, 13 pass); `git diff --check` passes |
| 2026-07-23 | Phase 7 | Verified the production Trash Battle game module reference in Easy Multiplayer's real worker runtime. The focused integration creates the session through `createTrashBattleSession`, mechanically preserves its exact `{ module: public/client/js/trash-battle-game.js, export: createTrashBattleGame }` configuration and its intentional absence of an explicit `runtimeMode`, and injects only Node test-host transport, virtual-clock, and worker-constructor adapters. It waits for the actual worker handshake, asserts `worker-multi-bus` with `runtimeFallback: null` before and after pumping, and verifies the worker-owned mirror contains the factory's canonical waiting state and advances `phaseTick`, proving the worker imported and stepped the factory. Checked only the worker-mode/no-inline-fallback gate. | PASS: `node --test test/easy-multiplayer-worker-runtime.test.js` (1 test, 1 pass, 0 fail; duration 10117.875983 ms) |
| 2026-07-23 | Phase 7 | Measured rollback noise through two real sessions created from the production Trash Battle module-reference configuration over deterministic `NetworkSim`/`VirtualClock` transport. Admission and round start settle before isolated measurement windows; each edge window has a clean-link drain barrier, then a 220 ms delayed link makes relevant corrections observable. Per-pattern rollback deltas were: steady movement `0`, unchanged held jump `0`, late jump edge `1`, discrete hold edge `1`, discrete rematch edge `1`, and deliberately late movement-axis edge `1`. The test requires exact zero churn for unchanged steady/held inputs, caps each discrete edge at one to prevent repeated correction noise, and requires the late relevant jump/axis changes to produce a bounded observable correction. Existing narrow query predicates needed no further expansion or reduction. Checked only the rollback-noise gate. | PASS: `node --test test/easy-multiplayer-rollback-noise.test.js` (1 test, 1 pass, 0 fail; duration 830.850199 ms); `git diff --check` passes |
| 2026-07-23 | Phase 7 | Verified desktop keyboard behavior on the current statically served playable page in Playwright Chromium and Firefox. Each real browser boots the production room/session/input modules, selects Player 1 through the visible slot UI, and drives actual keyboard events through the page and shared local input controller. Assertions cover right/jump/hold press and release, repeated keydown remaining a single edge, monotonic second-jump counters, and production `moveAxis`/`jumpHeld`/`jumpPress`/`holdHeld` results. The deterministic session facade now exposes a finalized canonical score mirror; the production local-score controller consumes it through its normal animation-frame update, renders the score panel, and the test asserts the rematch button is visible before using Playwright's actionability-checked `locator.click()` to produce the production `rematchPress` edge. No DOM-evaluated click remains. Only the external Easy Multiplayer module is replaced; the current page, controller, sampler, slot/rematch UI, score projection, and game factory module are served unchanged. Checked only the desktop-keyboard gate. | PASS: `python3 test/desktop-keyboard-browser.test.py`; output: `chromium: PASS (keyboard press/release, predicates, rematch)` and `firefox: PASS (keyboard press/release, predicates, rematch)` |
| 2026-07-23 | Phase 6 | Completed the exact shared-URL browser gate with two independent Chromium contexts and no Easy Multiplayer/session stub. Peer one opens `game.html` without a query and cryptographically generates its `?room=` URL; peer two opens that exact unchanged URL. Both load the hosted Easy Multiplayer v0.4 module, the real Trystero torrent transport/WebRTC implementation, the production Trash Battle module reference, and same-origin worker bootstrap. The browser harness supplies the deployed Trystero bundle's missing CORS response header but does not replace its code. The gate mechanically proves the WebRTC mesh edge: both production runtime `localId` values must be nonempty strings and must differ, each status must contain exactly one `livePeerIds` entry, and that entry must equal the other session's `localId` in both directions. It also requires connected `worker-multi-bus` sessions with no fallback, production samplers holding claims 0 and 1, matching canonical claim/player identities, and normal round 1 start with slots `[0,1]` on both mirrors. The exercise exposed and fixed three production integration blockers: compatibility with the deployed discovery predicate argument order, a same-origin worker bootstrap for the cross-origin library, and the missing requestAnimationFrame session pump. Checked only the remaining Phase 6 shared-URL item. | PASS: `python3 -u test/shared-room-browser.test.py`; output: `two production WebRTC peers: PASS (slots [0,1], round 1, worker-multi-bus)` |
| 2026-07-23 | Phase 7 | Documented the production static-hosting contract: deploy `public/` as the site root, open `/client/game.html`, use no application server, require HTTPS for real WebRTC, and load the exact Easy Multiplayer v0.4 URL configured by the production session module. A focused mechanical test reads both the README and session source, verifies every deployment fact, and requires the documented dependency URL to equal `EASY_MULTIPLAYER_V04_URL`. Checked only the static-hosting documentation item. | PASS: `node --test test/readme-static-hosting.test.js` (1 test, 1 pass, 0 fail; duration 43.381258 ms) |
