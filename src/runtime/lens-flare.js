/**
 * @module @arraypress/effects-astro/lens-flare
 *
 * An anamorphic lens flare, built the way the lens makes one rather than as a
 * sticker: a small hot source with its glow, the long thin horizontal streak a
 * cylindrical (anamorphic) element smears it into (blue from the coatings,
 * white at its core, falling off along its length), a fainter second streak,
 * a veil of scattered light round the source, and the ghosts: soft internal
 * reflections lying on the line from the source through the frame's centre
 * (on the far side too), each a tinted oval squeezed upright as anamorphic
 * ghosts are, brighter at the rim than the middle. The source drifts slowly as
 * if the light or the camera moved, and the ghosts travel the other way
 * through the centre, as real ones do. A faint flicker and grain.
 *
 * Every clock is in seconds and nothing is kept between frames; where the
 * source and the ghosts are, and how bright the streak is, are here in plain
 * JavaScript too (`flareSource`, `flareGhosts`, `streakAt`).
 *
 * Opaque: it paints its `background` (default near-black) everywhere.
 * Without WebGPU nothing is drawn; with prefers-reduced-motion it is one
 * still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toHex, mixOklab } from './color.js';
import { frameNow } from './loop.js';

/**
 * @typedef {object} LensFlareConfig
 * @property {string} [background='#030406'] The ground, painted everywhere.
 * @property {string} [streak='#4f8dff'] The streak's colour (the coating's): blue for the classic, amber or teal for others.
 * @property {string} [ghost='#ffb36b'] The ghosts' main tint; they also take the streak's and a green one.
 * @property {string} [haze] The ground's glow round the source; default the streak's, deep.
 * @property {[number, number]} [source=[0.24, 0.32]] Where the light is, 0–1 from the top left.
 * @property {number} [length=1.6] How long the streak reaches each way, in widths.
 * @property {number} [width=0.006] The streak's half-height, a share of the height.
 * @property {number} [power=1] How bright it all is.
 * @property {number} [ghosts=5] How many ghosts (0–6).
 * @property {number} [drift=0.06] How far the source wanders, a share of the height.
 * @property {number} [rate=0.05] How fast it wanders, cycles a second.
 * @property {number} [flicker=0.04] How much the source's brightness flickers.
 * @property {number} [grain=0.035] Fine grain; 0 for none.
 * @property {number} [seed=0] Where its wandering starts.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null] An area dimmed (see `quietUniform`).
 */

/** The settings' defaults, shared by the shader and the JS twin. */
export const FLARE_DEFAULTS = {
	background: '#030406',
	streak: '#4f8dff',
	ghost: '#ffb36b',
	source: /** @type {[number, number]} */ ([0.24, 0.32]),
	length: 1.6,
	width: 0.006,
	power: 1,
	ghosts: 5,
	drift: 0.06,
	rate: 0.05,
	flicker: 0.04,
	grain: 0.035,
	seed: 0,
};

/** The most ghosts the shader draws. */
export const MAX_GHOSTS = 6;

/** Each ghost: where it lies on the line from the source through the centre (0 the source, 1 the centre, 2 the mirror),
 * its radius (a share of the height), how bright, and which tint (0 the main, 1 the streak's, 2 green). */
const FLARE_GHOSTS = [
	[1.35, 0.05, 0.22, 0],
	[1.75, 0.11, 0.1, 1],
	[0.55, 0.022, 0.3, 2],
	[2.15, 0.17, 0.06, 0],
	[1.12, 0.012, 0.5, 1],
	[0.8, 0.07, 0.08, 0],
];

/**
 * The settings, filled with the defaults.
 *
 * @param {LensFlareConfig} config The settings.
 * @returns {typeof FLARE_DEFAULTS & { haze: string, speed: number }} The settings.
 */
function flareSettings(config) {
	const o = { ...FLARE_DEFAULTS, speed: 1, ...config };
	const haze = o.haze ?? toHex(mixOklab(parseColor(o.background), parseColor(o.streak), 0.55));
	return { ...o, haze };
}

