/**
 * @module @arraypress/effects-astro/fluid-folds
 *
 * Glossy folds of liquid colour on a dark ground: a height field of soft
 * folds, warped by slow noise, lit from one side, so each fold catches a
 * bright, glassy highlight along its crest and falls into shadow behind it.
 * Its colour runs along a ramp of three colours (in Oklab) that drifts
 * across the folds, so a fold turns from deep to hot as it bends. Two
 * styles: `liquid`, folds bending every way like poured enamel, and
 * `dunes`, long folds lying across the frame like silk dunes.
 *
 * Every clock is in seconds and nothing is kept between frames: the height
 * field is a function of where and when, here in GLSL and in plain
 * JavaScript too (`foldHeight`, `foldShade`), so a still and a test see
 * what the shader draws. It is made to sit behind copy: no pointer, and a
 * `quiet` area dims the folds behind a lockup.
 *
 * Opaque: it paints its `background` (default near-black) everywhere.
 * Without WebGPU nothing is drawn; with prefers-reduced-motion it is one
 * still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_GRADIENT_NOISE, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab, toHex, mixOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { gnoise } from './hash-noise.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {'liquid' | 'dunes'} FoldStyle
 *
 * @typedef {object} FluidFoldsConfig
 * @property {string[]} [colors] Three CSS hex colours along the folds: deep, mid and hot. Default cobalt, violet and coral.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#050409'] The ground, painted everywhere (the folds' deepest shadow).
 * @property {FoldStyle} [style='liquid'] Folds bending every way, or long folds lying across the frame.
 * @property {number} [scale=1.6] How many folds across the height.
 * @property {number} [warp=0.9] How far the noise bends the folds.
 * @property {number} [gloss=0.8] How bright and tight the highlight along each crest is; 0 for none.
 * @property {number} [light=-30] Where the light comes from, degrees from straight above (negative from the left).
 * @property {number} [hue=0.5] How fast the colour runs across the folds (higher shows more of the ramp at once).
 * @property {number} [rate=0.03] How fast the folds move, cycles a second.
 * @property {number} [level=0.55] For dunes, where the folds sit, a share of the height from the top (above it, the dark sky).
 * @property {number} [grain=0.03] Fine grain over all of it; 0 for none.
 * @property {number} [seed=0] Where its noise starts, so two cards differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The styles, in the order the shader numbers them. */
export const FOLD_STYLES = /** @type {const} */ (['liquid', 'dunes']);

/** The settings' defaults, shared by the shader and the JS twin. */
export const FOLD_DEFAULTS = {
	background: '#050409',
	style: /** @type {FoldStyle} */ ('liquid'),
	scale: 1.6,
	warp: 0.9,
	gloss: 0.8,
	light: -30,
	hue: 0.5,
	rate: 0.03,
	level: 0.55,
	grain: 0.03,
	seed: 0,
};

/** The default colours: cobalt, violet and coral, after the owner's fluid references. */
const ENAMEL = ['#1638ff', '#7b2cff', '#ff4a3d'];

/**
 * The settings, filled with the defaults, with the style's number.
 *
 * @param {FluidFoldsConfig} config The settings.
 * @returns {typeof FOLD_DEFAULTS & { styleIndex: number, speed: number }} The settings.
 */
function foldSettings(config) {
	const o = { ...FOLD_DEFAULTS, speed: 1, ...config };
	return { ...o, styleIndex: Math.max(0, FOLD_STYLES.indexOf(o.style)) };
}

/** Three octaves of the shared gradient noise (the shader's `fbm3`). */
const fbm3 = (/** @type {number} */ x, /** @type {number} */ y) =>
	0.55 * gnoise(x, y) + 0.3 * gnoise(x * 2.03 + 17.1, y * 2.03 + 17.1) + 0.15 * gnoise(x * 4.01 + 41.7, y * 4.01 + 41.7);

/** Hermite smoothing between two edges (GLSL's `smoothstep`). */
const smooth = (/** @type {number} */ e0, /** @type {number} */ e1, /** @type {number} */ x) => {
	const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
};

/**
 * The folds' height at a point (the shader's `foldHeight`), 0–1: a fold's
 * crest is near 1, the hollow behind it near 0.
 *
 * @param {FluidFoldsConfig} config The settings.
 * @param {number} x Heights from the left.
 * @param {number} y Heights from the top.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {number} 0–1.
 */
