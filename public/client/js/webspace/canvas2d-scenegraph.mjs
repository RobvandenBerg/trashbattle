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
 * Text quads instead use per-string `THREE.CanvasTexture` (default flipY=true)
 * with the geometry's default full-range UVs, so the rasterised glyph canvas
 * shows upright.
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
	const rectPool = [];   // MeshBasicMaterial, no map (fillRect / strokeRect)
	const imagePool = [];  // MeshBasicMaterial with an atlas/raster map (drawImage)
	let rectIndex = 0;
	let imageIndex = 0;
	let drawCounter = 0;

	// Text texture cache: key -> { texture, width, ascent, descent, ... }.
	const textCache = new Map();

	// --- text meshes: STABLE binding to their cached CanvasTexture ---------
	// The Webspace host re-publishes (transferToImageBitmap) a CanvasTexture
	// EVERY time a material.map is (re)assigned to it. So text must NOT share the
	// generic image pool (which reassigns map + needsUpdate per draw). Instead
	// each text mesh is bound ONCE to a specific cached text texture and never
	// touches material.map / material.needsUpdate again: only its transform and
	// visibility change per frame. In a stable scene (the lobby) the same strings
	// recur, bindings stay put, and NOTHING re-transfers after the first frame.
	//   textMeshesByKey: key -> mesh[]  (one mesh per simultaneous occurrence)
	//   allTextMeshes:   flat list for cheap hide-all at frame start
	//   textUsage:       key -> occurrences used so far THIS frame
	const textMeshesByKey = new Map();
	const allTextMeshes = [];
	const textUsage = new Map();

	// Diagnostics: how many times a text mesh has been bound to a texture (only
	// at mesh creation) and how many times an image mesh reassigned its map.
	// Both must STOP growing after the first stable frame -> nothing re-publishes.
	let textBindCount = 0;
	let imageMapAssignCount = 0;

	function newQuadGeometry() {
		// Unit plane centred at origin; we scale via mesh.scale.
		return new THREE.PlaneGeometry(1, 1, 1, 1);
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

	function acquireImage() {
		let mesh = imagePool[imageIndex];
		if (!mesh) {
			const geom = newQuadGeometry();
			const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
			mesh = new THREE.Mesh(geom, mat);
			mesh.frustumCulled = false;
			imagePool[imageIndex] = mesh;
			container.add(mesh);
		}
		imageIndex += 1;
		mesh.visible = true;
		return mesh;
	}

	// Return a text mesh STABLY bound to `entry.texture` for the `occurrence`-th
	// use of `key` this frame. Meshes are created lazily and, once created, keep
	// their material.map forever (the texture is published exactly once). No
	// material.map / material.needsUpdate write ever happens here after creation.
	function acquireText(key, entry, occurrence) {
		let bucket = textMeshesByKey.get(key);
		if (!bucket) { bucket = []; textMeshesByKey.set(key, bucket); }
		let mesh = bucket[occurrence];
		if (!mesh) {
			const geom = newQuadGeometry(); // default full UVs; never rewritten
			const mat = new THREE.MeshBasicMaterial({
				map: entry.texture,          // bound ONCE, at construction
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
			});
			mesh = new THREE.Mesh(geom, mat);
			mesh.frustumCulled = false;
			mesh.__textKey = key;
			bucket[occurrence] = mesh;
			allTextMeshes.push(mesh);
			container.add(mesh);
			textBindCount += 1; // one-time publish for this binding
		}
		mesh.visible = true;
		return mesh;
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

	// --- text rasterisation ----------------------------------------------
	function measureRaw(text, font) {
		scratchCtx.font = font;
		const m = scratchCtx.measureText(String(text));
		const px = parseFontPx(font);
		const ascent = (m.actualBoundingBoxAscent != null && Number.isFinite(m.actualBoundingBoxAscent))
			? m.actualBoundingBoxAscent : px * 0.8;
		const descent = (m.actualBoundingBoxDescent != null && Number.isFinite(m.actualBoundingBoxDescent))
			? m.actualBoundingBoxDescent : px * 0.2;
		return { width: m.width, ascent, descent };
	}

	function getTextTexture(text, font, fillStyle, precomputedKey) {
		const key = precomputedKey || `${text}|${font}|${fillStyle}`;
		let entry = textCache.get(key);
		if (entry) return entry;
		const { width, ascent, descent } = measureRaw(text, font);
		const pad = 2;
		const w = Math.max(1, Math.ceil(width) + pad * 2);
		const h = Math.max(1, Math.ceil(ascent + descent) + pad * 2);
		const canvas = makeScratchCanvas(w, h);
		const c = canvas.getContext('2d');
		c.clearRect(0, 0, w, h);
		c.font = font;
		c.textBaseline = 'alphabetic';
		c.textAlign = 'left';
		c.fillStyle = fillStyle;
		c.fillText(String(text), pad, pad + ascent);
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.minFilter = THREE.LinearFilter;
		texture.magFilter = THREE.LinearFilter;
		texture.generateMipmaps = false;
		texture.needsUpdate = true;
		entry = { texture, width, ascent, descent, padW: w, padH: h, pad };
		textCache.set(key, entry);
		return entry;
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
			imageIndex = 0;
			drawCounter = 0;
			tf = [1, 0, 0, 1, 0, 0];
			// Hide all text meshes; each is re-shown (transform only) as its string
			// is drawn. Reset the per-key occurrence counters.
			for (let i = 0; i < allTextMeshes.length; i += 1) allTextMeshes[i].visible = false;
			textUsage.clear();
		},
		endFrame() {
			for (let i = rectIndex; i < rectPool.length; i += 1) rectPool[i].visible = false;
			for (let i = imageIndex; i < imagePool.length; i += 1) imagePool[i].visible = false;
			// Text meshes left unused this frame are already hidden (beginFrame).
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
			// map, so NO material.map / material.needsUpdate write is needed.
			mesh.material.color.copy(color);
			mesh.material.opacity = this.globalAlpha * alpha;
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
				mesh.material.color.copy(color);
				mesh.material.opacity = op;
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

			const mesh = acquireImage();
			// Only (re)assign the map when it actually changes. In a stable scene
			// the same pool slot draws the same texture each frame, so this fires
			// once and never re-publishes. (Atlas/raster are plain Textures anyway,
			// but this also avoids needless shader recompiles.)
			if (mesh.material.map !== handle.texture) {
				mesh.material.map = handle.texture;
				mesh.material.needsUpdate = true;
				imageMapAssignCount += 1;
			}
			mesh.material.opacity = this.globalAlpha;
			// Rewrite the sub-region UVs only when they change (cheap 8-float guard).
			const sig = `${region.sx},${region.sy},${region.sw},${region.sh},${texW},${texH}`;
			if (mesh.__uvSig !== sig) {
				writeRegionUV(mesh.geometry, region.sx, region.sy, region.sw, region.sh, texW, texH);
				mesh.__uvSig = sig;
			}
			placeQuad(mesh, region.dx + region.dw / 2, region.dy + region.dh / 2, region.dw, region.dh, drawCounter++);
		},

		// --- text ---------------------------------------------------------
		fillText(text, x, y /*, maxWidth (ignored, matches game.html) */) {
			const str = String(text);
			if (str.length === 0) return;
			const key = `${str}|${this.font}|${this.fillStyle}`;
			const entry = getTextTexture(str, this.font, this.fillStyle, key);
			// The rasterised canvas is padded; its content box (glyph bounds) is
			// [pad .. pad+width] x [pad .. pad+ascent+descent]. Canvas fillText
			// anchors x=LEFT, y=BASELINE. So the padded canvas top-left in canvas
			// pixel space sits at (x - pad, y - ascent - pad).
			const topLeftX = x - entry.pad;
			const topLeftY = y - entry.ascent - entry.pad;
			const cx = topLeftX + entry.padW / 2;
			const cy = topLeftY + entry.padH / 2;
			const p = tfPoint(cx, cy);
			// Stable, per-string mesh bound once to this text texture. Only the
			// transform / opacity / visibility change here -- never material.map or
			// material.needsUpdate -- so the CanvasTexture is published exactly once.
			const occurrence = textUsage.get(key) || 0;
			textUsage.set(key, occurrence + 1);
			const mesh = acquireText(key, entry, occurrence);
			mesh.material.opacity = this.globalAlpha;
			placeQuad(mesh, p[0], p[1], entry.padW, entry.padH, drawCounter++);
		},

		measureText(text) {
			scratchCtx.font = this.font;
			return scratchCtx.measureText(String(text));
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
		let textVisible = 0;
		for (let i = 0; i < allTextMeshes.length; i += 1) if (allTextMeshes[i].visible) textVisible += 1;
		return {
			rectQuads: rectIndex,
			imageQuads: imageIndex,
			textQuads: textVisible,
			totalQuads: rectIndex + imageIndex + textVisible,
			rectPool: rectPool.length,
			imagePool: imagePool.length,
			textMeshPool: allTextMeshes.length,
			textCacheSize: textCache.size,
			textBindCount,
			imageMapAssignCount,
			// version of each cached text CanvasTexture (increments only when
			// needsUpdate is (re)set -> must be stable after creation).
			textTextureVersions: Array.from(textCache.values(), (e) => e.texture.version),
		};
	};

	ctx.dispose = () => {
		for (const mesh of rectPool) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		for (const mesh of imagePool) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		for (const mesh of allTextMeshes) { mesh.geometry.dispose(); mesh.material.dispose(); container.remove(mesh); }
		for (const entry of textCache.values()) entry.texture.dispose();
		rectPool.length = 0;
		imagePool.length = 0;
		allTextMeshes.length = 0;
		textMeshesByKey.clear();
		textUsage.clear();
		textCache.clear();
	};

	return ctx;
}
