/**
 * @module @arraypress/effects-astro/topography
 *
 * A survey map that never sits still: the contour lines of a slowly
 * evolving landscape, drifting as its hills rise and settle. Every fifth
 * line is an index line, drawn heavier, as on a printed map; where the
 * lines crowd on a steep slope the fine ones fade first, so cliffs read as
 * bands of index lines rather than solid ink. Under the pointer the ground
 * swells a little and its lines glow. Optional elevation numbers sit on a
 * few index lines, the line broken around them, and travel with them.
 *
 * One fragment shader: the height is four octaves of value noise with
 * analytic gradients, so each line is exactly `thickness` CSS px wide at
 * any slope or pixel ratio, and anti-aliased over one pixel. The noise
 * reads a small lattice texture of random values, one fetch an octave, and
 * the same lattice is read on the CPU to place the numbers on the lines.
 *
 * Opaque: it is the whole background of what it fills. Without WebGPU the
 * canvas is removed and `background` shows. With prefers-reduced-motion,
 * one still frame.
 */

import { createStage } from './stage.js';
import { gpuBytes } from './texture.js';
import { WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { RAMP, WGSL_RAMP } from './ramp.js';
import { gradientUniform, MAX_COLORS } from './dot-surface.js';
import { parseColor, toOklab } from './color.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { withDefaults } from './settings.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';

/**
 * @typedef {object} TopographyConfig
 * @property {string[]} [colors] The lines' colour, or a gradient by elevation from the valleys to the peaks (up to five), blended in Oklab. Default a pale blue.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), as a gradient by elevation, when there are no `colors`.
 * @property {string} [background='#0c1a2b'] The ground the lines are drawn on.
 * @property {number} [density=24] About how many lines cross the screen from top to bottom, 6–60.
 * @property {number} [thickness=1] The lines' width, CSS px, 0.5–3; index lines are twice as wide.
 * @property {number} [major=5] Every n-th line is an index line, drawn heavier, 0–10; 0 for none.
 * @property {number} [scale=1] How large the hills are, 0.4–3.
 * @property {number} [speed=1] How fast the land drifts, 0–4; 0 holds it still.
 * @property {number} [glow=1] How strongly the lines glow under the pointer, 0–2; 0 for none.
 * @property {boolean} [interactive=true] Whether the pointer raises the ground and lights its lines.
 * @property {boolean} [labels=false] Small elevation numbers on a few index lines.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area kept dim behind copy: centre (0–1 from the top left), radius (a
 *   share of the height) and depth (0–1). The middle with `{}`.
 */

/** The lattice's size: random values on a square this many cells a side, repeating. */
export const LATTICE = 64;
/** Lattice cells across the screen's height for the largest octave, at `scale` 1. */
const BASE = 1.3;
/** Most elevation numbers on screen. */
export const MAX_LABELS = 6;
/** Metres between two lines, for the numbers. */
const METRES = 20;
/** The elevation the numbers count from, metres. */
const DATUM = 400;
/** Index lines' width over the fine lines'. */
const MAJOR_WIDTH = 2;
/** The numbers' size, CSS px. */
const LABEL_SIZE = 10.5;
/**
 * The settings when none are given: a night-blue chart, its land drifting slowly.
 *
 * @type {Readonly<Required<Omit<TopographyConfig, 'colors' | 'palette' | 'quiet'>>>}
 */
const TOPOGRAPHY_DEFAULTS = Object.freeze({ background: '#0c1a2b', density: 24, thickness: 1, major: 5, scale: 1, speed: 1, glow: 1, interactive: true, labels: false });
/** The lines' colour when none is given: pale ink. */
const COLORS = ['#c9dcec'];

/**
 * The octaves: amplitude, then the rows of the matrix that scales and turns
 * the plane for it (lattice cells a uv unit at zoom 1), then its offset and
 * how far it drifts a second. Each drifts its own way, so the hills change
 * shape rather than slide.
 *
 * @type {{ amp: number, rows: [number, number, number, number], offset: [number, number], drift: [number, number] }[]}
 */
export const OCTAVES = [
	[0.5, 1, 0, [0, 0], 0.012, 0.4],
	[0.27, 2.03, 0.9, [13.7, 7.1], 0.02, 2.6],
	[0.14, 4.11, 1.85, [29.3, 41.9], 0.028, 4.4],
	[0.07, 8.3, 2.7, [5.9, 23.3], 0.036, 5.8],
].map(([amp, freq, turn, offset, rate, heading]) => ({
	amp: Number(amp),
	rows: /** @type {[number, number, number, number]} */ ([Math.cos(Number(turn)), -Math.sin(Number(turn)), Math.sin(Number(turn)), Math.cos(Number(turn))].map((v) => v * Number(freq))),
	offset: /** @type {[number, number]} */ (offset),
	drift: /** @type {[number, number]} */ ([Math.cos(Number(heading)) * Number(rate), Math.sin(Number(heading)) * Number(rate)]),
}));

/**
 * The height's working range, valleys to peaks: the gradient runs across
 * it. The field reaches a little past both ends now and then.
 */
export const LOW = 0.22;
export const HIGH = 0.75;

/**
 * The mean steepness of the field up the screen, height units a uv unit at
 * zoom 1, so `density` can be lines across the screen whatever `scale`.
 * Measured over a large area (see tests/topography.test.js).
 */
export const MEAN_SLOPE = 0.373;

/**
 * The lattice as the shader reads it: a seeded random value at every
 * cell, each texel holding its own and its three neighbours' (right, up,
 * up-right), so one fetch gives a cell's four corners.
 *
 * @param {number} [seed=0x7a3d91] The seed.
 * @returns {Uint8Array} RGBA, LATTICE × LATTICE texels.
 */
export function latticeData(seed = 0x7a3d91) {
	let s = seed >>> 0;
	/**
	 * mulberry32: the next value of a small seeded generator.
	 *
	 * @returns {number} 0–255.
	 */
	const next = () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) % 256;
	};
	const values = Uint8Array.from({ length: LATTICE * LATTICE }, next);
	/**
	 * The value at a cell, wrapping.
	 *
	 * @param {number} x Column.
	 * @param {number} y Row.
	 * @returns {number} 0–255.
	 */
	const at = (x, y) => values[(y % LATTICE) * LATTICE + (x % LATTICE)];
	const out = new Uint8Array(LATTICE * LATTICE * 4);
	for (let y = 0; y < LATTICE; y++) {
		for (let x = 0; x < LATTICE; x++) {
			out.set([at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)], (y * LATTICE + x) * 4);
		}
	}
	return out;
}

