/**
 * @module @arraypress/effects-astro/light-dome
 *
 * A dome of small lights at dusk: thousands of them in one long spiral over a
 * half sphere that stands on the foot of the canvas, turning slowly under a
 * sky with a few stars. You see through it, so its far side turns the other
 * way behind the near one, and at the rim, where you look along the surface,
 * the lights crowd into a bright arc with a glow off it.
 *
 * The lights are warm near the ground, where a glow lies (`horizon`), and
 * cool towards the top, with a few warm ones among them. Each twinkles on its own
 * beat, and now and then a slow band of brightness climbs the dome.
 *
 * The sky and the glows are one pass and the lights are soft dots added on it,
 * each placed, sized and coloured on the GPU, sized in CSS px. It repeats
 * exactly every `loop` seconds: a spiral of lights evenly spread is the same
 * again only after a whole turn, so it makes one. Opaque. Without WebGPU nothing is drawn;
 * with prefers-reduced-motion it is one still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { createPoints } from './points.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { withDefaults } from './settings.js';
import { isMobileGpu } from './device.js';
import { parseColor, toOklab, toHex, mixOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} LightDomeConfig
 * @property {string[]} [colors] Two CSS hex colours: the cool lights, and the warm ones and the glow on the ground. Default ice and peach.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`: its first and last.
 * @property {string} [background='#0a1738'] The sky.
 * @property {number} [lights=3600] Lights on the whole dome, both sides.
 * @property {number} [size=1.7] The nearest lights' width in CSS px.
 * @property {number} [radius=0.72] The dome's radius, a share of the canvas's height (never wider than `spread` of its width).
 * @property {number} [spread=0.86] The most of the canvas's width that radius may be: over 0.5 the rim runs off the sides.
 * @property {number} [ground=1.02] How far down the canvas the dome stands, 0 the top and 1 the foot of it: over 1 no ground shows.
 * @property {number} [tilt=8] How far above the ground the eye is, in degrees.
 * @property {number} [horizon=0.75] How bright the glow on the ground is, 0–1.
 * @property {number} [twinkle=0.6] How much the lights twinkle, 0–1.
 * @property {number} [stars=0.5] How many stars are in the sky, 0–1.
 * @property {number} [loop=60] Seconds for a whole turn, when it repeats exactly.
 * @property {number} [seed=0] Which lights are warm and how they twinkle, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults. */
export const DOME_DEFAULTS = {
	background: '#0a1738',
	lights: 3600,
	size: 1.7,
	radius: 0.72,
	spread: 0.86,
	ground: 1.02,
	tilt: 8,
	horizon: 0.75,
	twinkle: 0.6,
	stars: 0.5,
	loop: 60,
	seed: 0,
	speed: 1,
};

/** The default colours: ice, and peach. */
const DUSK = ['#9fc4ff', '#ffb98a'];
/** The turn from one light of the spiral to the next: the golden angle, which spreads them evenly. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** The longest turn a recording takes whole, in seconds; one of a slower dome is a part of it, its end faded into its start. */
const LONGEST = 30;
/** How far the eye is from the dome's middle, in its radii: near enough that the near side's lights are bigger. */
const EYE = 4.5;

/**
 * The settings, filled with the defaults and kept in range.
 *
 * @param {LightDomeConfig} config The settings.
 * @returns {typeof DOME_DEFAULTS & LightDomeConfig} The settings.
 */
function domeSettings(config) {
	const o = withDefaults(DOME_DEFAULTS, config);
	return { ...o, lights: Math.round(Math.min(20000, Math.max(50, o.lights))) };
}

/**
 * The lights' two colours.
 *
 * @param {LightDomeConfig} config The settings.
 * @returns {[string, string]} Cool and warm.
 */
export function domeColors(config) {
	const c = pickColors(config, DUSK);
	return [c[0], c[c.length - 1]];
}

/**
 * Where the lights are: one spiral from the top of a half sphere to its foot, evenly spread, four numbers each as
 * `createPoints` takes them.
 *
 * @param {number} count How many.
 * @param {number} [seed=0] The list of chances.
 * @returns {Float32Array} For each: the angle round the dome, its height 0–1, and two chances, 0–1.
 */
export function domeLights(count, seed = 0) {
	const out = new Float32Array(count * 4);
	for (let i = 0; i < count; i++) {
		const chance = Math.sin((i + 1) * 12.9898 + seed * 37.719) * 43758.5453;
		const other = Math.sin((i + 1) * 78.233 + seed * 11.135) * 24634.6345;
		out[i * 4] = (i * GOLDEN) % (2 * Math.PI);
		out[i * 4 + 1] = 1 - (i + 0.5) / count;
		out[i * 4 + 2] = chance - Math.floor(chance);
		out[i * 4 + 3] = other - Math.floor(other);
	}
	return out;
}

/**
 * The dome on a canvas.
 *
 * @param {LightDomeConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @returns {{ r: number, y: number }} Its radius, and how far under the middle it stands, in heights.
 */
