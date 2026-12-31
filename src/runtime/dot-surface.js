/**
 * @module @arraypress/effects-astro/dot-surface
 *
 * A halftone sea: a regular grid of round dots lying on a slowly rolling
 * sheet, seen in perspective from a little above. Columns lean and bunch
 * with the swells and rows close up into the distance. Each dot is sized
 * and lit by how the light catches the sheet where it lies, so a crest
 * turned towards the light is a run of large bright dots and a trough is
 * a field of pinpoints. The sheet fades out towards its far edge and the
 * sides; where there are no dots the canvas is transparent.
 *
 * The sheet is a few long Gerstner swells (each point rides a small orbit,
 * so crests gather the dots and troughs spread them), summed with
 * analytic slopes for exact lighting. The pointer raises a soft swell
 * where it rests; a click sends a ring out across the sheet.
 *
 * WebGL point sprites, one draw a frame: every dot is placed, lit and
 * sized on the GPU, crisp and anti-aliased at any pixel ratio, sized in
 * CSS px. Phones get a coarser grid. With prefers-reduced-motion, one
 * still frame.
 */

import { createStage } from './stage.js';
import { createPoints, WGSL_PROJECT } from './points.js';
import { WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn, pressAt } from './pointer.js';
import { watchColors } from './mount.js';
import { parseColor, toOklab } from './color.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';

/**
 * @typedef {object} DotSurfaceConfig
 * @property {string} [color='#ff8a1f'] The dots' colour.
 * @property {string[]} [colors] A gradient instead (up to five), blended in Oklab, from near to far or left to right (see `gradient`).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors` or `color`.
 * @property {'depth' | 'width'} [gradient='depth'] Which way `colors` runs: near to far, or left to right.
 * @property {number} [pitch=10] Space between dots, CSS px, at the middle of the sheet (nearer is wider, further closer).
 * @property {number} [dot=6] The largest dot, CSS px, at the middle of the sheet.
 * @property {number} [amplitude=1] How tall the swells are: 1 a gentle roll, 2 a heavy sea, 0 flat.
 * @property {number} [speed=1] How fast the sheet rolls; 0 holds it still.
 * @property {number} [tilt=42] The camera's angle above the sheet, degrees (10 grazing, 70 nearly overhead).
 * @property {[number, number, number]} [light=[-0.5, 0.6, -0.6]] Where the light comes from: x right, y up, z into the distance.
 * @property {boolean} [interactive=true] Whether the pointer raises a swell and a click sends a ring.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area kept dim behind copy: centre (0–1 from the top left), radius (a
 *   share of the height) and depth (0–1). The middle with `{}`.
 */

/** Most colours a gradient takes. */
export const MAX_COLORS = 5;
/** Most click rings alive at once. */
const MAX_RINGS = 8;
/** Seconds a ring lasts. */
const RING_LIFE = 3.2;
/** How fast a ring runs out, sheet units a second (the frame is 2 units tall). */
const RING_SPEED = 0.6;
/** Where the sheet's far edge sits on screen when flat: clip-space y, 1 the top. */
const FAR_EDGE = 0.3;
/** Where its near edge sits: below the bottom, so it never shows. */
const NEAR_EDGE = -1.2;
/** The furthest the sheet reaches, sheet units, however low the camera. */
const MAX_FAR = 2.2;
/** The default colour: a warm orange. */
const COLOR = '#ff8a1f';
/** How wide the swell under the pointer is, sheet units. */
const SWELL_WIDTH = 0.36;
/** How tall the swells are at `amplitude` 1, sheet units. */
const SWELL_HEIGHT = 0.16;

/**
 * The settings, filled with the defaults and in the units the sheet is drawn in.
 *
 * @param {DotSurfaceConfig} config The settings given.
 * @returns {{ colors: string[], across: boolean, pitch: number, dot: number, amplitude: number, speed: number, tilt: number, light: [number, number, number], interactive: boolean }}
 *   `across` when the gradient runs left to right, `pitch` wider on phones, `amplitude` in sheet units, `tilt` in radians.
 */