/**
 * Each octave's offset at a moment: where it started plus how far it has
 * drifted, as the shader's `uDrift` takes them.
 *
 * @param {number} time The land's clock, seconds.
 * @returns {Float32Array} Two floats an octave.
 */
export function driftAt(time) {
	return new Float32Array(OCTAVES.flatMap(({ offset, drift }) => [offset[0] + drift[0] * time, offset[1] + drift[1] * time]));
}

/**
 * Value noise with its gradient, from the lattice: quintic between the
 * four corners, as the shader's `noised`.
 *
 * @param {Uint8Array} lattice From `latticeData`.
 * @param {number} x Lattice units.
 * @param {number} y Lattice units.
 * @returns {[number, number, number]} The value (0–1) and its slope along x and y.
 */
function noised(lattice, x, y) {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = x - ix;
	const fy = y - iy;
	const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
	const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
	const dx = 30 * fx * fx * (fx * (fx - 2) + 1);
	const dy = 30 * fy * fy * (fy * (fy - 2) + 1);
	const i = ((((iy % LATTICE) + LATTICE) % LATTICE) * LATTICE + (((ix % LATTICE) + LATTICE) % LATTICE)) * 4;
	const [a, b, c, d] = [lattice[i] / 255, lattice[i + 1] / 255, lattice[i + 2] / 255, lattice[i + 3] / 255];
	const k = a - b - c + d;
	return [a + (b - a) * ux + (c - a) * uy + k * ux * uy, dx * (b - a + k * uy), dy * (c - a + k * ux)];
}

