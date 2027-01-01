/**
 * @module @arraypress/effects-astro/caustics
 *
 * Sunlight through rippling water onto a pool floor: a bright, shifting
 * net of light over an aqua ground. Two layers of drifting cells, bent by
 * a slow swell of noise, each give their thin bright seams; where the two
 * nets cross the light pools hotter, and the hottest spots run to white.
 * Red, green and blue are traced from points a hair apart, so each line
 * carries a faint rainbow at its edges. The floor dims and deepens towards
 * the sides, as if the pool fell away there, and faint tiles can lie under
 * it, bent by the same water.
 *
 * The pointer disturbs the surface where it is: rings run out from it,
 * warping the net and brightening it, more while it moves.
 *
 * One fragment pass, nine cells a layer, no textures. Opaque: the effect
 * is the whole background of what it fills. With prefers-reduced-motion,
 * one still frame. Without WebGPU it removes its canvas and the element's
 * background (the floor fading into `background`) shows.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { WGSL_NOISE, WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab, fromOklab, toHex } from './color.js';
import { canHover, isMobileGpu, pixelRatio } from './device.js';
import { watchColors } from './mount.js';
import { pointerIn } from './pointer.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} CausticsConfig
 * @property {string[]} [colors] The water and the light, in any order: the darkest is the deep water towards the edges, the lightest the light, the one between the floor (default aqua `#2cc3d0`, deep teal `#0b7ea8`, sun `#f2fff9`). One or two colours work too.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background] The ground the edges fall away into, and what shows without WebGPU. Default: the deep water, darkened.
 * @property {number} [scale=1] How large the net of light is, 0.4–3: 2 doubles it.
 * @property {number} [speed=1] How fast the water moves, 0–3; 0 holds it still.
 * @property {number} [intensity=1] How bright the light is, 0–2.
 * @property {boolean} [tiles=false] Faint pool tiles on the floor, bent by the water.
 * @property {boolean} [interactive=true] Whether the pointer disturbs the water where it is.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area where the light is kept low behind copy: centre (0–1 from the top
 *   left), radius (a share of the height) and depth (0–1). The middle with `{}`.
 */

/**
 * @typedef {object} CausticTones
 * @property {string} floor The floor, seen through shallow water.
 * @property {string} deep The deep water towards the edges.
 * @property {string} light The light.
 * @property {string} background What the edges fall away into.
 */

/** The default water and light: aqua, deep teal, sun. */
const COLORS = ['#2cc3d0', '#0b7ea8', '#f2fff9'];
/** Cells of the first layer across the height, at `scale` 1. */
const CAUSTIC_DENSITY = 3.4;
/** Tiles across the height, at `scale` 1. */
const CAUSTIC_TILES = 7;
/** Where the water's clock starts, seconds: the still frame shows this moment. */
const CAUSTIC_START = 24;

/**
 * Oklab lightness of a hex colour.
 *
 * @param {string} hex The colour.
 * @returns {number} Its lightness, 0–1.
 */
const lightness = (hex) => toOklab(parseColor(hex))[0];

/**
 * A colour's Oklab lightness moved by `by`, its hue and chroma scaled with it.
 *
 * @param {string} hex The colour.
 * @param {number} by The share to scale lightness and chroma by (0.6 darkens).
 * @returns {string} The new colour, as hex.
 */
const shadeOf = (hex, by) => {
	const [L, a, b] = toOklab(parseColor(hex));
	return toHex(fromOklab([L * by, a * by, b * by]));
};

/**
 * The tones the water is drawn in, from the colours given in any order:
 * the darkest the deep water, the lightest the light, the median the floor.
 * One colour is the floor, deepened for the deep water, under a white sun;
 * two are the floor (the darker, deepened for the deep) and the light.
 *
 * @param {CausticsConfig} config The settings (`colors`, `palette`, `background`).
 * @returns {CausticTones} The tones, as hex.
 * @throws {TypeError} When a colour is not hex.
 */
export function causticTones(config) {
	const colors = pickColors(config, COLORS);
	const sorted = [...colors].sort((a, b) => lightness(a) - lightness(b));
	const one = sorted.length === 1;
	const floor = one || sorted.length === 2 ? sorted[0] : sorted[Math.floor(sorted.length / 2)];
	const deep = one || sorted.length === 2 ? shadeOf(floor, 0.75) : sorted[0];
	const light = one ? '#ffffff' : sorted[sorted.length - 1];
	return { floor, deep, light, background: config.background ?? shadeOf(deep, 0.62) };
}

