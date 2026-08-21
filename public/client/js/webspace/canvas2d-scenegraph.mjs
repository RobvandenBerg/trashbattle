/**
 * canvas2d-scenegraph.mjs
 *
 * PROTOTYPE "Canvas2D -> scene-graph" adapter for the Trash Battle Webspace
 * port. It implements the SUBSET of the `CanvasRenderingContext2D` surface the
 * SHARED renderer (`trash-battle-render.mjs`) actually calls, but instead of
 * rasterising into a canvas that is uploaded as a texture every frame, it EMITS
 * Three.js quads (PlaneGeometry meshes) into a `THREE.Group` container that the
 * host places where the canvas-texture pane used to live.
 *
 * This is a PARALLEL, opt-in path. The canvas-upload path is untouched; this is
 * selected via `configuration.renderMode === 'scenegraph'` in the worker entry.
 *
 * ---------------------------------------------------------------------------
 * COORDINATE CONVENTION (settled, verified via the Playwright lobby harness)
 * ---------------------------------------------------------------------------
 * A pixel (px, py) in canvas space (top-left origin, y DOWN) maps to the
 * container's LOCAL space (origin centre, y UP) as:
 *
 *     lx = (px / canvasWidth  - 0.5) * worldWidth
 *     ly = (0.5 - py / canvasHeight) * worldHeight     (Y FLIP)
 *
 * A rect (px, py, pw, ph) becomes a quad of local size
 *     (pw / canvasWidth * worldWidth, ph / canvasHeight * worldHeight)
 * centred at the mapped centre of the rect.
 *
 * DRAW ORDER (painter's algorithm): an incrementing per-frame counter drives
 * both `mesh.renderOrder` and a tiny `position.z = counter * Z_STEP`, so later
 * draws paint IN FRONT of earlier ones. The counter resets on a full-canvas
 * clearRect() or on the host-called beginFrame().
 *
 * ---------------------------------------------------------------------------
 * ATLAS UV CONVENTION (settled, verified)
 * ---------------------------------------------------------------------------
 * The atlas / raster textures load with `texture.flipY = false`. For an atlas
 * sub-region at TOP-LEFT pixel (x, y) of size (w, h) in a (texW, texH) texture,
 * the plane's UV attribute is written so the quad's TOP edge samples the region
 * top row and the BOTTOM edge samples the region bottom row:
 *
 *     uLeft  = x / texW        uRight = (x + w) / texW
 *     vTop   = y / texH        vBot   = (y + h) / texH
 *     top vertices    -> (u, vTop)
 *     bottom vertices -> (u, vBot)
 *
 * Text is drawn as one textured quad PER GLYPH sampled from a BITMAP FONT ATLAS
 * (a single STATIC CanvasTexture, built once, flipY=false, same UV convention).
 * White glyphs are tinted to fillStyle via the quad material colour.
 *
 * HOST-PUBLICATION MODEL (critical): the Webspace host ships pixels only for
 * OffscreenCanvas-backed CanvasTextures, and it publishes a mesh's canvas
 * textures at CREATION (when the mesh is first added to the scene) -- a
 * material.map assigned AFTER the mesh is added is NOT published (ships as a 1x1
 * placeholder -> blank). A STATIC CanvasTexture (needsUpdate set ONCE) is
 * snapshotted a single time at creation and never re-snapshotted per frame.
 * Therefore every textured mesh (image + glyph) is created WITH its material.map
 * already bound to its texture and never reassigns it; textured meshes are
 * BUCKETED by texture and reused across frames (UV / transform / visibility only).
 */

const Z_STEP = 0.0002;

// A shared 1x1 transparent stand-in never actually drawn (defensive).
function isDrawableHandle(handle) {
	return handle && (handle.texture || handle.isTexture);
}

/**
 * Parse a CSS colour string into { r, g, b } (0..1) plus an alpha multiplier.
 * Supports #rgb / #rrggbb / rgb() / rgba() and CSS named colours (via
 * THREE.Color.setStyle). Alpha comes from an rgba() 4th component, else 1.
 */
function makeColorParser(THREE) {
	const scratch = new THREE.Color();
	return (style) => {
		let alpha = 1;
		if (typeof style === 'string') {
			const rgba = style.match(/rgba?\(([^)]+)\)/i);
			if (rgba) {
				const parts = rgba[1].split(',').map((s) => s.trim());
				if (parts.length === 4) alpha = Math.max(0, Math.min(1, parseFloat(parts[3])));
				try { scratch.setStyle(`rgb(${parts.slice(0, 3).join(',')})`); } catch { scratch.set(0x000000); }
				return { color: scratch, alpha };
			}
			try { scratch.setStyle(style); } catch { scratch.set(0x000000); }
			return { color: scratch, alpha };
		}
		scratch.set(0x000000);
		return { color: scratch, alpha };
	};
}