/**
 * The land's height at a point, and its slope: the CPU's copy of the
 * shader's `field`, so the numbers land on the lines.
 *
 * @param {Uint8Array} lattice From `latticeData`.
 * @param {Float32Array | number[]} drift From `driftAt`.
 * @param {number} zoom Lattice cells a uv unit for the largest octave.
 * @param {number} x Across, uv (the screen's height is 1, 0 its middle).
 * @param {number} y Up, uv.
 * @returns {[number, number, number]} Height (about 0–1) and its slope along x and y, a uv unit.
 */
export function fieldAt(lattice, drift, zoom, x, y) {
	const px = x * zoom;
	const py = y * zoom;
	let h = 0;
	let gx = 0;
	let gy = 0;
	OCTAVES.forEach(({ amp, rows: [a, b, c, d] }, k) => {
		const [n, nx, ny] = noised(lattice, a * px + b * py + drift[k * 2], c * px + d * py + drift[k * 2 + 1]);
		h += amp * n;
		gx += amp * (nx * a + ny * c);
		gy += amp * (nx * b + ny * d);
	});
	return [h, gx * zoom, gy * zoom];
}

/**
 * Walks a point onto a contour: a few Newton steps along the slope.
 *
 * @param {(x: number, y: number) => [number, number, number]} height The land: height and slope at a point.
 * @param {number} x Where to start, uv.
 * @param {number} y Where to start, uv.
 * @param {number} level The contour's height.
 * @param {number} [steps=3] Steps to take.
 * @returns {{ x: number, y: number, gx: number, gy: number, miss: number } | null} The point, the slope
 *   there and how far off the contour it still is (uv), or null on flat ground.
 */
export function onContour(height, x, y, level, steps = 3) {
	let px = x;
	let py = y;
	for (let i = 0; i <= steps; i++) {
		const [h, gx, gy] = height(px, py);
		const g2 = gx * gx + gy * gy;
		if (g2 < 1e-6) return null;
		if (i === steps) return { x: px, y: py, gx, gy, miss: Math.abs(h - level) / Math.sqrt(g2) };
		const k = (h - level) / g2;
		px -= k * gx;
		py -= k * gy;
	}
	return null;
}

/**
 * A number's digits as the shader takes them: up to four, -1 for none.
 *
 * @param {number} value A whole number, 0–9999.
 * @returns {[number, number, number, number]} The digits, left to right.
 */
export function digitsOf(value) {
	const text = String(Math.max(0, Math.min(9999, Math.round(value))));
	return /** @type {[number, number, number, number]} */ ([0, 1, 2, 3].map((i) => (i < text.length ? Number(text[i]) : -1)));
}

/**
 * The point `i` of the Halton sequence in bases 2 and 3: evenly spread
 * places to try a number, across a 0–1 square.
 *
 * @param {number} i Its index, from 1.
 * @returns {[number, number]} The point.
 */
export function halton(i) {
	/**
	 * The radical inverse of `i` in a base.
	 *
	 * @param {number} base The base.
	 * @returns {number} 0–1.
	 */
	const inverse = (base) => {
		let f = 1;
		let r = 0;
		for (let n = i; n > 0; n = Math.floor(n / base)) {
			f /= base;
			r += f * (n % base);
		}
		return r;
	};
	return [inverse(2), inverse(3)];
}

/**
 * The digits 0–9 side by side, for the shader to cut the numbers from.
 *
 * @typedef {object} DigitStrip
 * @property {number} width The strip's width, px.
 * @property {number} height Its height, px.
 * @property {Uint8Array} ink Its coverage, one byte a pixel, rows from the top.
 * @property {[number, number]} cell One digit's cell, px.
 */