/**
 * Where the source is at a time (the shader's), in heights from the top left.
 *
 * @param {LensFlareConfig} config The settings.
 * @param {number} aspect Width over height.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {[number, number]} The source.
 */
export function flareSource(config, aspect, time = 0) {
	const o = flareSettings(config);
	const ph = 2 * Math.PI * time * o.rate;
	return [o.source[0] * aspect + o.drift * Math.sin(ph + o.seed), o.source[1] + o.drift * 0.55 * Math.sin(ph * 0.71 + o.seed * 1.7)];
}

/**
 * Where the ghosts are at a time: on the line from the source through the centre.
 *
 * @param {LensFlareConfig} config The settings.
 * @param {number} aspect Width over height.
 * @param {number} [time=0] Seconds.
 * @returns {{ x: number, y: number, radius: number }[]} Each ghost's centre (heights) and radius.
 */
export function flareGhosts(config, aspect, time = 0) {
	const o = flareSettings(config);
	const [sx, sy] = flareSource(config, aspect, time);
	const ax = 0.5 * aspect - sx,
		ay = 0.5 - sy;
	return FLARE_GHOSTS.slice(0, Math.max(0, Math.min(MAX_GHOSTS, o.ghosts))).map(([t, radius]) => ({ x: sx + ax * t, y: sy + ay * t, radius }));
}

/**
 * How bright the streak is at a point, before the colours (the shader's `fall × thin`).
 *
 * @param {LensFlareConfig} config The settings.
 * @param {number} x Heights from the left.
 * @param {number} y Heights from the top.
 * @param {number} aspect Width over height.
 * @param {number} [time=0] Seconds.
 * @returns {number} 0–1.
 */
export function streakAt(config, x, y, aspect, time = 0) {
	const o = flareSettings(config);
	const [sx, sy] = flareSource(config, aspect, time);
	const along = Math.abs(x - sx) / (o.length * aspect);
	const t = Math.min(1, Math.max(0, (1 - along) / 0.85));
	const fall = (1 / (1 + along * along * 7)) * t * t * (3 - 2 * t);
	return fall * Math.exp(-Math.abs(y - sy) / o.width);
}

/**
 * A CSS `background` that stands in for the flare before the shader starts
 * and without WebGPU: the source's glow, the streak as a thin horizontal band,
 * the ground.
 *
 * @param {LensFlareConfig} config The settings.
 * @returns {string} The CSS background.
 */
