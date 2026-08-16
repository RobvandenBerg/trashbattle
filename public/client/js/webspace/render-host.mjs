/**
 * render-host.mjs
 *
 * Host-adapter seam for the SHARED Trash Battle renderer.
 *
 * The renderer in `trash-battle-render.mjs` and the input hit-testing in
 * `trash-battle-input.mjs` were lifted VERBATIM out of
 * `public/client/game.html`. The only things that changed are the
 * environment-boundary references, and every one of them is now funnelled
 * through a single `RenderHost` object so the exact same draw code can run in:
 *
 *   - the standalone page (DOM `CanvasRenderingContext2D`), and
 *   - a Webspace Browser content Worker (`OffscreenCanvasRenderingContext2D`,
 *     no DOM at all).
 *
 * NOTHING about the drawing (fonts, colours, coordinates, the lobby.png
 * scrolling background, slot layout, the character-select grid) was changed.
 * If a pixel differs from game.html it is a bug.
 *
 * @typedef {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} DrawingContext
 * @typedef {ImageBitmap|OffscreenCanvas|HTMLCanvasElement|HTMLImageElement} Drawable
 *
 * @typedef {Object} RenderHost
 *
 * @property {DrawingContext} ctx
 *   The 2D drawing context for the GAME AREA canvas (no sidebar / chat). Every
 *   `ctx.*` call in game.html now targets `host.ctx`.
 *
 * @property {number} canvasWidth
 *   Backing pixel width of the draw surface (game.html's `gameWidth`). The
 *   renderer draws the game area ONLY, so this surface must carry the game-area
 *   aspect ratio 2730:2048 (see {@link GAME_AREA_ASPECT}). The host owns any
 *   letterboxing around the pane.
 *
 * @property {number} canvasHeight
 *   Backing pixel height of the draw surface (game.html's `gameHeight`).
 *
 * @property {(path: string) => Drawable} getImage
 *   SYNCHRONOUS lookup of a preloaded drawable for a resource path such as
 *   `sprites/trashmanred/stand_down.png`, `backgrounds/lobby.png`, or
 *   `images/default_profile_picture.png`. Replaces every `loadImage(...)` /
 *   `new Image()` in game.html. The host is expected to preload + cache; this
 *   is a cache lookup. It MUST NOT throw for a missing path: return a 1x1
 *   transparent fallback instead. For `sprites/...` paths the returned drawable
 *   is the atlas-backed canvas (same object game.html's resources.js hands
 *   back), so `.width` / `.height` reflect the composited sprite strip.
 *
 * @property {() => number} now
 *   Monotonic-ish millisecond timestamp. Replaces `performance.now()`,
 *   `Date.now()`, `new Date().getTime()` and the requestAnimationFrame
 *   timestamp. Drives the lobby background scroll.
 *
 * @property {boolean} soundEnabled
 *   Whether sound is on (replaces the `sound` cookie flag).
 *
 * @property {(name: string) => void} playSound
 * @property {(name: string) => void} stopSound
 * @property {(name: string) => void} setMusic
 *   Audio hooks. For the M1 worker host these may be no-ops, but the calls stay
 *   routed through the host so the audio behaviour can be reattached later
 *   without touching the draw code.
 *
 * @property {() => (object|null)} getMirrorFrame
 *   Returns the current mirror render frame (the object produced by
 *   `mirror-render-adapter.mjs` `selectMirrorRenderState`). Replaces
 *   `window.trashBattleMirrorRenderSource()`.
 *
 * @property {string|null} localName
 *   The local participant name. Seeds game.html's global `uname`. The renderer
 *   still re-derives the effective `uname` from the mirror frame's
 *   `localParticipantName` every frame, EXACTLY as game.html's `draw()` does;
 *   `localName` is the identity/fallback used when the frame supplies none.
 *
 * Intent callbacks (replace the `window.trashBattle*` calls in game.html's
 * lobby / character-select input handlers):
 *
 * @property {(slotOrNull: (number|null)) => void} setLocalClaimSlot
 *   Replaces `window.trashBattleSetLocalClaimSlot`.
 * @property {(index: number) => void} setLocalCharacter
 *   Replaces `window.trashBattleSetLocalCharacterChoice`.
 * @property {() => void} requestStart
 *   Replaces `window.trashBattleRequestLocalStart`.
 * @property {() => void} requestRematch
 *   Replaces the score-screen rematch request (wired for later milestones).
 *
 * Portability helpers added to the contract (see substitution notes 3-4):
 *
 * @property {(width: number, height: number) => (OffscreenCanvas|HTMLCanvasElement)} createScratchCanvas
 *   Allocates an offscreen scratch/tint/pattern buffer. DOM host:
 *   `document.createElement('canvas')`; worker host: `new OffscreenCanvas(w,h)`.
 *   REQUIRED for the in-game screen (M2): the level draw buffer, the star tint
 *   buffers and the floor pattern tile all allocate through it. (The callers
 *   pass (0,0) and then set `.width`/`.height`, so any starting size works.)
 *
 * @property {(style: string) => void} [setCursor]
 *   OPTIONAL. Applies a CSS cursor style for lobby/select hover feedback
 *   (game.html wrote `c.style.cursor`). No-op / absent in worker hosts where
 *   there is no cursor element.
 *
 * In-game hooks (M2), all OPTIONAL and no-op when absent:
 *
 * @property {(action: string) => void} [sendKeyDown]
 * @property {(action: string) => void} [sendKeyUp]
 *   Route gameplay key intent (game.html's `game.keyDownSend`/`keyUpSend`, which
 *   targeted `window.trashBattleLocalInputController`). The worker feeds gameplay
 *   input separately, so a worker host typically leaves these unset/overridden.
 *
 * @property {(presentationEvents: Array) => void} [consumeSoundEvents]
 *   Consumes the frame's presentation events for sound playback (game.html's
 *   `window.trashBattleSoundEventConsumer.consume(...)`). Purely audio; no-op for
 *   a silent host.
 */

// Design-space constants, copied VERBATIM from game.html. Design coordinates
// are expressed against 2730x2048 and scaled to the live canvas by
// `newDimension()` inside the renderer.
export const initGameWidth = 2730;
export const initGameHeight = 2048;

// The game area's fixed aspect ratio. The host must size `canvasWidth` /
// `canvasHeight` to this ratio (there is no sidebar in the pane).
export const GAME_AREA_ASPECT = { width: initGameWidth, height: initGameHeight };

// VERBATIM from game.html (`var standardLineWidth = 13;`).
export const standardLineWidth = 13;

// VERBATIM from game.html. Do not touch: fidelity depends on this exact string.
export const font = "wf_segoe-ui_normal,'Segoe UI',Segoe,'Segoe WP',Tahoma,Verdana,Arial,sans-serif";