/**
 * Draws the digits.
 *
 * @param {number} ratio The pixel ratio they are drawn for.
 * @returns {DigitStrip} The strip.
 */
function digitStrip(ratio) {
	const size = Math.round(LABEL_SIZE * ratio);
	const canvas = document.createElement('canvas');
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
	const font = `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
	ctx.font = font;
	const widest = Math.max(...[...'0123456789'].map((c) => ctx.measureText(c).width));
	const cell = /** @type {[number, number]} */ ([Math.ceil(widest + size * 0.08), Math.ceil(size * 1.3)]);
	const width = (canvas.width = cell[0] * 10);
	const height = (canvas.height = cell[1]);
	ctx.font = font;
	ctx.fillStyle = '#fff';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	for (let i = 0; i < 10; i++) ctx.fillText(String(i), cell[0] * (i + 0.5), cell[1] * 0.54);
	const { data } = ctx.getImageData(0, 0, width, height);
	return { width, height, ink: Uint8Array.from({ length: width * height }, (_, i) => data[i * 4 + 3]), cell };
}

/**
 * A number on the map, as the shader takes it.
 *
 * @typedef {object} Elevation
 * @property {number[]} at Its middle, device px from the bottom left, and the way the type runs, a unit vector.
 * @property {number[]} digits Its digits (`digitsOf`).
 * @property {number} alpha How far it has faded in, 0–1.
 * @property {number} count How many digits it has.
 *
 * The land on one element: what stays as it is, and what moves.
 *
 * @typedef {object} Survey
 * @property {number} zoom Lattice cells a uv unit for the largest octave.
 * @property {number} levels Lines a unit of height.
 * @property {number} major Every how many lines an index line comes; 0 for none.
 * @property {number} rise How high the pointer's mound is, units of height.
 * @property {boolean} still Whether nothing in it ever moves.
 * @property {Uint8Array} lattice The land's random values (`latticeData`).
 * @property {() => Float32Array} drift How far each octave has drifted (`driftAt`).
 * @property {() => [number, number, number, number]} pointer The pointer's mound: where it is (uv), how strong (0–1) and how wide.
 * @property {(aspect: number, dt: number) => void} step Moves the land on by `dt` seconds, and the mound after the pointer.
 * @property {(aspect: number, px: number, cell: [number, number], dt: number) => Elevation[]} place Moves the numbers with
 *   their lines on a canvas this wide over its height and `px` device px high, a digit's cell given; `dt` 0 settles them
 *   at once.
 */

/**
 * Surveys the land for an element: its clock, the mound under the pointer and the numbers on its lines.
 *
 * @param {HTMLElement} el The element.
 * @param {TopographyConfig} config The settings.
 * @returns {Survey} The land.
 */
function survey(el, config) {
	const { speed, interactive, scale, density, major: every } = withDefaults(TOPOGRAPHY_DEFAULTS, config);
	const major = Math.max(0, Math.round(every));
	const step = major || 5;
	const zoom = BASE / scale;
	const levels = density / (MEAN_SLOPE * zoom);
	const rise = 2.2 / levels;
	const lattice = latticeData();
	// The land's own clock: it advances with `speed`, so pausing does not jump.
	let time = 40;
	let drift = driftAt(time);
	/** The pointer's mound: where it is heading and where it is (uv), and how strong (0–1). */
	const mound = { tx: 0, ty: 0, x: 0, y: 0, on: 0, r: 0.2 };
	/** The numbers on screen, by slot: where (uv), which line, how far faded in, and which way the line runs. @type {({ x: number, y: number, level: number, alpha: number, tx: number, ty: number } | null)[]} */
	const slots = [];
	let tried = 0;

	/**
	 * The land as it is now, with the pointer's mound.
	 *
	 * @param {number} x Across, uv.
	 * @param {number} y Up, uv.
	 * @returns {[number, number, number]} Height and slope.
	 */
	const height = (x, y) => {
		const f = fieldAt(lattice, drift, zoom, x, y);
		if (mound.on < 1e-3) return f;
		const dx = x - mound.x;
		const dy = y - mound.y;
		const m = Math.exp(-(dx * dx + dy * dy) / (mound.r * mound.r)) * mound.on * rise;
		const k = (-2 / (mound.r * mound.r)) * m;
		return [f[0] + m, f[1] + dx * k, f[2] + dy * k];
	};

	/**
	 * Follows the pointer: the mound eases towards it, and fades when it leaves.
	 *
	 * @param {number} aspect The canvas's width over height.
	 * @param {number} dt Seconds since the last frame.
	 */
	const follow = (aspect, dt) => {
		const p = pointerIn(el);
		if (p.inside) {
			mound.tx = (p.x - 0.5) * aspect;
			mound.ty = p.y - 0.5;
			if (mound.on < 0.01) Object.assign(mound, { x: mound.tx, y: mound.ty });
		}
		const k = 1 - Math.exp(-dt * 4);
		mound.x += (mound.tx - mound.x) * k;
		mound.y += (mound.ty - mound.y) * k;
		mound.on += ((p.inside ? 1 : 0) - mound.on) * (1 - Math.exp(-dt * 2.5));
	};

	/**
	 * Which way a contour runs at a point: across the slope, turned so type
	 * set along it stands upright.
	 *
	 * @param {{ gx: number, gy: number }} at The slope there.
	 * @returns {{ tx: number, ty: number }} The direction, a unit vector pointing rightwards.
	 */
	const along = ({ gx, gy }) => {
		const k = (gy >= 0 ? 1 : -1) / Math.hypot(gx, gy);
		return { tx: gy * k, ty: -gx * k };
	};

	/**
	 * Whether a number fits where it is: inside the frame, out of the quiet
	 * area and away from the others, on a line straight enough over its
	 * length, with room between its neighbours.
	 *
	 * @param {{ x: number, y: number, gx: number, gy: number, miss: number }} at The point on the line.
	 * @param {number} level The line's height.
	 * @param {number} slot Its slot, so it is not kept from itself.
	 * @param {number} aspect Width over height.
	 * @param {number} px The canvas's height, device px.
	 * @param {[number, number]} cell A digit's cell, device px.
	 * @param {[number, number, number, number]} quiet The quiet area (`quietUniform`).
	 * @returns {boolean} True when it fits.
	 */
	const fits = (at, level, slot, aspect, px, cell, quiet) => {
		const g = Math.hypot(at.gx, at.gy);
		const half = (cell[0] * 2 + cell[1]) / px;
		if (at.miss * px > 0.5) return false;
		if (Math.abs(at.x) > aspect / 2 - half - 0.04 || Math.abs(at.y) > 0.5 - half - 0.04) return false;
		if (quiet[2] > 0 && Math.hypot(at.x - quiet[0], at.y - quiet[1]) < quiet[2] * 0.85) return false;
		if (px / (levels * g) < cell[1]) return false;
		for (let i = 0; i < slots.length; i++) {
			const o = slots[i];
			if (i !== slot && o && Math.hypot(o.x - at.x, o.y - at.y) < 0.3) return false;
		}
		// Steeper than about 55 degrees, the type would be hard to read.
		const tx = -at.gy / g;
		const ty = at.gx / g;
		if (Math.abs(ty) > 0.82) return false;
		for (const e of [-half, half]) {
			const [h, gx, gy] = height(at.x + tx * e, at.y + ty * e);
			if ((Math.abs(h - level) / Math.hypot(gx, gy)) * px > cell[1] * 0.4) return false;
		}
		return true;
	};

	/**
	 * Moves the numbers with their lines, fades out any that no longer fit
	 * and finds new places for them.
	 *
	 * @param {number} aspect Width over height.
	 * @param {number} px The canvas's height, device px.
	 * @param {[number, number]} cell A digit's cell, device px (`digitStrip`).
	 * @param {number} dt Seconds since the last frame; 0 settles them at once (a still frame).
	 * @returns {Elevation[]} The numbers, a slot each.
	 */
	const place = (aspect, px, cell, dt) => {
		const width = px * aspect;
		const count = Math.max(2, Math.min(MAX_LABELS, Math.round((el.clientWidth * el.clientHeight) / 180000)));
		const quiet = quietUniform(config.quiet, aspect);
		const ease = dt ? 1 - Math.exp(-dt * 2) : 1;
		for (let i = 0; i < count; i++) {
			let s = slots[i] ?? null;
			if (s) {
				const at = onContour(height, s.x, s.y, s.level / levels, 2);
				const ok = Boolean(at && fits(at, s.level / levels, i, aspect, px, cell, quiet));
				if (at && ok) Object.assign(s, { x: at.x, y: at.y, ...along(at) });
				s.alpha += ((ok ? 1 : 0) - s.alpha) * ease;
				if (!ok && s.alpha < 0.02) s = slots[i] = null;
			}
			// An empty slot looks for a place: a few tries a frame, more for a still frame.
			for (let k = 0; !s && k < (dt ? 2 : 40); k++) {
				const [hx, hy] = halton(++tried);
				const x = (hx - 0.5) * aspect;
				const y = hy - 0.5;
				const level = Math.round((height(x, y)[0] * levels) / step) * step;
				const at = onContour(height, x, y, level / levels);
				if (at && fits(at, level / levels, i, aspect, px, cell, quiet)) s = slots[i] = { x: at.x, y: at.y, level, alpha: dt ? 0 : 1, ...along(at) };
			}
		}
		slots.length = Math.min(slots.length, count);
		return slots.map((s) => {
			const digits = s ? digitsOf(DATUM + s.level * METRES) : [-1, -1, -1, -1];
			return { at: s ? [s.x * px + width / 2, s.y * px + px / 2, s.tx, s.ty] : [0, 0, 1, 0], digits, alpha: s ? s.alpha : 0, count: digits.filter((d) => d >= 0).length };
		});
	};

	return {
		zoom,
		levels,
		major,
		rise,
		still: speed === 0 && !interactive,
		lattice,
		drift: () => drift,
		pointer: () => [mound.x, mound.y, mound.on, mound.r],
		step(aspect, dt) {
			time += dt * speed;
			drift = driftAt(time);
			if (interactive && canHover()) follow(aspect, dt);
		},
		place,
	};
}

/**
 * What the shader reads, as `u.name`. Those named after a setting are that setting; colours are in Oklab, and `uv` runs
 * up from the middle of the screen, its height 1.
 */
const UNIFORMS = {
	ratio: 'f32', // device px a CSS px
	zoom: 'f32', // lattice cells a uv unit, the largest octave
	drift: `array<vec4f, ${OCTAVES.length / 2}>`, // how far each octave has drifted, two to a vector (`driftAt`)
	levels: 'f32', // lines a unit of height
	major: 'f32',
	width: 'f32', // `thickness`, device px
	ground: 'vec3f', // `background`
	pointer: 'vec4f', // the pointer's mound: where it is (uv), how strong and how wide
	rise: 'f32', // how high the mound is, units of height
	glow: 'f32',
	places: `array<vec4f, ${MAX_LABELS}>`, // each number's middle (device px, y up) and the way its type runs
	digits: `array<vec4f, ${MAX_LABELS}>`, // its digits (`digitsOf`)
	shown: `array<vec4f, ${MAX_LABELS}>`, // how far it has faded in, and how many digits it has
	labels: 'f32', // how many numbers there are
	cell: 'vec2f', // a digit's cell in the strip, device px
	ramp: RAMP, // `colors` (`gradientUniform`)
	ramps: 'f32', // how many of them
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: the land's height, the lines through it, the numbers, then the colours by height. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_RAMP}
${WGSL_QUIET}

// Value noise and its gradient: one read gives the cell's four corners.
fn noised(p: vec2f) -> vec3f {
	let i = floor(p);
	let f = p - i;
	let v = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	let dv = 30.0 * f * f * (f * (f - 2.0) + 1.0);
	// the lattice repeats: ${LATTICE} is a power of two, so the low bits of a cell are its place in it, left of 0 too
	let c = textureLoad(lattice, vec2i(i) & vec2i(${LATTICE - 1}), 0);
	let k = c.x - c.y - c.z + c.w;
	return vec3f(c.x + (c.y - c.x) * v.x + (c.z - c.x) * v.y + k * v.x * v.y, dv * vec2f(c.y - c.x + k * v.y, c.z - c.x + k * v.x));
}

// The land: height and its slope, a uv unit.
fn field(uv: vec2f) -> vec3f {
	let p = uv * u.zoom;
	var h = vec3f(0.0);
	var n: vec3f;
${OCTAVES.map(({ amp, rows: [a, b, c, d] }, k) => {
	const r0 = `vec2f(${a.toFixed(6)}, ${b.toFixed(6)})`;
	const r1 = `vec2f(${c.toFixed(6)}, ${d.toFixed(6)})`;
	return `	n = noised(vec2f(dot(p, ${r0}), dot(p, ${r1})) + u.drift[${k >> 1}].${k % 2 ? 'zw' : 'xy'});
	h += ${amp.toFixed(4)} * vec3f(n.x, n.y * ${r0} + n.z * ${r1});`;
}).join('\n')}
	return vec3f(h.x, h.yz * u.zoom);
}

// Coverage of a line d px from its middle, w px wide, anti-aliased over a pixel.
fn line(d: f32, w: f32) -> f32 {
	return clamp(max(w, 1.0) * 0.5 + 0.5 - d, 0.0, 1.0) * min(w, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = (frag - 0.5 * u.res) / u.res.y;
	var h = field(uv);

	// The pointer: a low mound under it, and a glow a little wider.
	let toP = uv - u.pointer.xy;
	let r2 = dot(toP, toP) / (u.pointer.w * u.pointer.w);
	let mound = exp(-r2) * u.pointer.z * u.rise;
	h += vec3f(mound, toP * (-2.0 / (u.pointer.w * u.pointer.w)) * mound);
	let glow = exp(-r2 * 0.55) * u.pointer.z * u.glow;

	// Distance to the nearest line and the nearest index line, in px.
	let slope = max(length(h.yz) / u.res.y * u.levels, 1e-6);
	let spacing = 1.0 / slope;
	let x = h.x * u.levels;
	let d = abs(x - floor(x + 0.5)) * spacing;
	let w = u.width * (1.0 + 0.45 * min(glow, 1.0));
	var fine = line(d, w) * mix(0.42, 0.75, min(glow, 1.0));
	// Fine lines fade where they crowd closer than a few px.
	fine *= smoothstep(w + 1.0, w + 4.0 * u.ratio, spacing);
	var index = 0.0;
	if (u.major > 0.5) {
		let xm = x / u.major;
		let dm = abs(xm - floor(xm + 0.5)) * spacing * u.major;
		let wm = w * ${MAJOR_WIDTH.toFixed(1)};
		index = line(dm, wm) * mix(0.8, 1.0, min(glow, 1.0)) * smoothstep(wm + 1.0, wm + 4.0 * u.ratio, spacing * u.major);
	}
	// A soft halo round the lines where they glow.
	let halo = glow * 0.22 * exp(-d / (2.5 * u.ratio)) * smoothstep(2.0, 8.0 * u.ratio, spacing);

	// Breaks in the lines for the numbers, and the numbers.
	var gap = 0.0;
	var text = 0.0;
	for (var i = 0; i < ${MAX_LABELS}; i++) {
		if (f32(i) >= u.labels) { break; }
		let l = u.places[i];
		let shown = u.shown[i].xy;
		let o = frag - l.xy;
		let q = vec2f(dot(o, l.zw), dot(o, vec2f(-l.w, l.z)));
		let hw = shown.y * u.cell.x * 0.5;
		let box = abs(q) - vec2f(hw + u.cell.y * 0.4, u.cell.y * 0.42);
		gap = max(gap, (1.0 - smoothstep(-u.ratio, u.ratio, max(box.x, box.y))) * shown.x);
		if (abs(q.x) < hw && abs(q.y) < u.cell.y * 0.5) {
			let cx = (q.x + hw) / u.cell.x;
			let digit = u.digits[i][min(u32(cx), 3u)];
			text = max(text, textureSampleLevel(atlas, atlasSampler, vec2f((digit + fract(cx)) / 10.0, 0.5 - q.y / u.cell.y), 0.0).r * shown.x);
		}
	}

	let t = (h.x - ${LOW.toFixed(3)}) / ${(HIGH - LOW).toFixed(3)};
	var ink = ramp(t, u.ramp, u.ramps);
	// Lit lines move away from the ground: lighter on a dark map, deeper on paper.
	let away = select(-1.0, 1.0, ink.x > u.ground.x);
	ink.x += away * 0.1 * min(glow, 1.0);
	// The ground shades a touch with height, and warms under the glow.
	var ground = u.ground;
	ground.x += (clamp(t, 0.0, 1.0) - 0.5) * 0.03 * away;
	ground = mix(ground, ink, 0.06 * min(glow, 1.0));

	let calm = mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet));
	let inked = clamp(max(fine, index) * (1.0 - gap) + halo, 0.0, 1.0) * calm;
	var col = mix(ground, ink, inked);
	col = mix(col, ink, text * 0.9 * calm);
	return vec4f(fromOklab(col), 1.0);
}
`;

/**
 * Starts the topography on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {TopographyConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function topography(el, config) {
	const c = withDefaults(TOPOGRAPHY_DEFAULTS, config);
	const land = survey(el, config);
	let colors = pickColors(config, COLORS);
	let cell = /** @type {[number, number]} */ ([1, 1]);
	/** The digits on the device there is now. */
	let atlas = /** @type {import('./texture.js').Bytes | null} */ (null);

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { lattice: 'nearest', atlas: 'linear' },
		alpha: false,
		still: land.still,
		setup({ gpu, set, bind, keep }) {
			const lattice = keep(gpuBytes(gpu));
			lattice.write(land.lattice, LATTICE, LATTICE);
			atlas = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ lattice: lattice.view, atlas: atlas.view });
			set({
				zoom: land.zoom,
				levels: land.levels,
				major: land.major,
				rise: land.rise,
				glow: c.interactive ? c.glow : 0,
				ground: toOklab(parseColor(c.background)),
			});
		},
		resize({ set, bind, ratio }) {
			if (c.labels) {
				const strip = digitStrip(ratio);
				cell = strip.cell;
				if (atlas?.write(strip.ink, strip.width, strip.height)) bind({ atlas: atlas.view });
			}
			set({ ratio, width: c.thickness * ratio, cell });
		},
		frame({ set, canvas, still }, _now, dt) {
			const aspect = canvas.width / canvas.height;
			if (!still) land.step(aspect, dt);
			const labels = c.labels ? land.place(aspect, canvas.height, cell, still ? 0 : dt) : [];
			/** Four numbers a label, zeros for those there are not. */
			const four = (/** @type {(label: Elevation) => number[]} */ of) => Array.from({ length: MAX_LABELS }, (_, i) => (labels[i] ? of(labels[i]) : [0, 0, 0, 0]));
			set({
				drift: land.drift(),
				pointer: land.pointer(),
				quiet: quietUniform(config.quiet, aspect),
				ramp: gradientUniform(colors),
				ramps: Math.min(MAX_COLORS, colors.length),
				labels: labels.length,
				places: four(({ at }) => at),
				digits: four(({ digits }) => digits),
				shown: four(({ alpha, count }) => [alpha, count, 0, 0]),
			});
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