function surfaceSettings(config) {
	return {
		colors: !config.colors?.length && config.color ? [config.color] : pickColors(config, [COLOR]),
		across: config.gradient === 'width',
		pitch: (config.pitch ?? 10) * (isMobileGpu() ? 1.3 : 1),
		dot: config.dot ?? 6,
		amplitude: SWELL_HEIGHT * (config.amplitude ?? 1),
		speed: config.speed ?? 1,
		tilt: ((config.tilt ?? 42) * Math.PI) / 180,
		light: config.light ?? [-0.5, 0.6, -0.6],
		interactive: config.interactive !== false,
	};
}

/**
 * How far into the distance a point on the flat sheet lies, given where it
 * lands on screen: GLSL_PROJECT's perspective (w = 1 + 0.45 z) undone for
 * the plane y = 0, turned `tilt` towards the camera.
 *
 * @param {number} y Clip-space height on screen, -1 (bottom) to 1.
 * @param {number} tilt The camera's angle above the sheet, radians.
 * @returns {number} Depth on the sheet (larger is further), or Infinity
 *   when that height is at or above the horizon.
 */
export function sheetDepth(y, tilt) {
	const s = Math.sin(tilt);
	const below = s - 0.45 * Math.cos(tilt) * y;
	return below > 1e-6 ? y / below : Infinity;
}

/**
 * Where a point on the screen lies on the flat sheet: the inverse of
 * `projectPoint([x, 0, z], 0, -tilt, aspect)`.
 *
 * @param {number} x Across the element, 0 (left) to 1.
 * @param {number} y Up it, 0 (bottom) to 1, as `pointerIn` gives it.
 * @param {number} tilt The camera's angle above the sheet, radians.
 * @param {number} aspect The element's width over height.
 * @returns {{ x: number, z: number } | null} Sheet coordinates, or null above the horizon.
 */
export function sheetAt(x, y, tilt, aspect) {
	const z = sheetDepth(y * 2 - 1, tilt);
	if (!Number.isFinite(z)) return null;
	const w = 1 + 0.45 * Math.cos(tilt) * z;
	return { x: (x * 2 - 1) * aspect * w, z };
}

/**
 * The sheet's grid as particle data: every dot on a square grid `spacing`
 * apart from just below the frame to the far edge, kept only where the flat
 * sheet would land on screen (with a margin for the swells). Each dot is
 * its place on the sheet (x, z), how far back it is (0 nearest, 1 the far
 * edge) and how far across the screen it lands (0 left, 1 right).
 *
 * @param {number} aspect The element's width over height.
 * @param {number} spacing Grid spacing, sheet units (the frame is 2 tall).
 * @param {number} tilt The camera's angle above the sheet, radians.
 * @returns {Float32Array} Four floats a dot.
 */
export function sheetGrid(aspect, spacing, tilt) {
	const near = sheetDepth(NEAR_EDGE, tilt);
	const far = Math.min(MAX_FAR, sheetDepth(FAR_EDGE, tilt));
	const k = 0.45 * Math.cos(tilt);
	const out = [];
	const rows = Math.max(2, Math.round((far - near) / spacing) + 1);
	for (let r = 0; r < rows; r++) {
		const z = near + r * spacing;
		const w = 1 + k * z;
		// Columns centred on the middle, wide enough to cover the frame at this depth.
		const half = Math.ceil((aspect * w * 1.12) / spacing);
		for (let c = -half; c <= half; c++) {
			const x = c * spacing;
			out.push(x, z, r / (rows - 1), (x / (aspect * w)) * 0.5 + 0.5);
		}
	}
	return new Float32Array(out);
}

