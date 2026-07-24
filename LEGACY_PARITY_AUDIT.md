# Trash Battle Legacy Parity Audit

This audit compares the authoritative legacy game under `server/modules/` with the
deterministic Easy Multiplayer simulation under `public/client/js/`. Easy
Multiplayer compatibility is not permission to change gameplay behavior.

## Fixed and Verified

- Lobby requires an admitted player to press Start.
- Start uses the legacy five-second countdown (`100` ticks at `50ms`).
- Falling below two players cancels the lobby countdown.
- Rejoining does not replay the previously consumed Start press.
- Basic and hard level floor geometry and player/enemy spawn points are present.
- Trashcans expose legacy `character: "trashcan"` renderer data.
- Basic and hard trashcan positions use the legacy 384px placement height.
- Initial enemy queue is FIFO and uses scalar queue records, avoiding tracked-state aliases.
- Medium difficulty queues 6/5/4 enemies for 2/3/4 players.
- Existing focused characterizations cover player movement, collisions, entity
  interactions, item behavior, death, scoring thresholds, and update ordering.

## Restored After Audit

### Phase and Participation Flow

- Character selection now has the legacy 20-second cutoff, deterministic assignment
  of unchosen characters, and two-second post-cutoff delay.
- Admission is lobby-only; character selection does not discover late joiners.
- Selection/game disconnects that leave fewer than two players return to lobby.
- Score presentation advances through states 0-11, includes the five-second
  next-round countdown, and starts the next round automatically.
- `lackOfPlayers` and `somebodyWon` terminal reasons return the room to lobby on
  their legacy timelines.

### Round and Level Initialization

- **Accepted RNG difference.** Legacy constructs nine enemy
  spawn candidates (consuming nine spawn rolls) and queues the difficulty-selected
  prefix. The EM simulation currently rolls only once per queued enemy. Spawn
  distributions remain deterministic and valid, but later random outcomes can use a
  different random sequence.
- Canonical settings now include lives, max coins, max score, difficulty, survival
  time, and enabled item types. Easy/medium/hard enemy counts match legacy counts.
- The full admission/countdown/selection/spawn/game/score/next-round lifecycle runs
  under the production tracked worker with `dev: true` and no warnings.

### Gameplay Re-port

- Player updates again preserve the legacy branch order: dead/in-trashcan/held
  exits, carrying and release, movement, floor sides/landing/underside hits,
  trashcan standing/entry, vertical integration, friction, gravity, stun hopping,
  horizontal integration, and wrapping.
- Floor underside collision checks include the legacy wrapped copies at
  `floor.x +/- level.width`; the floor hit is applied before the player is pinned
  below the ledge.
- Player trashcan escape now consumes `setOutOfTrashcan` on the following player
  update instead of leaving the player permanently excluded from updates.
- Enemy records and updates again include the legacy jump timer, trashbag hopping,
  anger progression, rotation states, and off-screen respawn decisions.
- Item records and updates again use permanent default lifetime, bowling-ball
  speed, kicked/rolling rotation, direction changes, disappearing state, and
  side cleanup/wrapping.
- Trashcan updates again include blocked-open checks, delayed opening,
  `openToRelease`, deterministic coin ejection, and forced holder release.
- New production-path regressions cover ledge underside impact, player trashcan
  entry, and the grounded trashbag launch tick reported during live testing.

### Presentation and Timing

- Mirror frames expose the legacy selection countdown/get-ready fields.
- Mirror frames expose canonical score stages, countdown, get-ready, max score, and
  terminal reason through the original renderer contract.
- Rollback-confirmed sound events and transient visuals retain focused timing tests.

## Accepted Difference

- Canonical RNG is deterministic and functional but does not attempt to reproduce
  the exact `Math.random()` sequence or consume the same number of random values as
  the legacy server.

## Areas With Focused Parity Coverage

- Player join identity, stable slots, leave cleanup, and rejoin identity
- Horizontal movement, jumping, jump extension, stun hop, and world wrapping
- Player/floor/player collisions and collision ordering
- Enemy, item, bowling-ball, trashcan, and floor-hit interactions
- Pickup, carry, throw, kick, trashcan struggle, and escape
- Item types, enemy respawn, deterministic random outcomes
- Death, survival timeout, win conditions, score thresholds, and round boundaries
- Active tick family ordering and post-update ordering

Coverage means the tested branch matches its characterized legacy outcome. The
remaining accepted behavioral difference is deterministic RNG sequence selection;
future gameplay changes should add a legacy-oracle characterization before changing
the extracted simulation.