/**
 * @typedef {object} CausticStir
 * @property {number} tx Where the disturbance is heading, across: centred, in heights.
 * @property {number} ty The same, upward.
 * @property {number} x Where it is, across: centred, in heights.
 * @property {number} y The same, upward.
 * @property {number} on How present it is, 0–1.
 * @property {number} stir How stirred the water is, 0–1.
 */

/**
 * The pointer's disturbance of the water.
 *
 * @param {HTMLElement} el The element.
 * @returns {{ ptr: CausticStir, follow: (aspect: number, dt: number) => void }} Where it is now, and what moves it on
 *   each frame.
 */
function causticPointer(el) {
	/** @type {CausticStir} */
	const ptr = { tx: 0, ty: 0, x: 0, y: 0, on: 0, stir: 0 };

	/**
	 * Follows the pointer: the disturbance eases towards it, swells while it
	 * moves, and fades when it leaves.
	 *
	 * @param {number} aspect The canvas's width over height.
	 * @param {number} dt Seconds since the last frame.
	 */
	const follow = (aspect, dt) => {
		const p = pointerIn(el);
		let moved = 0;
		if (p.inside) {
			const x = (p.x - 0.5) * aspect;
			const y = p.y - 0.5;
			if (ptr.on < 0.01) Object.assign(ptr, { x, y, tx: x, ty: y });
			moved = Math.hypot(x - ptr.tx, y - ptr.ty);
			ptr.tx = x;
			ptr.ty = y;
		}
		const k = 1 - Math.exp(-dt * 6);
		ptr.x += (ptr.tx - ptr.x) * k;
		ptr.y += (ptr.ty - ptr.y) * k;
		ptr.on += ((p.inside ? 1 : 0) - ptr.on) * (1 - Math.exp(-dt * 2.5));
		const goal = dt > 0 ? Math.min(1, moved / dt / 1.5) : 0;
		ptr.stir += (goal - ptr.stir) * (1 - Math.exp(-dt * (goal > ptr.stir ? 8 : 1.5)));
	};
	return { ptr, follow };
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	density: 'f32',
	tiles: 'f32',
	intensity: 'f32',
	ptr: 'vec4f', // where the pointer is (centred, in heights, y up), how present it is and how stirred the water is
	floor: 'vec3f',
	deep: 'vec3f',
	back: 'vec3f',
	light: 'vec3f',
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_NOISE}
${WGSL_QUIET}
${WGSL_OKLAB}