export function flareStill(config) {
	const o = flareSettings(config);
	const [x, y] = o.source.map((v) => Math.round(v * 100));
	const streak = toHex(parseColor(o.streak));
	const band = `linear-gradient(180deg, transparent ${y - 1.2}%, ${streak}66 ${y - 0.4}%, #ffffffcc ${y}%, ${streak}66 ${y + 0.4}%, transparent ${y + 1.2}%)`;
	const glow = `radial-gradient(circle at ${x}% ${y}%, #ffffff 0, ${streak}aa 1.5%, ${o.haze} 12%, transparent 45%)`;
	return [glow, band, o.background].join(', ');
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	bg: 'vec3f',
	streak: 'vec3f',
	haze: 'vec3f',
	tint: 'array<vec3f, 3>',
	src: 'vec2f',
	len: 'f32',
	width: 'f32',
	power: 'f32',
	ghosts: 'f32',
	drift: 'f32',
	rate: 'f32',
	flicker: 'f32',
	grain: 'f32',
	seed: 'f32',
	ghost: `array<vec4f, ${MAX_GHOSTS}>`,
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_QUIET}
${WGSL_HASH33}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let p = px / u.res.y;                 // heights from the top left
	let mid = vec2f(0.5 * aspect, 0.5);
	let ph = 6.2831853 * u.time * u.rate;
	let s = u.src + u.drift * vec2f(sin(ph + u.seed), 0.55 * sin(ph * 0.71 + u.seed * 1.7));
	let flick = 1.0 + u.flicker * (sin(u.time * 7.3 + u.seed) * 0.6 + sin(u.time * 12.9) * 0.4);
	let pw = u.power * flick;
	let d = p - s;

	var col = u.bg;
	// the veil: light scattered in the glass, wide and dim round the source
	let veil = exp(-dot(d, d) * 6.0) * 0.22 + exp(-length(d) * 3.2) * 0.12;
	col += u.haze * veil * pw;

	// the streak: thin and long; its core whiter, its body the coating's colour, falling off along its length
	let along = abs(d.x) / (u.len * aspect);
	let fall = 1.0 / (1.0 + along * along * 7.0) * (1.0 - smoothstep(0.15, 1.0, along));
	let thin = exp(-abs(d.y) / u.width);
	let body = exp(-abs(d.y) / (u.width * 3.5));
	col += u.streak * (body * 0.55 + thin * 0.8) * fall * pw;
	col += vec3f(1.0) * thin * fall * fall * 0.9 * pw;
	// a second, fainter streak just off the first (the lens's other elements)
	let th2 = exp(-abs(d.y - u.width * 9.0) / (u.width * 1.2));
	col += u.streak * th2 * fall * 0.18 * pw;

	// the source: a small hot core and its glow
	let r = length(d);
	col += vec3f(1.0, 0.97, 0.92) * (exp(-r * r / 0.00012) * 1.6 + exp(-r * r / 0.0018) * 0.55) * pw;
	col += u.streak * exp(-r * r / 0.012) * 0.35 * pw;

	// the ghosts: on the line through the centre, squeezed upright, brighter at the rim, a little chromatic
	let axis = mid - s;
	for (var i = 0; i < ${MAX_GHOSTS}; i++) {
		if (f32(i) >= u.ghosts) { break; }
		let g = u.ghost[i];
		let c = s + axis * g.x;
		let q = (p - c) / vec2f(0.78, 1.0);
		let rr = length(q) / g.y;
		let tint = u.tint[i32(g.w)];
		let disc = 1.0 - smoothstep(0.82, 1.0, rr);
		let rim = smoothstep(0.7, 0.97, rr) * (1.0 - smoothstep(0.97, 1.06, rr));
		// red reaches a hair further than blue, as in a real ghost's edge
		let fringe = (1.0 - smoothstep(0.99, 1.06, rr)) - (1.0 - smoothstep(0.93, 1.0, rr));
		col += tint * (disc * 0.5 + rim * 0.45) * g.z * pw;
		col += vec3f(0.45, 0.08, -0.15) * fringe * g.z * 0.3 * pw;
	}

	let qc = vec2f(p.x - 0.5 * aspect, 0.5 - p.y);
	col = mix(u.bg, col, mix(1.0 - u.quiet.w, 1.0, quietOpen(qc, u.quiet)));
	// a soft filmic shoulder, so the hot parts burn to white rather than clip
	col = 1.0 - exp(-col * 1.25);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the flare on an element: a canvas inside it (its first).
 *
 * @param {HTMLElement} el The element.
 * @param {LensFlareConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lensFlare(el, config) {
	const o = flareSettings(config);
	const start = frameNow();

	const { stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				bg: parseColor(o.background),
				streak: parseColor(o.streak),
				haze: parseColor(o.haze),
				tint: [parseColor(o.ghost), parseColor(o.streak), [0.35, 0.95, 0.6]],
				len: o.length,
				width: o.width,
				power: o.power,
				ghosts: Math.min(MAX_GHOSTS, Math.max(0, o.ghosts)),
				drift: o.drift,
				rate: o.rate,
				flicker: o.flicker,
				grain: o.grain,
				seed: o.seed,
				ghost: FLARE_GHOSTS,
			});
		},
		resize({ set }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			set({ src: [o.source[0] * (w / h), o.source[1]], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed) });
		},
	});
	return stop;
}