/**
 * A gradient as the shader takes it: each colour in Oklab, padded to
 * MAX_COLORS by repeating the last.
 *
 * @param {string[]} colors CSS hex colours, at least one; past MAX_COLORS are dropped.
 * @returns {Float32Array} Three channels a colour, MAX_COLORS colours.
 * @throws {TypeError} When a colour is not a hex colour.
 */
export function gradientUniform(colors) {
	const list = colors.slice(0, MAX_COLORS);
	return new Float32Array(Array.from({ length: MAX_COLORS }, (_, i) => toOklab(parseColor(list[Math.min(i, list.length - 1)]))).flat());
}

/**
 * @typedef {object} SheetMotion
 * @property {number} time The sheet's own clock, seconds: it runs at `speed`, so pausing and resuming do not jump.
 * @property {[number, number, number, number]} pointer The pointer's swell: where on the sheet it is, how strong (0–1) and how wide.
 * @property {(dt: number) => void} step Moves the clock on by `dt` seconds.
 * @property {(p: { x: number, y: number, inside: boolean }, aspect: number, dt: number) => void} follow Eases the swell towards the pointer over
 *   the element (`pointerIn`), and lets it fade when it leaves.
 * @property {(x: number, y: number, aspect: number) => void} press Sends a ring out from a place on the screen (0–1, y up), if the sheet is there.
 * @property {() => Float32Array} rings The live rings, `MAX_RINGS` of them: place, age and strength, zeros for none.
 */

/**
 * What moves the sheet: its clock, the pointer's swell and the click rings.
 *
 * @param {number} tilt The camera's angle above the sheet, radians.
 * @param {number} speed How fast the sheet rolls.
 * @returns {SheetMotion} It, before anything has touched it.
 */
function sheetMotion(tilt, speed) {
	/** Where the swell is heading. */
	let goal = { x: 0, z: 0 };
	/** @type {{ x: number, z: number, t0: number }[]} */
	const rings = [];
	const ringData = new Float32Array(MAX_RINGS * 4);
	/** @type {SheetMotion} */
	const motion = {
		// it starts where the swells have built a lit ridge (the still frame too)
		time: 7,
		pointer: [0, 0, 0, SWELL_WIDTH],
		step(dt) {
			motion.time += dt * speed;
		},
		follow(p, aspect, dt) {
			const { pointer } = motion;
			const at = p.inside ? sheetAt(p.x, p.y, tilt, aspect) : null;
			if (at) {
				if (pointer[2] < 0.01) [pointer[0], pointer[1]] = [at.x, at.z];
				goal = at;
			}
			const k = 1 - Math.exp(-dt * 3);
			pointer[0] += (goal.x - pointer[0]) * k;
			pointer[1] += (goal.z - pointer[1]) * k;
			pointer[2] += ((at ? 1 : 0) - pointer[2]) * (1 - Math.exp(-dt * 2));
		},
		press(x, y, aspect) {
			const spot = sheetAt(x, y, tilt, aspect);
			if (!spot) return;
			rings.push({ ...spot, t0: frameNow() / 1000 });
			while (rings.length > MAX_RINGS) rings.shift();
		},
		rings() {
			const now = frameNow() / 1000;
			while (rings.length && now - rings[0].t0 > RING_LIFE) rings.shift();
			ringData.fill(0);
			rings.forEach((r, i) => {
				const age = now - r.t0;
				const k = 1 - age / RING_LIFE;
				ringData.set([r.x, r.z, age, k * k], i * 4);
			});
			return ringData;
		},
	};
	return motion;
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ratio: 'f32',
	tilt: 'f32',
	amp: 'f32',
	dot: 'f32',
	light: 'vec3f',
	ink: `array<vec3f, ${MAX_COLORS}>`,
	inks: 'f32',
	across: 'f32',
	pointer: 'vec4f',
	rings: `array<vec4f, ${MAX_RINGS}>`,
	quiet: 'vec4f',
};