function parseFontPx(font) {
	if (typeof font !== 'string') return 16;
	const match = font.match(/(\d+(?:\.\d+)?)px/);
	return match ? parseFloat(match[1]) : 16;
}

function createScratchCtx() {
	if (typeof OffscreenCanvas === 'function') {
		return new OffscreenCanvas(8, 8).getContext('2d');
	}
	if (typeof document !== 'undefined') {
		const c = document.createElement('canvas');
		c.width = 8; c.height = 8;
		return c.getContext('2d');
	}
	// Last resort: a measureText-only stub so nothing throws.
	return { font: '', measureText: () => ({ width: 0 }) };
}

function makeScratchCanvas(w, h) {
	if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(Math.max(1, w | 0), Math.max(1, h | 0));
	const c = document.createElement('canvas');
	c.width = Math.max(1, w | 0);
	c.height = Math.max(1, h | 0);
	return c;
}

/**
 * @param {object} options
 * @param {THREE.Group} options.container group placed at the pane transform
 * @param {number} options.canvasWidth  logical canvas pixel width
 * @param {number} options.canvasHeight logical canvas pixel height
 * @param {number} options.worldWidth   container local width in world units
 * @param {number} options.worldHeight  container local height in world units
 * @param {typeof import('three')} options.THREE
 */