// One net of light: the gap between the nearest and second-nearest of a
// field of drifting points (0 on a seam), measured from three points
// \`split\` apart, for red, green and blue.
fn seams(p: vec2f, split: vec2f, t: f32) -> vec3f {
	let i = floor(p);
	let f = fract(p);
	var f1 = vec3f(8.0);
	var f2 = vec3f(8.0);
	for (var y = -1; y <= 1; y++) {
		for (var x = -1; x <= 1; x++) {
			let o = vec2f(f32(x), f32(y));
			let h = vec2f(hash(i + o), hash(i + o + 19.19));
			let c = o + 0.5 + 0.42 * sin(t * (0.6 + 0.5 * h.yx) + 6.2831 * h) - f;
			let r = c + split;
			let b = c - split;
			let d = vec3f(dot(r, r), dot(c, c), dot(b, b));
			f2 = min(f2, max(f1, d));
			f1 = min(f1, d);
		}
	}
	return sqrt(f2) - sqrt(f1);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom, as the pointer and the quiet area are measured.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = frag / u.res;
	let aspect = u.res.x / u.res.y;
	// Centred, in units of the height.
	let q = vec2f((uv.x - 0.5) * aspect, uv.y - 0.5);
	let t = u.time;

	// The pointer: rings running out from it, strongest close by.
	let dp = q - u.ptr.xy;
	let r = length(dp);
	let near = exp(-r * r * 16.0) * u.ptr.z;
	let bend = dp / max(r, 0.05) * sin(r * 36.0 - t * 5.0) * near * (0.4 + u.ptr.w) * 0.022;

	// The swell: a slow warp of noise that bends the light and the floor alike.
	let p = q * u.density;
	let swell = vec2f(noise(p * 0.5 + vec2f(t * 0.11, -t * 0.07)), noise(p * 0.5 + vec2f(4.7 - t * 0.09, 1.3 + t * 0.1))) - 0.5;
	// A finer ripple on it curves each seam.
	let ripple = vec2f(noise(p * 1.7 + vec2f(-t * 0.23, t * 0.17)), noise(p * 1.7 + vec2f(9.2 + t * 0.19, 5.1 - t * 0.21))) - 0.5;
	let w = p + swell * 1.2 + ripple * 0.42 + bend * u.density;

	// Two nets, the second finer, turned and drifting the other way.
	let split = vec2f(0.016, 0.008) * (1.0 + near * 0.5);
	let e1 = seams(w, split, t);
	let w2 = mat2x2f(0.8, -0.6, 0.6, 0.8) * w * 1.45 + vec2f(t * 0.04, 3.1);
	let e2 = seams(w2, split * 1.45, 1.7 - t * 0.8);
	// Lines thicken and thin across the floor.
	let width = 0.6 + 0.7 * noise(p * 0.35 - t * 0.03);
	let l1 = exp(-e1 * 24.0 / width);
	let l2 = exp(-e2 * 30.0 / width);
	let light = (l1 + l2) * 0.5 + l1 * l2 * 1.8;

	// The floor deepens and darkens towards the edges.
	let edge = (uv - 0.5) * vec2f(1.0, 1.15) * 2.0;
	let depth = smoothstep(0.25, 1.5, length(edge));
	let shade = clamp(0.05 + 0.55 * noise(q * 1.1 + t * 0.015) + depth * 0.9, 0.0, 1.0);
	var lab = mix(u.floor, u.deep, shade);
	// The light takes from the floor around the lines, as a lens would.
	lab.x *= 0.9 + 0.16 * light.g;
	if (u.tiles > 0.0) {
		let g = fract((q + swell * 0.05 + bend * 0.6) * u.tiles + 0.5);
		let m = min(g, 1.0 - g);
		let px = u.tiles / u.res.y;
		let grout = 1.0 - smoothstep(0.018, 0.018 + px * 1.5, min(m.x, m.y));
		lab.x -= grout * 0.07;
	}
	lab = mix(lab, u.back, depth * depth * 0.85);
	var col = fromOklab(lab);

	let glow = u.intensity * (1.0 - depth * 0.7) * mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet)) * (1.0 + near * (0.9 + u.ptr.w));
	let lit = light * glow;
	col += u.light * lit * 0.8;
	// The hottest light runs to white.
	col += max(lit - 0.9, vec3f(0.0)) * mix(u.light, vec3f(1.0), 0.6) * 0.5;
	col += (hash(frag + fract(t)) - 0.5) * 0.01;
	return vec4f(col, 1.0);
}
`;

/** The most pixels to a CSS pixel it is drawn at, on a desktop and on a phone: light through water has no edge finer than that, and every pixel looks at eighteen cells. */
const SHARPEST = { desktop: 1.4, mobile: 1.05 };

/**
 * Starts the caustics on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {CausticsConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function caustics(el, config) {
	/**
	 * The tones as the shader takes them: the floor and the water in Oklab, the light in sRGB.
	 *
	 * @param {CausticsConfig} from The settings the tones are worked out from.
	 * @returns {Record<string, number[]>} The settings.
	 */
	const toneSettings = (from) => {
		const { floor, deep, background, light } = causticTones(from);
		return { floor: toOklab(parseColor(floor)), deep: toOklab(parseColor(deep)), back: toOklab(parseColor(background)), light: parseColor(light) };
	};
	let tones = toneSettings(config);
	const speed = config.speed ?? 1;
	const interactive = config.interactive !== false;
	let time = CAUSTIC_START;
	const { ptr, follow } = causticPointer(el);

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		scale: Math.min(1, SHARPEST[isMobileGpu() ? 'mobile' : 'desktop'] / pixelRatio()),
		fps: SLOW_FPS, // slow light: every other frame of a 60 Hz screen is as smooth to the eye
		still: speed === 0 && !interactive,
		setup({ set }) {
			const scale = Math.max(0.1, config.scale ?? 1);
			set({
				density: CAUSTIC_DENSITY / scale,
				tiles: config.tiles ? CAUSTIC_TILES / scale : 0,
				intensity: config.intensity ?? 1,
			});
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, canvas, still }, _now, dt) {
			if (!still) {
				time += dt * speed;
				if (interactive && canHover()) follow(canvas.width / canvas.height, dt);
			}
			set({ time, ptr: [ptr.x, ptr.y, ptr.on, ptr.stir], ...tones });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		tones = toneSettings({ colors: next.colors, background: config.background });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