export function domeIn(config, aspect) {
	const o = domeSettings(config);
	return { r: Math.max(0.05, Math.min(o.radius, o.spread * aspect)), y: o.ground - 0.5 };
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGPU: the rim's arc and the glow on the
 * ground, on the sky.
 *
 * @param {LightDomeConfig} config The settings.
 * @param {number} [aspect=0.8] The element's width over its height (a 4:5 card by default).
 * @returns {string} The CSS background.
 */
export function domeStill(config, aspect = 0.8) {
	const o = domeSettings(config);
	const [cool, warm] = domeColors(config).map((c) => toHex(parseColor(c)));
	const { r } = domeIn(config, aspect);
	const at = `50% ${Math.round(o.ground * 100)}%`;
	// the dome is round whatever the element's shape is
	const size = `${((r / aspect) * 100).toFixed(1)}% ${(r * 100).toFixed(1)}%`;
	const deep = toHex(mixOklab(parseColor(o.background), parseColor('#000000'), 0.45));
	const glow = Math.round(Math.min(1, Math.max(0, o.horizon)) * 150).toString(16).padStart(2, '0');
	return [
		`linear-gradient(transparent ${Math.round(o.ground * 100)}%, ${deep} ${Math.round(o.ground * 100)}%)`,
		`radial-gradient(ellipse ${size} at ${at}, ${warm}${glow} 0%, transparent 62%)`,
		`radial-gradient(ellipse ${size} at ${at}, ${cool}14 0%, ${cool}2e 78%, ${cool}8c 98%, ${cool}22 101%, transparent 122%)`,
		`linear-gradient(${deep}, ${o.background} 70%)`,
		o.background,
	].join(', ');
}

/** What the sky reads, as `u.name`. */
const SKY_UNIFORMS = {
	grain: 'f32', // which grain: twelve a second, the same ones each loop
	ratio: 'f32', // the canvas's pixels to a CSS px
	dome: 'vec2f', // its radius, and how far under the middle it stands, in heights
	horizon: 'f32',
	stars: 'f32',
	beat: 'f32', // the loop so far, in radians
	seed: 'f32',
	bg: 'vec3f', // these in Oklab
	cool: 'vec3f',
	warm: 'vec3f',
	quiet: 'vec4f',
};

/** The sky, a few stars, the light off the rim, and the glow on the ground. */
const SKY = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let h = u.res.y;
	let q = pos.xy / h - vec2f(0.5 * u.res.x / h, 0.5);
	let v = q - vec2f(0.0, u.dome.y);
	let d = length(v) / u.dome.x;
	// night above, the sky's own colour low down
	var lab = u.bg * vec3f(mix(0.62, 1.12, smoothstep(-0.5, u.dome.y, q.y)), 1.0, 1.0);
	// stars, each in a square of its own
	let cell = pos.xy / u.ratio / 13.0;
	let chance = hash33(vec3f(floor(cell), 5.0 + u.seed));
	let star = step(1.0 - 0.16 * u.stars, chance.x) * (1.0 - smoothstep(0.25, 1.0, length((fract(cell) - 0.2 - 0.6 * chance.yz) * 13.0)));
	lab.x += star * (0.2 + 0.35 * chance.y) * (0.8 + 0.2 * sin(u.beat * floor(3.0 + chance.z * 9.0) + chance.x * 40.0)) * step(q.y, u.dome.y) * smoothstep(0.98, 1.1, d);
	var col = oklabToLinear(fromOklab(lab));
	let cool = oklabToLinear(fromOklab(u.cool));
	let warm = oklabToLinear(fromOklab(u.warm));
	// above the ground, the air in the dome and the light off its rim; the rim is brightest a little in from its edge
	let out = max(0.0, d - 1.0);
	let inside = 1.0 - smoothstep(0.985, 1.0, d);
	var air = cool * ((0.008 + 0.03 * pow(min(d, 1.0), 3.0) + 0.1 * pow(min(d, 1.0), 16.0)) * inside + (0.12 * exp(-out * 15.0) + 0.035 * exp(-out * 4.0)) * (1.0 - inside));
	air += warm * u.horizon * (0.42 * exp(-dot(v, v) / (u.dome.x * u.dome.x * 0.07)) + 0.1 * exp(-abs(v.y) / (u.dome.x * 0.16)) * inside);
	let land = smoothstep(-0.5 / h, 0.5 / h, v.y);
	col += air * (1.0 - land);
	// the ground is dark, and takes a little of the light back
	let wet = exp(-max(v.y, 0.0) / 0.03) * (1.0 - smoothstep(0.6, 1.05, abs(v.x) / u.dome.x));
	col = mix(col, oklabToLinear(fromOklab(u.bg * vec3f(0.5, 0.8, 0.8))) + (warm * u.horizon * 0.2 + cool * 0.06) * wet, land);
	var srgb = oklabToSrgb(col);
	// (the grain hides the bands a slow dark gradient shows)
	srgb += (hash33(vec3f(floor(pos.xy), u.grain)).x - 0.5) * 0.022;
	srgb *= mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, -q.y), u.quiet));
	return vec4f(clamp(srgb, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/** What the lights read, as `u.name` (`res` is the points' own). */
const LIGHT_UNIFORMS = {
	dome: 'vec2f',
	turn: 'f32', // how far round the dome has turned, in radians: the loop so far
	tilt: 'vec2f', // the eye's height above the ground: its cosine and sine
	size: 'f32', // the nearest light, in the canvas's own pixels
	twinkle: 'f32',
	cool: 'vec3f', // in sRGB
	warm: 'vec3f',
	quiet: 'vec4f',
};

/** A light: its angle round the dome, its height, and two chances. */
const LIGHT = `
${WGSL_QUIET}
fn particle(p: vec4f) -> Particle {
	let a = p.x + u.turn;
	let ring = sqrt(max(0.0, 1.0 - p.y * p.y));
	// x right, y up, z toward the eye, in radii; then tipped as the eye looks down a little
	let flat = vec3f(ring * sin(a), p.y, ring * cos(a));
	let v = vec3f(flat.x, flat.y * u.tilt.x - flat.z * u.tilt.y, flat.y * u.tilt.y + flat.z * u.tilt.x);
	let near = ${EYE} / (${EYE} - v.z);
	// the rim is where the sky's is: the nearer side is only a touch bigger
	let q = vec2f(v.x, -v.y) * u.dome.x * mix(1.0, near, 0.35) + vec2f(0.0, u.dome.y);
	// whole beats, so they come round with the turn
	let beat = sin(u.turn * floor(6.0 + p.z * 16.0) + p.w * 40.0);
	let band = pow(max(0.0, cos((p.y * 0.5 - fract(u.turn * 3.0 / 6.2831853)) * 6.2831853)), 24.0);
	let front = smoothstep(-0.5, 0.6, v.z);
	let bright = (1.0 - u.twinkle * (0.35 + 0.35 * beat)) * mix(0.2, 0.85, front) * (0.45 + 0.75 * p.z * p.z) * (1.0 + 0.8 * band);
	// warm by the ground, and a few warm ones all the way up
	let warm = clamp(1.0 - smoothstep(0.02, 0.5, p.y) + step(0.82, p.w) * 0.8, 0.0, 1.0);
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, -q.y), u.quiet));
	// (one that has gone under the ground at the back is not drawn)
	let up = step(q.y, u.dome.y + 0.004);
	let size = u.size * mix(0.7, 1.0, front) * (0.65 + 0.7 * p.z * p.z) * (1.0 + 0.25 * band);
	return Particle(vec4f(q.x * 2.0 * u.res.y / u.res.x, -q.y * 2.0, 0.0, 1.0), size * 1.6 * up, mix(u.cool, u.warm, warm), bright * open * up);
}
`;

/**
 * Lights the dome in an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {LightDomeConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightDome(el, config) {
	const o = domeSettings(config);
	const start = frameNow();
	const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));
	let [cool, warm] = domeColors(config).map(parseColor);
	// a phone's dome has fewer lights, a little bigger
	const fewer = isMobileGpu() ? 0.6 : 1;
	const lights = domeLights(Math.round(o.lights * fewer), o.seed);
	/** @type {import('./points.js').Points | undefined} */
	let points;

	const { stage, stop } = createStage(el, {
		shader: SKY,
		uniforms: SKY_UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // a slow turn: every other frame of a 60 Hz screen is as smooth to the eye
		async setup({ gpu, set, keep }) {
			set({ horizon: clamp01(o.horizon), stars: clamp01(o.stars), seed: o.seed, bg: toOklab(parseColor(o.background)) });
			const tilt = (o.tilt * Math.PI) / 180;
			points = keep(await createPoints(gpu, { code: LIGHT, uniforms: LIGHT_UNIFORMS }));
			points.set({ tilt: [Math.cos(tilt), Math.sin(tilt)], twinkle: clamp01(o.twinkle) });
			points.upload(lights);
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			const ratio = canvas.width / Math.max(1, el.clientWidth);
			const { r, y } = domeIn(o, aspect);
			const quiet = quietUniform(config.quiet, aspect);
			set({ ratio, dome: [r, y], quiet });
			points?.set({ res: [canvas.width, canvas.height], dome: [r, y], size: (o.size * ratio) / Math.sqrt(fewer), quiet });
		},
		frame({ set }, now) {
			const time = ((now - start) / 1000) * Math.max(0, o.speed);
			const part = (time / Math.max(0.1, o.loop)) % 1;
			const beat = 2 * Math.PI * part;
			set({ grain: Math.round(part * o.loop * 12) % Math.round(o.loop * 12), beat, cool: toOklab(cool), warm: toOklab(warm) });
			points?.set({ turn: beat, cool, warm });
		},
		after(_, now, dt, render) {
			points?.draw(render);
		},
	});
	if (!stage) return stop;
	// it repeats exactly, and a recording takes one whole cycle (./export/field-video.js), unless that is too long to keep
	const cycle = Math.max(0.1, o.loop) / o.speed;
	if (!stage.still && cycle <= LONGEST) el.dataset.effectCycle = String(cycle);

	const unwatch = watchColors(el, (next) => {
		[cool, warm] = domeColors({ colors: next.colors }).map(parseColor);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		delete el.dataset.effectCycle;
	};
}
