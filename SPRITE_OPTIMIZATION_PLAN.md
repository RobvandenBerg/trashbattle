# Sprite Optimization Plan

## Objective

Reduce sprite request count, transfer size, and decode overhead without changing
the game's existing visual output, frame timing, tinting, or canvas coordinates.

## Current Findings

- `public/client/sprites/` contains 113 image files totaling about 1.87 MiB.
- The directory contains 87 PNGs, 25 GIFs, and one JPEG.
- Twelve files are animated.
- Ten `.orig.*` files include oversized source artwork and are not runtime assets.
- Gameplay animation is represented by both GIFs and horizontal frame strips.
- The renderer currently expects individual `HTMLImageElement` objects and derives
  animation frame widths from the full image width.
- Starred-player tinting currently reads and transforms complete sprite images.

## Atlas Design

Use one logical manifest with several packed texture pages rather than one
universal image:

1. `lobby-ui`: slot selection, portraits, HUD icons, and score presentation.
2. `gameplay`: players, enemies, items, trashcans, floors, and effects.
3. Add another gameplay page only if packing exceeds a 2048 by 2048 texture.

Each entry records its page, source rectangle, logical dimensions, frame count,
frame order, and animation mode. Atlas pages use transparent padding and
edge extrusion to prevent texture bleeding.

The initial target is the existing 128-pixel logical sprite scale. A 2x atlas
should only be generated when higher-quality source art exists; scaling current
128-pixel files up would increase transfer and memory without adding detail.

## Implementation Phases

### 1. Inventory And Baseline

- [x] Add deterministic recursive discovery, frame decoding, packing, hashed
  pages, and manifest generation through `python3 tools/pack-sprites.py`.
- [x] Add `python3 tools/pack-sprites.py --check` for CI validation without
  rewriting output.
- [x] Add a browser loader that fetches the manifest, resolves content-hashed
  atlas pages, waits for image decoding, and exposes validated draw rectangles.
- [ ] Extract every runtime sprite reference from `resources.js` and renderer
  `loadImage()` calls.
- [ ] Exclude `.orig.*`, unused alternates, demos, and unreachable legacy assets.
- [ ] Record initial request count, bytes, load time, decode time, and GPU memory
  in Chromium and Firefox on desktop and mobile throttling.
- [ ] Capture deterministic screenshots for lobby, gameplay, trashcan effects,
  starred players, item gain, and score.

### 2. Deterministic Atlas Builder

- [ ] Add a repository script that decodes PNG/GIF sources and extracts every
  animation frame.
- [ ] Normalize transparent bounds without changing each frame's logical origin.
- [ ] Pack entries deterministically into pages no larger than 2048 by 2048.
- [ ] Emit PNG atlas pages first to preserve exact alpha/color output.
- [ ] Emit a JSON manifest containing source rectangles and animation metadata.
- [ ] Name generated files with content hashes for immutable caching.

### 3. Renderer Adapter

- [x] Add `loadSpriteAtlas()` and await manifest/page decoding before resource
  registration.
- [x] Materialize atlas entries into source-compatible canvas sprites so the
  existing `drawImage(image, ...)` calls preserve scaling, rotation, wrapping,
  animation strips, and frame counters without renderer behavior changes.
- [x] Route `loadImage("sprites/...")` and eager sprite registration through
  those atlas-backed canvases, producing zero individual sprite requests.
- [ ] Replace full-image runtime tint generation with atlas-aware compositing or
  pre-generated starred variants.
- [ ] Keep backgrounds separate because large full-screen images gain little
  from sprite packing and load on different schedules.

### 4. Staged Loading

- [ ] Load `lobby-ui` before the slot screen becomes interactive.
- [ ] Load `gameplay` in parallel after the lobby is visible.
- [ ] Gate round start on the gameplay atlas only.
- [ ] Avoid loading score-only presentation data until gameplay is ready.

### 5. Parity And Performance Gates

- [ ] Pixel-compare the atlas renderer against the baseline screenshots.
- [ ] Verify every animation frame and loop/non-loop boundary.
- [ ] Verify starred tinting, floor-hit effects, trashcan sprites, rotations,
  world wrapping, HUD, and score rendering.
- [ ] Test Chromium and Firefox at desktop and mobile viewport/device scale.
- [ ] Require fewer requests and improved cold/warm load time before cutover.
- [ ] Keep the old individual-image path until all parity checks pass.

## Expected Result

The common path should require roughly two sprite image requests plus a small
manifest instead of dozens of individual requests. Content-hashed atlas URLs can
then use `Cache-Control: public, max-age=31536000, immutable` safely.