export function foldHeight(config, x, y, time = 0) {
	const o = foldSettings(config);
	const ph = time * o.rate;
	const qx = x * o.scale + o.seed;
	const qy = y * o.scale + o.seed * 0.7;
	if (o.styleIndex === 0) {
		const wx = fbm3(qx * 0.8 + ph, qy * 0.8) - 0.5;
		const wy = fbm3(qx * 0.8 + 5.2, qy * 0.8 + 1.3 - ph) - 0.5;
		return 0.5 + 0.5 * Math.sin(2 * Math.PI * (fbm3(qx + o.warp * 2 * wx, qy + o.warp * 2 * wy) * 2.6 + ph * 0.5));
	}
	const w = fbm3(qx * 0.5 + ph, qy * 0.3) - 0.5;
	const yy = qy * 2.2 + o.warp * 1.6 * (fbm3(qx * 0.7 - ph * 0.6, qy * 0.6) - 0.5) + w;
	const ridge = 0.5 + 0.5 * Math.sin(2 * Math.PI * yy + 2 * Math.sin(qx * 1.3 + ph * 2));
	return ridge * smooth(o.level - 0.25, o.level + 0.1, y);
}

/**
 * Where on the colour ramp a point is (the shader's `foldHue`), 0–1 round
 * deep, mid, hot and back to deep.
 *
 * @param {FluidFoldsConfig} config The settings.
 * @param {number} x Heights from the left.
 * @param {number} y Heights from the top.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {number} 0–1.
 */
export function foldHue(config, x, y, time = 0) {
	const o = foldSettings(config);
	const v = gnoise(x * o.hue * 1.7 + o.seed * 1.3 + time * o.rate * 0.6, y * o.hue * 1.7 + o.seed) * 1.4 + x * 0.18;
	return v - Math.floor(v);
}

/**
 * The three colours as the shader takes them (fewer repeat).
 *
 * @param {FluidFoldsConfig} config The settings.
 * @returns {[string, string, string]} Deep, mid and hot.
 */
export function foldColors(config) {
	const c = pickColors(config, ENAMEL);
	return [c[0], c[Math.min(1, c.length - 1)], c[c.length - 1]];
}

/**
 * A CSS `background` that stands in for the folds before the shader starts
 * and without WebGPU: two soft swells of the ramp's colours and a glossy
 * streak across them, on the ground (dunes lie under a dark sky).
 *
 * @param {FluidFoldsConfig} config The settings (`colors`/`palette`, `background`, `style`, `level`).
 * @returns {string} The CSS background.
 */
export function foldsStill(config) {
	const o = foldSettings(config);
	const [deep, mid, hot] = foldColors(config).map((c) => toHex(parseColor(c)));
	const ground = toHex(parseColor(o.background));
	const dim = (/** @type {string} */ c) => toHex(mixOklab(parseColor(ground), parseColor(c), 0.55));
	if (o.styleIndex === 1) {
		const top = Math.round(o.level * 100);
		return [
			`linear-gradient(172deg, transparent ${top + 8}%, ${dim(hot)}55 ${top + 14}%, transparent ${top + 22}%)`,
			`radial-gradient(120% 60% at 30% 100%, ${dim(mid)} 0%, ${dim(deep)} 40%, transparent 75%)`,
			`linear-gradient(to bottom, ${ground} ${Math.max(0, top - 10)}%, ${dim(deep)} 100%)`,
			ground,
		].join(', ');
	}
	return [
		`linear-gradient(125deg, transparent 38%, rgba(255,255,255,0.16) 46%, transparent 52%)`,
		`radial-gradient(70% 55% at 22% 78%, ${dim(hot)} 0%, transparent 70%)`,
		`radial-gradient(75% 60% at 78% 24%, ${dim(deep)} 0%, ${dim(mid)}88 35%, transparent 72%)`,
		ground,
	].join(', ');
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	style: 'f32',
	scale: 'f32',
	warp: 'f32',
	rate: 'f32',
	level: 'f32',
	hueRate: 'f32',
	seed: 'f32',
	gloss: 'f32',
	light: 'vec2f',
	grain: 'f32',
	bg: 'vec3f',
	quiet: 'vec4f',
	ramp: 'array<vec3f, 3>',
};

/**
 * WGSL: `foldHeight(p, t)` (heights from the top left) and `foldHue(p, t)`,
 * the same as `foldHeight` and `foldHue` in ./fluid-folds.js.
 */