/**
 * Each dot: placed on the rolling sheet, lit, sized and coloured. `p` is
 * (x, z, depth 0–1, across 0–1) from `sheetGrid`.
 */
const DOT = `
${WGSL_PROJECT}
${WGSL_OKLAB}
${WGSL_QUIET}

// One Gerstner swell: direction, wavelength, height (a share of the whole)
// and how fast it runs. Adds its height and slope to h, and its orbit to d.
fn swell(at: vec2f, dir: vec2f, len: f32, amp: f32, rate: f32, phase: f32, h: ptr<function, vec3f>, d: ptr<function, vec2f>) {
	let k = 6.2831853 / len;
	let a = dot(at, dir) * k - u.time * rate + phase;
	let s = sin(a);
	let c = cos(a);
	*h += vec3f(amp * s, amp * k * c * dir);
	// The orbit: towards the crest as it passes, so crests gather dots.
	*d += dir * (amp * 0.8 * c);
}

// The gradient's colour at t, 0–1, in Oklab.
fn ink(t: f32) -> vec3f {
	let x = clamp(t, 0.0, 1.0) * (u.inks - 1.0);
	let i = min(floor(x), max(u.inks - 2.0, 0.0));
	return mix(u.ink[u32(i)], u.ink[u32(i) + 1u], x - i);
}

fn particle(p: vec4f) -> Particle {
	let at = p.xy;
	// The swells: h is (height, slope across, slope back), in units of u.amp.
	var h = vec3f(0.0);
	var d = vec2f(0.0);
	swell(at, vec2f(0.55, 0.84), 1.55, 0.40, 0.24, 0.0, &h, &d);
	swell(at, vec2f(0.96, -0.28), 2.3, 0.30, 0.17, 1.7, &h, &d);
	swell(at, vec2f(-0.5, 0.87), 1.05, 0.19, 0.29, 4.1, &h, &d);
	swell(at, vec2f(0.12, -0.99), 0.72, 0.11, 0.36, 2.3, &h, &d);
	h *= u.amp;
	d *= u.amp;
	var glow = 0.0;

	// The pointer's swell: a soft mound with a faint ring round it.
	let toP = at - u.pointer.xy;
	let dp = length(toP);
	let mound = exp(-dp * dp / (u.pointer.w * u.pointer.w)) * u.pointer.z;
	let ring = 1.0 + 0.25 * cos(dp * 14.0 - u.time * 2.2);
	h += vec3f(mound * 0.08 * ring, toP * (-2.0 / (u.pointer.w * u.pointer.w)) * mound * 0.08);
	let lift = mound * 0.22;

	// The click rings: a crest running outward, widening and fading.
	for (var n = 0; n < ${MAX_RINGS}; n++) {
		let r = u.rings[n];
		if (r.w <= 0.0) { continue; }
		let off = at - r.xy;
		let dist = length(off) + 1e-4;
		let radius = r.z * ${RING_SPEED.toFixed(2)};
		let width = 0.09 + r.z * 0.05;
		let o = (dist - radius) / width;
		if (abs(o) > 3.0) { continue; }
		let g = exp(-o * o) * r.w;
		h += vec3f(g * 0.035, (off / dist) * (-2.0 * o / width) * g * 0.035);
		// Dots are pushed out ahead of the crest and drawn back behind it: the grid visibly bends as it passes.
		d += (off / dist) * (-o * g * 0.03);
		glow += g;
	}

	// Lighting: how far the slope turns the sheet towards the light, from flat.
	let n = normalize(vec3f(-h.y, 1.0, -h.z));
	let L = normalize(u.light);
	let lit = 0.48 + (dot(n, L) - L.y) * 2.1 + h.x * 2.0 + lift;
	let b = min(1.0, smoothstep(0.0, 1.0, lit) + glow * 0.5);

	// Place it: on the sheet, turned towards the camera, in perspective.
	let v = rotateX(vec3f(at.x + d.x, h.x, at.y + d.y), -u.tilt);
	let aspect = u.res.x / u.res.y;
	let pos = project(v, aspect);
	let ndc = pos.xy / pos.w;

	// Fading out: into the distance, towards the sides, and in the quiet area.
	let quiet = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(ndc.x * aspect, ndc.y) * 0.5, u.quiet));
	let fade = (1.0 - smoothstep(0.4, 1.0, p.z)) * (1.0 - smoothstep(0.62, 1.04, abs(ndc.x))) * quiet;

	// Size: from a pinpoint in the troughs to the full dot on a lit crest,
	// nearer dots larger. Below a pixel and a half the dot stays that
	// size and fades instead, so pinpoints stay round rather than flicker.
	let size = u.dot * mix(0.2, 1.0, b * (0.4 + 0.6 * b)) * (1.0 + 0.3 * min(glow, 1.0)) * mix(0.55, 1.0, fade) / pos.w * u.ratio;
	let shown = max(size, 1.5 * u.ratio);
	let alpha = mix(0.3, 1.0, b) * fade * (size / shown) * (size / shown);

	// Colour: the gradient, lightened a touch on the brightest crests.
	var lab = ink(mix(p.z, p.w, u.across));
	lab.x += 0.07 * b * b + 0.1 * min(glow, 1.0);
	// its square is a pixel wider than the dot: room for a smooth edge
	return Particle(pos, shown + 1.0, fromOklab(lab), alpha);
}
`;

