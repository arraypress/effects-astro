/**
 * @module @arraypress/effects-astro/ribbed-wave
 *
 * Lit ribs: a surface of parallel ridges, like ribbed glass, corrugated
 * satin or a stack of thin fins, bent in one slow wave (`wave`) or fanned
 * round a point that may sit off the canvas, curling as they go out (`fan`).
 * A raking light picks out each ridge's crest and leaves its grooves in
 * shade, so the bends show as bands of light and dark running across the
 * ridges; the wave travels slowly along them and the light swings a little.
 * Ridges are round (`round`, a half cylinder) or fins (`fin`: a long face
 * rising, a short steep one falling back).
 *
 * Colour comes from a ramp in Oklab: the ground in the deepest shade, then a
 * deep, a mid and a hot colour as the light grows, and a glint toward white
 * on the crests (`gloss`). Each pixel takes three samples across a ridge, and
 * ridges finer than a few pixels fade to their average, so the ribs never
 * shimmer into a moiré of their own.
 *
 * Every clock is in seconds and nothing is kept between frames; the ridges
 * and the light are here in plain JavaScript too (`ridgeAt`, `lightAt`).
 * Opaque: it paints its `background` everywhere. Without WebGL nothing is
 * drawn; with prefers-reduced-motion it is one still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { GLSL_HASH33 } from './hash-noise.js';
import { GLSL_OKLAB, parseColor, toOklab, toHex, mixOklab } from './color.js';
import { GLSL_QUIET, quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';

/**
 * @typedef {'wave' | 'fan'} RibMode
 * @typedef {'round' | 'fin'} RibProfile
 *
 * @typedef {object} RibbedWaveConfig
 * @property {string[]} [colors] Three CSS hex colours, from shade to light: deep, mid and hot. Default copper.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#0a0605'] The ground, the deepest shade.
 * @property {RibMode} [mode='wave'] Parallel ridges bent in a wave, or a fan of ridges round a point.
 * @property {RibProfile} [profile='round'] Each ridge's section: a half cylinder, or a fin.
 * @property {number} [ridges=28] Ridges across the height (`wave`), or round a whole turn (`fan`, made whole).
 * @property {number} [angle=-30] The ridges' direction in degrees (`wave`): 0 runs them across, 90 down.
 * @property {number} [amplitude=0.12] How far the wave bends them, a share of the height (`fan`: how much they ripple).
 * @property {number} [waves=1.1] Wave cycles along a ridge, a height's length of it (`fan`: ripples out per height).
 * @property {number} [twist=1.4] How far a fan's ridges curl as they go out, turns per height; 0 for straight spokes.
 * @property {[number, number]} [centre=[1.1, 1.05]] A fan's centre, 0–1 from the top left; outside the canvas is fine.
 * @property {number} [light=-50] Where the light comes from, in degrees: 0 from the right, 90 from below.
 * @property {number} [height=0.4] How high the light stands, 0–1: low rakes across the ridges, high lights them flat.
 * @property {number} [gloss=0.7] The glint on the crests, 0–1.
 * @property {number} [depth=0.65] How dark the grooves are, 0–1.
 * @property {number} [rate=0.06] How fast the wave travels, cycles a second.
 * @property {number} [grain=0.035] Fine grain over all of it; 0 for none.
 * @property {number} [seed=0] Where the wave starts, so two canvases differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The modes and profiles, in the order the shader numbers them. */
export const RIB_MODES = /** @type {const} */ (['wave', 'fan']);
export const RIB_PROFILES = /** @type {const} */ (['round', 'fin']);

/** The settings' defaults, shared by the shader and the JS twin. */
export const RIB_DEFAULTS = {
	background: '#0a0605',
	mode: /** @type {RibMode} */ ('wave'),
	profile: /** @type {RibProfile} */ ('round'),
	ridges: 28,
	angle: -30,
	amplitude: 0.12,
	waves: 1.1,
	twist: 1.4,
	centre: /** @type {[number, number]} */ ([1.1, 1.05]),
	light: -50,
	height: 0.4,
	gloss: 0.7,
	depth: 0.65,
	rate: 0.06,
	grain: 0.035,
	seed: 0,
};

/** The default colours: copper. */
const COPPER = ['#4a1a0c', '#c2643a', '#ffd2a8'];

/** How far the second wave's ridges lean across (it must stay under 1 / (0.45 × amplitude) so ridges never cross). */
export const RIB_CROSS = 2.1;
/** How far the light swings either way, in radians. */
const SWING = 0.3;