export function createCanvas2DSceneContext({ scene, container, canvasWidth, canvasHeight, worldWidth, worldHeight, THREE }) {
	if (!container) throw new Error('CANVAS2D_SCENEGRAPH_CONTAINER_REQUIRED');
	if (!THREE) throw new Error('CANVAS2D_SCENEGRAPH_THREE_REQUIRED');

	const parseColor = makeColorParser(THREE);
	const scratchCtx = createScratchCtx();

	// --- pools ------------------------------------------------------------
	// Each pooled mesh owns its OWN geometry + material (so colour / opacity /
	// UVs are per-quad). We advance an index each frame and hide the leftovers.
	//
	// CRUCIAL host-publication rule: the Webspace host publishes a mesh's canvas
	// textures at CREATION time (findSceneCanvasTextures, when the mesh is first
	// added to the scene). A material.map assigned AFTER the mesh is added is NOT
	// picked up for runtime publication -> the texture ships as a 1x1 placeholder
	// (blank). So every textured mesh (image + glyph) must be created WITH its
	// material.map ALREADY bound to its texture, and never reassign map again.
	// We therefore BUCKET textured meshes by their bound texture: reuse a mesh
	// already bound to a texture across frames (only UV / transform / visibility
	// change per draw). The rect pool has no map, so it stays a flat index pool.
	const rectPool = [];   // MeshBasicMaterial, no map (fillRect / strokeRect)
	let rectIndex = 0;
	let drawCounter = 0;

	// Image meshes bucketed by CONTENT KEY. For atlas SPRITES the key is
	// texture+source-region+dest-size, so each mesh always draws the same sprite
	// frame at the same size -> its UV and scale are set once and never mutated,
	// only its position moves (same rationale as glyphs: the host can lag a scale
	// change on a reused mesh, cramming/warping the sprite). For plain backgrounds
	// (no frames) the key stays texture-only so a continuously-scrolling background
	// does not spawn an unbounded number of meshes. imageUsage counts occurrences
	// per key THIS frame; allImageMeshes is the flat hide-all list.
	const imageMeshesByTex = new Map(); // key -> mesh[]
	const allImageMeshes = [];
	const imageUsage = new Map();       // key -> occurrences used this frame

	// Glyph meshes bucketed by GLYPH KEY (character + pixel size), NOT a flat draw
	// order index. This is critical for the Webspace host: a flat pool reuses one
	// mesh for different letters across frames, mutating its UV (sub-region) AND its
	// scale (glyph width) every reuse. The host propagates those two changes on
	// DIFFERENT paths (geometry-attribute vs transform), and on reuse the UV update
	// lands while the scale update can lag, so a letter renders at the wrong width
	// and the text crams together. Keying by (char,size) means a given mesh ALWAYS
	// draws the same glyph: its UV and scale are set once at creation and never
	// change again, so only its POSITION (the reliable transform path) varies. occ
	// counts simultaneous uses of the same glyph in one frame.
	const glyphMeshesByKey = new Map(); // key -> mesh[]
	const allGlyphMeshes = [];
	const glyphUsage = new Map();        // key -> occurrences used this frame

	// Diagnostics: how many textured meshes were created (== one-time map binds).
	// Must STOP growing after the first stable frame -> nothing re-binds, and the
	// host re-snapshots nothing.
	let imageMapAssignCount = 0;
	let glyphMapAssignCount = 0;

	// --- BITMAP FONT ATLAS ------------------------------------------------
	// Text is one textured quad per glyph sampled from a font atlas: all printable
	// ASCII glyphs are rasterised ONCE into a single OffscreenCanvas wrapped in a
	// STATIC CanvasTexture (needsUpdate set ONCE at creation, so the host snapshots
	// it a single time and never re-snapshots it per frame -- version never
	// changes again). White glyphs are tinted to fillStyle via material.color.
	const FONT_ATLAS_BASE_PX = 64;
	const FONT_ATLAS_PAD = 2;
	const FONT_ATLAS_WIDTH = 1024;
	let fontAtlas = null; // { texture, texW, texH, glyphs: Map, basePx, missing }

	function newQuadGeometry() {
		// Unit quad centred at origin (we scale via mesh.scale). We build this as an
		// explicit BufferGeometry rather than THREE.PlaneGeometry ON PURPOSE: the
		// Webspace host serializes the worker scene with Object3D.toJSON and rebuilds
		// it with ObjectLoader on the main thread. PlaneGeometry round-trips
		// PARAMETRICALLY (type + width/height params), so ObjectLoader regenerates it
		// with DEFAULT 0..1 UVs and DISCARDS any runtime `attributes.uv` edits -- which
		// is exactly how this shim selects sprite frames / glyph regions. A raw
		// BufferGeometry serializes its actual position/uv arrays, so the sub-region
		// UVs survive to the host. Vertex order matches PlaneGeometry(1,1,1,1)
		// (0=TL,1=TR,2=BL,3=BR) so writeRegionUV()/setXY indices stay correct.
		const geom = new THREE.BufferGeometry();
		const position = new Float32Array([
			-0.5, 0.5, 0,   0.5, 0.5, 0,   -0.5, -0.5, 0,   0.5, -0.5, 0,
		]);
		const uv = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
		const normal = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
		geom.setAttribute('position', new THREE.BufferAttribute(position, 3));
		geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
		geom.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
		geom.setIndex([0, 2, 1, 2, 3, 1]);
		return geom;
	}

	function acquireRect() {
		let mesh = rectPool[rectIndex];
		if (!mesh) {
			const geom = newQuadGeometry();
			const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
			mesh = new THREE.Mesh(geom, mat);
			mesh.frustumCulled = false;
			rectPool[rectIndex] = mesh;
			container.add(mesh);
		}
		rectIndex += 1;
		mesh.visible = true;
		return mesh;
	}

	// Image mesh STABLY bound to `texture` for the `occ`-th use of content `key`
	// this frame. Created WITH material.map = texture so the host's creation
	// snapshot publishes it; map is never reassigned afterwards.
	function acquireImage(texture, key) {
		const occ = imageUsage.get(key) || 0;
		imageUsage.set(key, occ + 1);
		let bucket = imageMeshesByTex.get(key);
		if (!bucket) { bucket = []; imageMeshesByTex.set(key, bucket); }
		let mesh = bucket[occ];
		if (!mesh) {
			const geom = newQuadGeometry();
			const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
			mesh = new THREE.Mesh(geom, mat);
			mesh.frustumCulled = false;
			bucket[occ] = mesh;
			allImageMeshes.push(mesh);
			container.add(mesh);          // published here, WITH map already bound
			imageMapAssignCount += 1;     // one-time bind at creation
		}
		mesh.visible = true;
		return mesh;
	}

	// Glyph mesh for the `occ`-th simultaneous use of glyph `key` this frame, bound
	// at creation to the font-atlas `texture`. Keyed by (char,size) so a mesh is
	// STABLE content: its UV + scale are written once and never mutated again, only
	// its position moves (see glyphMeshesByKey rationale above).
	function acquireGlyph(texture, key, color, opacity) {
		const occ = glyphUsage.get(key) || 0;
		glyphUsage.set(key, occ + 1);
		let bucket = glyphMeshesByKey.get(key);
		if (!bucket) { bucket = []; glyphMeshesByKey.set(key, bucket); }
		let mesh = bucket[occ];
		if (!mesh) {
			const geom = newQuadGeometry();
			// Bake colour + opacity into the material AT CONSTRUCTION (before add), so
			// the host's creation record carries the final tint. If we instead set
			// them after container.add, that colour change rides a MATERIAL-UPDATE for
			// a material the host has not registered yet -> rejected MATERIAL_NOT_OWNED
			// -> the glyph stays the default white and dark text vanishes. (host per-
			// frame material updates are unreliable; creation-time material values are
			// the faithful channel.)
			const mat = new THREE.MeshBasicMaterial({
				map: texture, color: color.getHex(), opacity, transparent: true,
				depthWrite: false, side: THREE.DoubleSide,
			});
			mat.__colorHex = color.getHex();
			mat.__op = opacity;
			mesh = new THREE.Mesh(geom, mat);
			mesh.frustumCulled = false;
			bucket[occ] = mesh;
			allGlyphMeshes.push(mesh);
			container.add(mesh);          // published here, WITH map + colour bound
			glyphMapAssignCount += 1;     // one-time bind at creation
		}
		mesh.visible = true;
		return mesh;
	}

	// Set material.opacity ONLY when it changed (avoid needless uniform churn).
	function setOpacity(material, op) {
		if (material.__op !== op) { material.opacity = op; material.__op = op; }
	}
	// Set material.color ONLY when it changed.
	function setColor(material, color) {
		const hex = color.getHex();
		if (material.__colorHex !== hex) { material.color.copy(color); material.__colorHex = hex; }
	}

	// Build the glyph atlas once, using the CURRENT font stack (parsed off the
	// first ctx.font seen). Covers printable ASCII 0x20..0x7E; unknown chars fall
	// back to '?'. Records per glyph: atlas rect, pen offset, baseline offset and
	// advance (all at FONT_ATLAS_BASE_PX; scaled to the live px at draw time).
	function ensureFontAtlas(fontString) {
		if (fontAtlas) return fontAtlas;
		const stack = String(fontString || '').replace(/^\s*\d+(?:\.\d+)?px\s*/, '') || 'sans-serif';
		const baseFont = `${FONT_ATLAS_BASE_PX}px ${stack}`;
		scratchCtx.font = baseFont;
		scratchCtx.textBaseline = 'alphabetic';
		scratchCtx.textAlign = 'left';

		const fm = scratchCtx.measureText('Mg');
		const ascent = Math.ceil(fm.fontBoundingBoxAscent ?? fm.actualBoundingBoxAscent ?? FONT_ATLAS_BASE_PX * 0.85);
		const descent = Math.ceil(fm.fontBoundingBoxDescent ?? fm.actualBoundingBoxDescent ?? FONT_ATLAS_BASE_PX * 0.25);
		const baseY = ascent + FONT_ATLAS_PAD;                 // baseline row within a cell
		const cellH = ascent + descent + FONT_ATLAS_PAD * 2;   // uniform cell height

		// First pass: measure every glyph and lay it out on fixed-height shelves.
		const records = [];
		let penXShelf = 0;
		let shelfY = 0;
		for (let code = 0x20; code <= 0x7E; code += 1) {
			const ch = String.fromCharCode(code);
			const gm = scratchCtx.measureText(ch);
			const adv = gm.width;
			const ibl = Number.isFinite(gm.actualBoundingBoxLeft) ? gm.actualBoundingBoxLeft : 0;
			const ibr = Number.isFinite(gm.actualBoundingBoxRight) ? gm.actualBoundingBoxRight : adv;
			const penInCell = Math.ceil(Math.max(ibl, 0)) + FONT_ATLAS_PAD;
			const cellW = penInCell + Math.ceil(Math.max(ibr, 0)) + FONT_ATLAS_PAD;
			if (penXShelf + cellW > FONT_ATLAS_WIDTH) { penXShelf = 0; shelfY += cellH; }
			records.push({ ch, ax: penXShelf, ay: shelfY, cw: cellW, ch2: cellH, penX: penInCell, baseY, adv, hasInk: /\S/.test(ch) });
			penXShelf += cellW;
		}
		const atlasH = shelfY + cellH;

		// Second pass: rasterise white-on-transparent into one OffscreenCanvas.
		const atlasCanvas = makeScratchCanvas(FONT_ATLAS_WIDTH, atlasH);
		const ac = atlasCanvas.getContext('2d');
		ac.clearRect(0, 0, FONT_ATLAS_WIDTH, atlasH);
		ac.font = baseFont;
		ac.textBaseline = 'alphabetic';
		ac.textAlign = 'left';
		ac.fillStyle = '#ffffff';
		const glyphs = new Map();
		for (const r of records) {
			if (r.hasInk) ac.fillText(r.ch, r.ax + r.penX, r.ay + r.baseY);
			glyphs.set(r.ch, r);
		}

		// STATIC CanvasTexture: the Webspace host only ships pixels for
		// OffscreenCanvas-backed textures (a plain Texture gets a 1x1 host
		// placeholder -> blank text). Keep the atlas canvas and wrap it in a
		// CanvasTexture with needsUpdate set ONCE, so the host snapshots it a single
		// time at creation and never re-snapshots it per frame (version stays put).
		const texture = new THREE.CanvasTexture(atlasCanvas);
		texture.flipY = false;
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.minFilter = THREE.LinearFilter;
		texture.magFilter = THREE.LinearFilter;
		texture.generateMipmaps = false;
		texture.needsUpdate = true; // uploaded ONCE; never touched again

		fontAtlas = { texture, texW: FONT_ATLAS_WIDTH, texH: atlasH, glyphs, basePx: FONT_ATLAS_BASE_PX, missing: glyphs.get('?') };
		return fontAtlas;
	}

	function glyphRecord(atlas, ch) {
		return atlas.glyphs.get(ch) || atlas.missing;
	}

	// --- coordinate helpers ----------------------------------------------
	const localX = (px) => (px / canvasWidth - 0.5) * worldWidth;
	const localY = (py) => (0.5 - py / canvasHeight) * worldHeight;
	const localW = (pw) => (pw / canvasWidth) * worldWidth;
	const localH = (ph) => (ph / canvasHeight) * worldHeight;

	// Current 2D affine [a,b,c,d,e,f]: x' = a*x + c*y + e, y' = b*x + d*y + f.
	let tf = [1, 0, 0, 1, 0, 0];
	const tfPoint = (x, y) => [tf[0] * x + tf[2] * y + tf[4], tf[1] * x + tf[3] * y + tf[5]];
	const tfHasRotation = () => tf[1] !== 0 || tf[2] !== 0;

	function placeQuad(mesh, cx, cy, w, h, zOrder) {
		mesh.position.set(localX(cx), localY(cy), zOrder * Z_STEP);
		mesh.scale.set(localW(w), localH(h), 1);
		mesh.renderOrder = zOrder;
		// Rotation: canvas rotate() is clockwise in a y-DOWN space; our local
		// space is y-UP, so the visual rotation negates. Lobby uses none.
		if (tfHasRotation()) {
			mesh.rotation.z = -Math.atan2(tf[1], tf[0]);
		} else {
			mesh.rotation.z = 0;
		}
	}

	function writeRegionUV(geom, x, y, w, h, texW, texH) {
		const uL = x / texW;
		const uR = (x + w) / texW;
		const vT = y / texH;
		const vB = (y + h) / texH;
		const uv = geom.attributes.uv;
		// PlaneGeometry vertex order: 0=TL,1=TR,2=BL,3=BR.
		uv.setXY(0, uL, vT);
		uv.setXY(1, uR, vT);
		uv.setXY(2, uL, vB);
		uv.setXY(3, uR, vB);
		uv.needsUpdate = true;
	}

	// Clip a dest rect to the canvas AND proportionally clip the source region.
	// Returns null when fully outside. Only used for image / fillRect so the
	// scrolling background does not bleed outside the pane.
	function clipRect(dx, dy, dw, dh, sx, sy, sw, sh) {
		if (dw <= 0 || dh <= 0) return null;
		const nx0 = Math.max(dx, 0);
		const nx1 = Math.min(dx + dw, canvasWidth);
		const ny0 = Math.max(dy, 0);
		const ny1 = Math.min(dy + dh, canvasHeight);
		if (nx1 <= nx0 || ny1 <= ny0) return null;
		const fx0 = (nx0 - dx) / dw;
		const fx1 = (nx1 - dx) / dw;
		const fy0 = (ny0 - dy) / dh;
		const fy1 = (ny1 - dy) / dh;
		return {
			dx: nx0, dy: ny0, dw: nx1 - nx0, dh: ny1 - ny0,
			sx: sx + fx0 * sw, sy: sy + fy0 * sh,
			sw: (fx1 - fx0) * sw, sh: (fy1 - fy0) * sh,
		};
	}

	// --- the CanvasRenderingContext2D surface ----------------------------
	const ctx = {
		// state (plain writable props the renderer assigns to)
		fillStyle: '#000000',
		strokeStyle: '#000000',
		lineWidth: 1,
		font: '10px sans-serif',
		globalAlpha: 1,
		globalCompositeOperation: 'source-over',
		lineCap: 'butt',
		lineJoin: 'miter',
		textAlign: 'left',
		textBaseline: 'alphabetic',

		// --- frame lifecycle (non-standard helpers the host calls) --------
		beginFrame() {
			rectIndex = 0;
			drawCounter = 0;
			tf = [1, 0, 0, 1, 0, 0];
			// Image + glyph meshes are bucketed by content (texture / char+size);
			// hide all and reset the per-key occurrence counters. Each is re-shown
			// (position only) as it is drawn this frame.
			for (let i = 0; i < allImageMeshes.length; i += 1) allImageMeshes[i].visible = false;
			imageUsage.clear();
			for (let i = 0; i < allGlyphMeshes.length; i += 1) allGlyphMeshes[i].visible = false;
			glyphUsage.clear();
		},
		endFrame() {
			for (let i = rectIndex; i < rectPool.length; i += 1) rectPool[i].visible = false;
			// Image + glyph meshes left unused this frame are already hidden (beginFrame).
		},

		// --- transform ----------------------------------------------------
		translate(dx, dy) {
			tf = [tf[0], tf[1], tf[2], tf[3], tf[0] * dx + tf[2] * dy + tf[4], tf[1] * dx + tf[3] * dy + tf[5]];
		},
		rotate(rad) {
			const cos = Math.cos(rad);
			const sin = Math.sin(rad);
			const a = tf[0] * cos + tf[2] * sin;
			const b = tf[1] * cos + tf[3] * sin;
			const c = tf[0] * -sin + tf[2] * cos;
			const d = tf[1] * -sin + tf[3] * cos;
			tf = [a, b, c, d, tf[4], tf[5]];
		},
		// save/restore/scale/setTransform: not used by the renderer; provide
		// inert stubs so nothing throws if a future draw touches them.
		save() {},
		restore() {},
		scale() {},
		setTransform() {},

		// --- clearRect: full-canvas clear == frame start ------------------
		clearRect(x, y, w, h) {
			if (x <= 0 && y <= 0 && w >= canvasWidth && h >= canvasHeight) {
				this.beginFrame();
			}
			// A partial clearRect has no scene-graph analogue in this prototype
			// (the level scratch buffer path is escape-hatched); no-op.
		},

		// --- fillRect -----------------------------------------------------
		fillRect(x, y, w, h) {
			let dx = x; let dy = y; let dw = w; let dh = h;
			if (!tfHasRotation()) {
				const p = tfPoint(x, y);
				dx = p[0]; dy = p[1];
				const clip = clipRect(dx, dy, dw, dh, 0, 0, 1, 1);
				if (!clip) return;
				dx = clip.dx; dy = clip.dy; dw = clip.dw; dh = clip.dh;
			} else {
				const p = tfPoint(x + w / 2, y + h / 2);
				dx = p[0] - w / 2; dy = p[1] - h / 2;
			}
			const mesh = acquireRect();
			const { color, alpha } = parseColor(this.fillStyle);
			// color/opacity are uniforms (no recompile); the rect pool never has a
			// map, so NO material.map / material.needsUpdate write is needed. Only
			// write colour/opacity when they change to avoid needless churn.
			setColor(mesh.material, color);
			setOpacity(mesh.material, this.globalAlpha * alpha);
			placeQuad(mesh, dx + dw / 2, dy + dh / 2, dw, dh, drawCounter++);
		},

		// --- strokeRect: 4 thin colour quads ------------------------------
		strokeRect(x, y, w, h) {
			const lw = Math.max(this.lineWidth, 0.5);
			const half = lw / 2;
			const { color, alpha } = parseColor(this.strokeStyle);
			const op = this.globalAlpha * alpha;
			// centre of each edge (canvas px), then transform.
			const edges = [
				[x + w / 2, y, w + lw, lw],          // top
				[x + w / 2, y + h, w + lw, lw],      // bottom
				[x, y + h / 2, lw, h],               // left
				[x + w, y + h / 2, lw, h],           // right
			];
			for (const [cx, cy, ew, eh] of edges) {
				const p = tfPoint(cx, cy);
				const mesh = acquireRect();
				setColor(mesh.material, color);
				setOpacity(mesh.material, op);
				placeQuad(mesh, p[0], p[1], ew, eh, drawCounter++);
			}
			void half;
		},

		// --- drawImage ----------------------------------------------------
		// drawImage(handle, dx, dy, dw, dh)
		// drawImage(handle, sx, sy, sw, sh, dx, dy, dw, dh)
		drawImage(handle, a1, a2, a3, a4, a5, a6, a7, a8) {
			if (!isDrawableHandle(handle)) return; // 1x1 transparent / missing
			const texW = handle.texW || (handle.texture && handle.texture.image && handle.texture.image.width) || 1;
			const texH = handle.texH || (handle.texture && handle.texture.image && handle.texture.image.height) || 1;

			let dx; let dy; let dw; let dh;
			// source region in TEXTURE pixels
			let sTexX; let sTexY; let sTexW; let sTexH;

			if (a5 === undefined) {
				// 5-arg: whole sprite (frames[0] for atlas) / whole texture.
				dx = a1; dy = a2; dw = a3; dh = a4;
				if (handle.frames && handle.frames.length) {
					const f = handle.frames[0];
					sTexX = f.x; sTexY = f.y; sTexW = f.w; sTexH = f.h;
				} else {
					sTexX = 0; sTexY = 0; sTexW = texW; sTexH = texH;
				}
			} else {
				// 9-arg.
				const sx = a1; const sy = a2; const sw = a3; const sh = a4;
				dx = a5; dy = a6; dw = a7; dh = a8;
				if (handle.frames && handle.frames.length) {
					// Atlas sprite: the source coords are in per-sprite STRIP space
					// (frameWidth * frameCount wide). Resolve the frame, then map the
					// within-frame sub-rect into the atlas region.
					const fw = handle.frameWidth || (handle.frames[0] && handle.frames[0].w) || sw;
					let idx = Math.round(sx / fw);
					if (idx < 0) idx = 0;
					if (idx >= handle.frames.length) idx = handle.frames.length - 1;
					const f = handle.frames[idx];
					const inFrameX = Math.max(0, sx - idx * fw);
					sTexX = f.x + inFrameX;
					sTexY = f.y + Math.max(0, sy);
					sTexW = Math.min(sw, f.w - inFrameX);
					sTexH = Math.min(sh, f.h - Math.max(0, sy));
					if (sTexW <= 0) sTexW = f.w;
					if (sTexH <= 0) sTexH = f.h;
				} else {
					// Single image: source coords ARE texture coords.
					sTexX = sx; sTexY = sy; sTexW = sw; sTexH = sh;
				}
			}

			// transform + clip (translate-only clip path; rotation path skips clip).
			let region = null;
			if (!tfHasRotation()) {
				const p = tfPoint(dx, dy);
				region = clipRect(p[0], p[1], dw, dh, sTexX, sTexY, sTexW, sTexH);
				if (!region) return;
			} else {
				const p = tfPoint(dx + dw / 2, dy + dh / 2);
				region = { dx: p[0] - dw / 2, dy: p[1] - dh / 2, dw, dh, sx: sTexX, sy: sTexY, sw: sTexW, sh: sTexH };
			}

			// Content key: for atlas sprites (framed) include the source region and
			// dest size so each mesh is stable content (UV+scale written once); for
			// plain full-image backgrounds keep it texture-only so a scrolling
			// background does not spawn unbounded meshes.
			const uid = handle.texture.uuid;
			const key = (handle.frames && handle.frames.length)
				? `${uid}|${Math.round(region.sx)},${Math.round(region.sy)},${Math.round(region.sw)},${Math.round(region.sh)}|${Math.round(region.dw)}x${Math.round(region.dh)}`
				: uid;
			// Mesh is bucketed by (and created bound to) this texture, so the host
			// publishes it at creation and material.map is never reassigned.
			const mesh = acquireImage(handle.texture, key);
			setOpacity(mesh.material, this.globalAlpha);
			// Rewrite the sub-region UVs only when they change (cheap 8-float guard).
			const sig = `${region.sx},${region.sy},${region.sw},${region.sh},${texW},${texH}`;
			if (mesh.__uvSig !== sig) {
				writeRegionUV(mesh.geometry, region.sx, region.sy, region.sw, region.sh, texW, texH);
				mesh.__uvSig = sig;
			}
			placeQuad(mesh, region.dx + region.dw / 2, region.dy + region.dh / 2, region.dw, region.dh, drawCounter++);
		},

		// --- text: one textured quad PER GLYPH from the bitmap font atlas -----
		// (maxWidth arg ignored, matching game.html's own fillText usage.)
		fillText(text, x, y) {
			const str = String(text);
			if (str.length === 0) return;
			const atlas = ensureFontAtlas(this.font);
			const scale = parseFontPx(this.font) / atlas.basePx;
			const { color, alpha } = parseColor(this.fillStyle);
			const op = this.globalAlpha * alpha;
			const rot = tfHasRotation();
			let penX = x;
			for (let i = 0; i < str.length; i += 1) {
				const rec = glyphRecord(atlas, str[i]);
				if (!rec) continue;
				if (rec.hasInk) {
					// Cell top-left in canvas pixels so the cell pen lands at (penX,y)
					// on the alphabetic baseline (exactly like canvas fillText).
					const cellLeft = penX - rec.penX * scale;
					const cellTop = y - rec.baseY * scale;
					const dw = rec.cw * scale;
					const dh = rec.ch2 * scale;
					let region;
					if (!rot) {
						const p = tfPoint(cellLeft, cellTop);
						region = clipRect(p[0], p[1], dw, dh, rec.ax, rec.ay, rec.cw, rec.ch2);
					} else {
						const p = tfPoint(cellLeft + dw / 2, cellTop + dh / 2);
						region = { dx: p[0] - dw / 2, dy: p[1] - dh / 2, dw, dh, sx: rec.ax, sy: rec.ay, sw: rec.cw, sh: rec.ch2 };
					}
					if (region) {
						// Keyed by (char,font,colour,opacity) so this mesh only ever
						// draws this glyph at this size AND tint: UV, scale AND material
						// colour/opacity are written once at creation and never mutated,
						// only position varies. Colour MUST be in the key: the host lags
						// a material-colour change on a reused mesh exactly like it lags a
						// scale change, so a glyph reused across a white->dark tint would
						// stay white (invisible on light UI) otherwise.
						// colour + opacity are baked into the material at creation inside
						// acquireGlyph (they are part of the key), so NO post-add setColor.
						const mesh = acquireGlyph(atlas.texture, `${str[i]}|${this.font}|${color.getHexString()}|${op.toFixed(3)}`, color, op);
						const uvSig = `${region.sx},${region.sy},${region.sw},${region.sh}`;
						if (mesh.__uvSig !== uvSig) {
							writeRegionUV(mesh.geometry, region.sx, region.sy, region.sw, region.sh, atlas.texW, atlas.texH);
							mesh.__uvSig = uvSig;
						}
						placeQuad(mesh, region.dx + region.dw / 2, region.dy + region.dh / 2, region.dw, region.dh, drawCounter++);
					}
				}
				penX += rec.adv * scale;
			}
		},

		// Sum of scaled glyph advances -- MUST match the fillText layout so
		// drawTextCentered() centres correctly. The real scratch-ctx measureText is
		// used ONLY when building the atlas metrics, never per frame.
		measureText(text) {
			const atlas = ensureFontAtlas(this.font);
			const scale = parseFontPx(this.font) / atlas.basePx;
			const str = String(text);
			let width = 0;
			for (let i = 0; i < str.length; i += 1) {
				const rec = glyphRecord(atlas, str[i]);
				if (rec) width += rec.adv * scale;
			}
			return { width };
		},

		// --- ESCAPE HATCH / no-op ops (game/score only, degraded) ---------
		beginPath() {},
		closePath() {},
		moveTo() {},
		lineTo() {},
		arc() {},
		rect() {},
		fill() {},
		stroke() {},
		clip() {},
		createPattern() { return null; },
		createLinearGradient() { return { addColorStop() {} }; },
		createRadialGradient() { return { addColorStop() {} }; },
		getImageData() { return { data: new Uint8ClampedArray(4), width: 1, height: 1 }; },
		putImageData() {},
		drawFocusIfNeeded() {},
		setLineDash() {},
		getLineDash() { return []; },
	};

	// Diagnostics helper for the harness / profiler.
	ctx.__sceneGraphStats = () => {
		let imageVisible = 0;
		let imageNullMap = 0;
		for (let i = 0; i < allImageMeshes.length; i += 1) {
			if (allImageMeshes[i].visible) imageVisible += 1;
			if (!allImageMeshes[i].material.map) imageNullMap += 1;
		}
		let glyphNullMap = 0;
		let glyphVisible = 0;
		for (let i = 0; i < allGlyphMeshes.length; i += 1) {
			if (allGlyphMeshes[i].visible) glyphVisible += 1;
			if (!allGlyphMeshes[i].material.map) glyphNullMap += 1;
		}
		return {
			rectQuads: rectIndex,
			imageQuads: imageVisible,
			glyphQuads: glyphVisible,
			totalQuads: rectIndex + imageVisible + glyphVisible,
			rectPool: rectPool.length,
			imagePool: allImageMeshes.length,
			imageBuckets: imageMeshesByTex.size,
			glyphPool: allGlyphMeshes.length,
			glyphBuckets: glyphMeshesByKey.size,
			imageMapAssignCount,
			glyphMapAssignCount,
			// Proof of bind-at-creation: no textured mesh has a null map.
			imageNullMapMeshes: imageNullMap,
			glyphNullMapMeshes: glyphNullMap,
			fontAtlasBuilt: !!fontAtlas,
			fontAtlasWidth: fontAtlas ? fontAtlas.texW : 0,
			fontAtlasHeight: fontAtlas ? fontAtlas.texH : 0,
			fontAtlasGlyphCount: fontAtlas ? fontAtlas.glyphs.size : 0,
			fontAtlasIsCanvasTexture: fontAtlas ? !!fontAtlas.texture.isCanvasTexture : false,
		};
	};

	// Pre-warm a texture: add a hidden, degenerate mesh bound to it so the host
	// publishes the CanvasTexture EARLY (at container-populate time) rather than
	// the first frame the texture is actually drawn. (The font atlas publishes
	// fine because it is used on the loading screen; image textures are first used
	// only in the lobby, and appear to miss host publication otherwise.)
	ctx.prewarm = (texture) => {
		if (!texture) return;
		const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
		const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.001, 0.001), mat);
		mesh.name = 'tb-prewarm';
		mesh.visible = false;
		container.add(mesh);
	};

	ctx.dispose = () => {
		for (const mesh of rectPool) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		for (const mesh of allImageMeshes) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		for (const mesh of allGlyphMeshes) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		if (fontAtlas) fontAtlas.texture.dispose();
		rectPool.length = 0;
		allImageMeshes.length = 0;
		imageMeshesByTex.clear();
		imageUsage.clear();
		allGlyphMeshes.length = 0;
		glyphMeshesByKey.clear();
		glyphUsage.clear();
		fontAtlas = null;
	};

	return ctx;
}