/** A crisp round dot, a pixel narrower than its square and anti-aliased over one pixel. */
const SPRITE = `
@fragment fn fs(sprite: Sprite) -> @location(0) vec4f {
	let r = length(sprite.at - 0.5) * sprite.size;
	let a = clamp((sprite.size - 1.0) * 0.5 - r + 0.5, 0.0, 1.0) * sprite.alpha;
	return vec4f(sprite.colour * a, a);
}
`;

/**
 * Starts the dot surface on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {DotSurfaceConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function dotSurface(el, config) {
	const o = surfaceSettings(config);
	const motion = sheetMotion(o.tilt, o.speed);
	let colors = o.colors;
	/** What draws the dots, made for each device. */
	/** @type {import('./points.js').Points} */
	let points;

	const { stage, stop } = createStage(el, {
		async setup({ gpu, keep }) {
			// where dots crowd on a crest they merge rather than add up to a hot spot
			points = keep(await createPoints(gpu, { code: DOT, uniforms: UNIFORMS, sprite: SPRITE, blend: 'max' }));
			points.set({ tilt: o.tilt, amp: o.amplitude, dot: o.dot, light: o.light, across: o.across });
		},
		resize({ canvas, ratio }) {
			const aspect = canvas.width / canvas.height;
			points.set({ res: [canvas.width, canvas.height], ratio, quiet: quietUniform(config.quiet, aspect) });
			points.upload(sheetGrid(aspect, o.pitch / (canvas.height / ratio / 2), o.tilt));
		},
		after({ canvas }, _now, dt, render) {
			if (dt > 0) {
				motion.step(dt);
				if (o.interactive && canHover()) motion.follow(pointerIn(el), canvas.width / canvas.height, dt);
			}
			points.set({ time: motion.time, pointer: motion.pointer, rings: motion.rings(), ink: gradientUniform(colors), inks: Math.min(MAX_COLORS, colors.length) });
			points.draw(render);
		},
	});
	if (!stage) return stop;

	/** @param {PointerEvent} e The press: a ring from where it landed on the sheet. */
	const press = (e) => {
		const at = pressAt(el, e);
		if (at) motion.press(at.x, at.y, el.clientWidth / (el.clientHeight || 1));
	};
	if (o.interactive && !stage.still) document.addEventListener('pointerdown', press, { passive: true });

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		document.removeEventListener('pointerdown', press);
	};
}