/**
 * GLSL: `ridge(q, t, u, g, tilt)`, the ridge coordinate at a point (heights from the middle, y down), its gradient,
 * and the slow tilt the wave gives the whole surface. `ridgeAt` below is the same in JavaScript.
 */
const GLSL_RIDGE = `
uniform float uMode;
uniform float uRidges;
uniform vec2 uDir;
uniform float uAmp;
uniform float uWaves;
uniform float uTwist;
uniform vec2 uCentre;
uniform float uRate;
uniform float uSeed;
void ridge(vec2 q, float t, out float u, out vec2 g, out vec2 tilt) {
	float ph = 6.2831853 * uRate * t + uSeed;
	float k = 6.2831853 * uWaves;
	if (uMode < 0.5) {
		vec2 nrm = vec2(-uDir.y, uDir.x);
		float a = dot(q, uDir);
		float c = dot(q, nrm);
		float a2 = k * 0.57 * a + ${RIB_CROSS.toFixed(2)} * c - ph * 0.7 + uSeed * 1.7;
		float d = uAmp * (sin(k * a + ph) + 0.45 * sin(a2));
		float da = uAmp * (k * cos(k * a + ph) + 0.45 * k * 0.57 * cos(a2));
		float dc = uAmp * 0.45 * ${RIB_CROSS.toFixed(2)} * cos(a2);
		u = (c + d) * uRidges;
		g = (uDir * da + nrm * (1.0 + dc)) * uRidges;
		tilt = -(uDir * da + nrm * dc) * 0.35;
		return;
	}
	vec2 v = q - uCentre;
	float r = max(length(v), 1e-4);
	float n = uRidges / 6.2831853;
	float w = uAmp * sin(k * r - ph);
	float dw = uAmp * k * cos(k * r - ph);
	u = (atan(v.y, v.x) + 6.2831853 * uTwist * r + w) * n;
	g = (vec2(-v.y, v.x) / (r * r) + (6.2831853 * uTwist + dw) * v / r) * n;
	tilt = -dw * (v / r) * 0.35;
}
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uProfile;
uniform vec3 uLight;
uniform float uGloss;
uniform float uDepth;
uniform float uGrain;
uniform vec3 uBg;
uniform vec3 uRamp[3];
${GLSL_OKLAB}
${GLSL_QUIET}
${GLSL_HASH33}
${GLSL_RIDGE}

// How lit a ridge is at ridge coordinate u (its section from the fraction), and the glint on it.
float shade(float u, vec2 dir, vec2 tilt, out float spec) {
	float s = fract(u) * 2.0 - 1.0;
	vec3 n;
	float occ;
	if (uProfile < 0.5) {
		float sc = clamp(s, -0.985, 0.985);
		float z = sqrt(1.0 - sc * sc);
		n = vec3(dir * sc, z);
		occ = mix(1.0 - uDepth, 1.0, sqrt(z));
	} else {
		// a fin: a long face rising across the ridge, a short steep one falling back
		float f = (s + 1.0) * 0.5;
		float back = smoothstep(0.76, 0.84, f);
		n = normalize(mix(vec3(-dir * 0.55, 1.0), vec3(dir * 2.2, 1.0), back));
		occ = mix(mix(1.0 - uDepth, 1.0, smoothstep(0.0, 0.8, f)), 1.0 - uDepth * 0.6, back);
	}
	n = normalize(n + vec3(tilt, 0.0));
	float diff = max(dot(n, uLight), 0.0);
	vec3 h = normalize(uLight + vec3(0.0, 0.0, 1.0));
	spec = pow(max(dot(n, h), 0.0), 28.0) * occ;
	return (0.06 + 0.94 * diff) * occ;
}

void main() {
	vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
	float aspect = uRes.x / uRes.y;
	vec2 q = px / uRes.y - vec2(0.5 * aspect, 0.5);
	float u;
	vec2 g;
	vec2 tilt;
	ridge(q, uTime, u, g, tilt);
	float gl = max(length(g), 1e-4);
	vec2 dir = g / gl;
	// ridges a pixel: three samples across it, and past a third of a ridge a pixel, the average
	float fw = gl / uRes.y;
	float s0;
	float s1;
	float s2;
	float i = (shade(u - fw * 0.33, dir, tilt, s0) + shade(u, dir, tilt, s1) + shade(u + fw * 0.33, dir, tilt, s2)) / 3.0;
	float sp = (s0 + s1 + s2) / 3.0;
	float even = smoothstep(0.25, 0.6, fw);
	i = mix(i, 0.4 * (0.06 + 0.94 * max(uLight.z, 0.0)) * (1.0 - uDepth * 0.4), even);
	sp *= 1.0 - even;

	// the light pools on the side it comes from
	vec2 toward = normalize(uLight.xy + vec2(1e-4));
	i *= 0.5 + 0.75 * smoothstep(-0.85, 0.7, dot(q, toward));
	float open = mix(1.0 - uQuiet.w, 1.0, quietOpen(vec2(q.x, -q.y)));
	i *= open;
	sp *= open;

	vec3 lab = mix(uBg, uRamp[0], smoothstep(0.0, 0.3, i));
	lab = mix(lab, uRamp[1], smoothstep(0.25, 0.65, i));
	lab = mix(lab, uRamp[2], smoothstep(0.6, 1.05, i));
	vec3 glint = vec3(min(1.0, uRamp[2].x + 0.12), uRamp[2].yz * 0.5);
	lab = mix(lab, glint, clamp(sp * uGloss, 0.0, 1.0));
	vec3 col = fromOklab(lab);
	col += (hash33(vec3(px, floor(uTime * 24.0))).x - 0.5) * uGrain;
	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * The settings, filled with the defaults, with the mode's and profile's numbers and a fan's whole count.
 *
 * @param {RibbedWaveConfig} config The settings.
 * @returns {typeof RIB_DEFAULTS & { modeIndex: number, profileIndex: number, count: number, speed: number }} The settings.
 */
export function ribSettings(config) {
	const o = { ...RIB_DEFAULTS, speed: 1, ...config };
	const modeIndex = Math.max(0, RIB_MODES.indexOf(o.mode));
	// a fan's ridges must close up round the turn: a whole number of them
	const count = modeIndex === 1 ? Math.max(3, Math.round(o.ridges)) : Math.max(1, o.ridges);
	return { ...o, modeIndex, profileIndex: Math.max(0, RIB_PROFILES.indexOf(o.profile)), count };
}

/**
 * The ridge coordinate at a point and its gradient (the shader's `ridge`): a ridge runs between each whole number.
 *
 * @param {RibbedWaveConfig} config The settings.
 * @param {number} x Heights from the middle, rightward.
 * @param {number} y Heights from the middle, downward.
 * @param {number} aspect Width over height (a fan's centre is a share of each).
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {{ u: number, gx: number, gy: number }} The coordinate and its gradient, per height.
 */
export function ridgeAt(config, x, y, aspect, time = 0) {
	const o = ribSettings(config);
	const ph = 2 * Math.PI * o.rate * time + o.seed;
	const k = 2 * Math.PI * o.waves;
	if (o.modeIndex === 0) {
		const r = (o.angle * Math.PI) / 180;
		const dir = [Math.cos(r), Math.sin(r)];
		const nrm = [-dir[1], dir[0]];
		const a = x * dir[0] + y * dir[1];
		const c = x * nrm[0] + y * nrm[1];
		const a2 = k * 0.57 * a + RIB_CROSS * c - ph * 0.7 + o.seed * 1.7;
		const d = o.amplitude * (Math.sin(k * a + ph) + 0.45 * Math.sin(a2));
		const da = o.amplitude * (k * Math.cos(k * a + ph) + 0.45 * k * 0.57 * Math.cos(a2));
		const dc = o.amplitude * 0.45 * RIB_CROSS * Math.cos(a2);
		return {
			u: (c + d) * o.count,
			gx: (dir[0] * da + nrm[0] * (1 + dc)) * o.count,
			gy: (dir[1] * da + nrm[1] * (1 + dc)) * o.count,
		};
	}
	const vx = x - (o.centre[0] - 0.5) * aspect;
	const vy = y - (o.centre[1] - 0.5);
	const r = Math.max(Math.hypot(vx, vy), 1e-4);
	const n = o.count / (2 * Math.PI);
	const w = o.amplitude * Math.sin(k * r - ph);
	const dw = o.amplitude * k * Math.cos(k * r - ph);
	const turn = 2 * Math.PI * o.twist + dw;
	return {
		u: (Math.atan2(vy, vx) + 2 * Math.PI * o.twist * r + w) * n,
		gx: (-vy / (r * r) + (turn * vx) / r) * n,
		gy: (vx / (r * r) + (turn * vy) / r) * n,
	};
}

/**
 * Where the light comes from at a time: a unit vector (x right, y down, z toward the viewer), swinging slowly about
 * `light` at `height`.
 *
 * @param {RibbedWaveConfig} config The settings.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {[number, number, number]} The light's direction.
 */
export function lightAt(config, time = 0) {
	const o = ribSettings(config);
	const ph = 2 * Math.PI * o.rate * time + o.seed;
	const a = (o.light * Math.PI) / 180 + SWING * Math.sin(ph * 0.5);
	const el = 0.12 + Math.min(1, Math.max(0, o.height)) * 1.2;
	return [Math.cos(a) * Math.cos(el), Math.sin(a) * Math.cos(el), Math.sin(el)];
}

/**
 * The ridges' three colours as the shader takes them (fewer repeat).
 *
 * @param {RibbedWaveConfig} config The settings.
 * @returns {[string, string, string]} Deep, mid and hot.
 */
export function ribColors(config) {
	const c = pickColors(config, COPPER);
	return [c[0], c[Math.min(1, c.length - 1)], c[c.length - 1]];
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGL: the ridges as stripes (parallel, or
 * a conic fan round the centre) over a pool of light on the side it comes from.
 *
 * @param {RibbedWaveConfig} config The settings (`colors`/`palette`, `background`, `mode`, `ridges`, `angle`, `centre`, `light`).
 * @returns {string} The CSS background.
 */
export function ribbedStill(config) {
	const o = ribSettings(config);
	const [deep, mid, hot] = ribColors(config).map((c) => toHex(parseColor(c)));
	const ground = o.background;
	const shade = toHex(mixOklab(parseColor(ground), parseColor(deep), 0.6));
	const la = (o.light * Math.PI) / 180;
	const at = `${Math.round(50 + Math.cos(la) * 45)}% ${Math.round(50 + Math.sin(la) * 45)}%`;
	const pool = `radial-gradient(ellipse at ${at}, ${hot} 0%, ${mid} 25%, ${deep} 55%, ${ground} 85%)`;
	if (o.modeIndex === 1) {
		const turn = 360 / o.count;
		const ribs = `repeating-conic-gradient(from 0deg at ${Math.round(o.centre[0] * 100)}% ${Math.round(o.centre[1] * 100)}%, rgba(255,255,255,0.16) 0deg, transparent ${(turn * 0.35).toFixed(2)}deg, rgba(0,0,0,0.45) ${(turn * 0.85).toFixed(2)}deg, ${shade} ${turn.toFixed(2)}deg)`;
		return [ribs, pool, ground].join(', ');
	}
	const step = 100 / o.count;
	const ribs = `repeating-linear-gradient(${Math.round(o.angle + 90)}deg, rgba(255,255,255,0.16) 0, transparent ${(step * 0.4).toFixed(2)}%, rgba(0,0,0,0.45) ${(step * 0.85).toFixed(2)}%, ${shade} ${step.toFixed(2)}%)`;
	return [ribs, pool, ground].join(', ');
}

/**
 * Starts the ribs on an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {RibbedWaveConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ribbedWave(el, config) {
	const o = ribSettings(config);
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let ramp = ribColors(config).map(lab);
	const ground = lab(o.background);
	const start = frameNow();
	const r = (o.angle * Math.PI) / 180;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // a slow wave: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ gl, uniform }) {
			gl.uniform1f(uniform('uMode'), o.modeIndex);
			gl.uniform1f(uniform('uProfile'), o.profileIndex);
			gl.uniform1f(uniform('uRidges'), o.count);
			gl.uniform2f(uniform('uDir'), Math.cos(r), Math.sin(r));
			gl.uniform1f(uniform('uAmp'), o.amplitude);
			gl.uniform1f(uniform('uWaves'), o.waves);
			gl.uniform1f(uniform('uTwist'), o.twist);
			gl.uniform1f(uniform('uRate'), o.rate);
			gl.uniform1f(uniform('uSeed'), o.seed);
			gl.uniform1f(uniform('uGloss'), Math.min(1, Math.max(0, o.gloss)));
			gl.uniform1f(uniform('uDepth'), Math.min(1, Math.max(0, o.depth)));
			gl.uniform1f(uniform('uGrain'), o.grain);
			gl.uniform3f(uniform('uBg'), ground[0], ground[1], ground[2]);
		},
		resize({ gl, uniform }) {
			const aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			gl.uniform2f(uniform('uCentre'), (o.centre[0] - 0.5) * aspect, o.centre[1] - 0.5);
			gl.uniform4f(uniform('uQuiet'), ...quietUniform(config.quiet, aspect));
		},
		uniforms({ gl, uniform }, now) {
			const t = ((now - start) / 1000) * Math.max(0, o.speed);
			gl.uniform1f(uniform('uTime'), t);
			gl.uniform3f(uniform('uLight'), ...lightAt(o, t));
			gl.uniform3fv(uniform('uRamp[0]'), new Float32Array(ramp.flat()));
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		ramp = ribColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