const WGSL_FOLDS = `
// Three octaves of noise, 0-1.
fn fbm3(p: vec2f) -> f32 {
	return 0.55 * gnoise(p) + 0.3 * gnoise(p * 2.03 + 17.1) + 0.15 * gnoise(p * 4.01 + 41.7);
}
// How high the liquid stands at a point, 0-1.
fn foldHeight(p: vec2f, t: f32) -> f32 {
	let ph = t * u.rate;
	let q = p * u.scale + vec2f(u.seed, u.seed * 0.7);
	if (u.style < 0.5) {
		let w = vec2f(fbm3(q * 0.8 + vec2f(ph, 0.0)), fbm3(q * 0.8 + vec2f(5.2, 1.3 - ph))) - 0.5;
		let r = q + u.warp * 2.0 * w;
		return 0.5 + 0.5 * sin(6.2831853 * (fbm3(r) * 2.6 + ph * 0.5));
	}
	let w = vec2f(fbm3(vec2f(q.x * 0.5 + ph, q.y * 0.3)), 0.0) - 0.5;
	let y = q.y * 2.2 + u.warp * 1.6 * (fbm3(vec2f(q.x * 0.7 - ph * 0.6, q.y * 0.6)) - 0.5) + w.x;
	let ridge = 0.5 + 0.5 * sin(6.2831853 * y + 2.0 * sin(q.x * 1.3 + ph * 2.0));
	let sky = smoothstep(u.level - 0.25, u.level + 0.1, p.y);
	return ridge * sky;
}
// Where on the colour ramp a point is, 0-1 and round.
fn foldHue(p: vec2f, t: f32) -> f32 {
	return fract(gnoise(p * u.hueRate * 1.7 + vec2f(u.seed * 1.3 + t * u.rate * 0.6, u.seed)) * 1.4 + p.x * 0.18);
}
`;

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}
${WGSL_FOLDS}

// The colour (Oklab) at a place on the ramp.
fn rampAt(h: f32) -> vec3f {
	// deep, mid, hot, and round again to deep, so the hue drifts without a seam
	let x = h * 3.0;
	if (x < 1.0) { return mix(u.ramp[0], u.ramp[1], x); }
	if (x < 2.0) { return mix(u.ramp[1], u.ramp[2], x - 1.0); }
	return mix(u.ramp[2], u.ramp[0], x - 2.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let p = px / u.res.y;
	let e = 1.5 / u.res.y;
	let h = foldHeight(p, u.time);
	let hx = foldHeight(p + vec2f(e, 0.0), u.time);
	let hy = foldHeight(p + vec2f(0.0, e), u.time);
	// the surface's slope, in heights of the frame
	let n = normalize(vec3f((h - hx) / e * 0.06, (h - hy) / e * 0.06, 1.0));
	let L = normalize(vec3f(u.light, 0.9));
	let diff = clamp(dot(n, L), 0.0, 1.0);
	let spec = pow(clamp(dot(n, normalize(L + vec3f(0.0, 0.0, 1.0))), 0.0, 1.0), mix(8.0, 60.0, u.gloss)) * u.gloss;
	let body = smoothstep(0.08, 0.95, h);

	let hue = foldHue(p, u.time);
	let lab = mix(u.bg, rampAt(hue), body * (0.18 + 0.82 * diff));
	var col = fromOklab(lab);
	// an iridescent rim where a fold turns away, in the next colour round the ramp, and the glossy highlight on top
	let rim = pow(clamp(1.0 - n.z, 0.0, 1.0), 1.5) * 2.2;
	col += fromOklab(rampAt(fract(hue + 0.33))) * rim * body * 0.6;
	col += spec * mix(vec3f(1.0), fromOklab(rampAt(fract(hue + 0.66))), 0.4) * body * 1.3;

	let q = vec2f(p.x - 0.5 * u.res.x / u.res.y, 0.5 - p.y);
	col *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the folds on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {FluidFoldsConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function fluidFolds(el, config) {
	const o = foldSettings(config);
	/**
	 * A colour as the shader takes it.
	 *
	 * @param {string} c A CSS colour.
	 * @returns {[number, number, number]} It in Oklab.
	 */
	const lab = (c) => toOklab(parseColor(c));
	let ramp = foldColors(config).map(lab);
	const a = (o.light * Math.PI) / 180;
	const start = frameNow();

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				style: o.styleIndex,
				scale: o.scale,
				warp: o.warp,
				rate: o.rate,
				level: o.level,
				hueRate: o.hue,
				seed: o.seed,
				gloss: o.gloss,
				light: [Math.sin(a), Math.cos(a)],
				grain: o.grain,
				bg: lab(o.background),
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed), ramp });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = foldColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
