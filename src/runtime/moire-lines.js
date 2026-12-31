/**
 * @module @arraypress/effects-astro/moire-lines
 *
 * Fine strings fanned and crossing: two or three fans of hairlines, each
 * spreading from a point that may sit off the canvas and curling a little as
 * it goes, laid across one another. Where two fans cross, their lines fall
 * now together and now apart, and the moiré between them shows as broad
 * soft bands; the fans turn very slowly, opposite ways, so the bands sweep
 * and shimmer while the lines themselves barely move. Each fan is brightest
 * along its middle and fades out at its edges.
 *
 * Lines are drawn a set width in CSS pixels at any resolution, antialiased;
 * where a fan's lines come closer than a couple of pixels (near its point)
 * they blend to their average instead of breaking into noise. Colour is mixed
 * in Oklab: the ground, each fan's colour over it, and a hot colour where the
 * fans' lines meet.
 *
 * Every clock is in seconds and nothing is kept between frames; the fans are
 * here in plain JavaScript too (`fanAt`). Opaque: it paints its `background`
 * everywhere. Without WebGL nothing is drawn; with prefers-reduced-motion it
 * is one still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { GLSL_HASH33 } from './hash-noise.js';
import { GLSL_OKLAB, parseColor, toOklab, toHex } from './color.js';
import { GLSL_QUIET, quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';

/**
 * @typedef {object} MoireFan
 * @property {[number, number]} at Where the fan spreads from, 0–1 from the top left; outside the canvas is fine.
 * @property {number} [aim] The direction of its middle line where it crosses the canvas's middle, in degrees (0 to the right, 90 down). Default straight at the middle.
 *
 * @typedef {object} MoireLinesConfig
 * @property {string[]} [colors] Three CSS hex colours: the first fan's lines, the second's (a third fan takes the first's), and where they meet. Default cobalt.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#04061a'] The ground.
 * @property {MoireFan[]} [fans] Two or three fans. Default two from below on the left, a little apart, crossing at a slant in the middle (where the moiré is).
 * @property {number} [lines=90] Lines in each fan.
 * @property {number} [spread=70] Each fan's opening, in degrees.
 * @property {number} [width=1.2] The lines' width in CSS pixels.
 * @property {number} [bend=0.35] How far the lines curl as they go out, radians per height either side of the middle; 0 for straight.
 * @property {number} [drift=3] How far each fan sways either side of its aim, opposite ways, in degrees.
 * @property {number} [loop=20] Seconds for one sway there and back: it repeats exactly.
 * @property {number} [glow=0.4] How much brighter each fan is along its middle than at its edges, 0–1.
 * @property {number} [fade=0.5] How far the lines fade toward their ends, away from the canvas's middle, 0–1.
 * @property {number} [grain=0.03] Fine grain over all of it; 0 for none.
 * @property {number} [seed=0] Where in its sway each fan starts, so two canvases differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The default fans: two from below on the left, a little apart, so they cross at a slant in the middle. */
const FANS = [{ at: /** @type {[number, number]} */ ([-0.5, 1.3]) }, { at: /** @type {[number, number]} */ ([-0.15, 1.7]) }];

/** The settings' defaults, shared by the shader and the JS twin. */
export const MOIRE_DEFAULTS = {
	background: '#04061a',
	fans: FANS,
	lines: 90,
	spread: 70,
	width: 1.2,
	bend: 0.35,
	drift: 3,
	loop: 20,
	glow: 0.4,
	fade: 0.5,
	grain: 0.03,
	seed: 0,
};

/** The default colours: cobalt lines, a paler second fan, white where they meet. */
const COBALT = ['#5b7bff', '#a9b8ff', '#ffffff'];

/** The most fans the shader draws. */
export const MAX_FANS = 3;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uFans;
uniform vec2 uAt[${MAX_FANS}];
uniform float uTurn[${MAX_FANS}];
uniform float uReach[${MAX_FANS}];
uniform float uSpread;
uniform float uStep;
uniform float uWidth;
uniform float uBend;
uniform float uGlow;
uniform float uFade;
uniform float uGrain;
uniform vec3 uBg;
uniform vec3 uInk[3];
${GLSL_OKLAB}
${GLSL_QUIET}
${GLSL_HASH33}

// How much of a pixel a fan's lines cover (0–1), times how bright the fan is there.
float fan(vec2 q, vec2 at, float turn, float reach) {
	vec2 v = q - at;
	float r = max(length(v), 1e-4);
	float th = atan(v.y, v.x) - turn - uBend * (r - reach);
	th = mod(th + 3.14159265, 6.2831853) - 3.14159265;
	float hw = uSpread * 0.5;
	float env = 1.0 - smoothstep(hw * 0.55, hw, abs(th));
	env *= (1.0 - uGlow) + uGlow * exp(-th * th / (hw * hw * 0.2));
	float along = (r - reach) / 0.6;
	env *= (1.0 - uFade) + uFade * exp(-along * along);
	// radians a pixel, across the lines
	float perPx = sqrt(1.0 / (r * r) + uBend * uBend) / uRes.y;
	float dist = abs(fract(th / uStep + 0.5) - 0.5) * uStep / perPx;
	float gap = uStep / perPx;
	float line = clamp(uWidth * 0.5 + 0.5 - dist, 0.0, 1.0);
	float even = min(1.0, uWidth / gap);
	return mix(even, line, smoothstep(1.6, 3.5, gap)) * env;
}

void main() {
	vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
	float aspect = uRes.x / uRes.y;
	vec2 q = px / uRes.y - vec2(0.5 * aspect, 0.5);
	float a = fan(q, uAt[0], uTurn[0], uReach[0]);
	float b = fan(q, uAt[1], uTurn[1], uReach[1]);
	float c = uFans > 2.5 ? fan(q, uAt[2], uTurn[2], uReach[2]) : 0.0;
	float open = mix(1.0 - uQuiet.w, 1.0, quietOpen(vec2(q.x, -q.y)));
	vec3 lab = uBg;
	lab = mix(lab, uInk[0], a * open);
	lab = mix(lab, uInk[1], b * open);
	lab = mix(lab, uInk[0], c * open);
	lab = mix(lab, uInk[2], clamp(a * b + b * c + a * c, 0.0, 1.0) * open);
	vec3 col = fromOklab(lab);
	col += (hash33(vec3(px, floor(uTime * 24.0))).x - 0.5) * uGrain;
	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * The settings, filled with the defaults, with two or three fans.
 *
 * @param {MoireLinesConfig} config The settings.
 * @returns {typeof MOIRE_DEFAULTS & { speed: number }} The settings.
 */
export function moireSettings(config) {
	const o = { ...MOIRE_DEFAULTS, speed: 1, ...config };
	const fans = (o.fans?.length ? o.fans : FANS).slice(0, MAX_FANS);
	return { ...o, fans: fans.length < 2 ? [...fans, FANS[1]] : fans };
}

/**
 * Each fan's point and how far it is from the canvas's middle, in heights from the middle (x right, y down).
 *
 * @param {MoireLinesConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @returns {{ x: number, y: number, reach: number }[]} One a fan.
 */
export function fansIn(config, aspect) {
	return moireSettings(config).fans.map((f) => {
		const x = (f.at[0] - 0.5) * aspect;
		const y = f.at[1] - 0.5;
		return { x, y, reach: Math.hypot(x, y) };
	});
}

/**
 * Each fan's middle line at a time, where it crosses the canvas's middle: its aim (or straight at the middle),
 * swaying slowly a few degrees either side and back, odd fans the other way, each from its own start. It never turns
 * further than `drift` from its aim, so the fans stay on the canvas, and it repeats every `loop` seconds.
 *
 * @param {MoireLinesConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {number[]} One a fan, in radians (0 to the right, down positive).
 */
export function turnsAt(config, aspect, time = 0) {
	const o = moireSettings(config);
	const swing = (o.drift * Math.PI) / 180;
	const at = fansIn(o, aspect);
	const phase = 2 * Math.PI * (time / Math.max(1, o.loop) + o.seed * 0.137);
	return o.fans.map((f, i) => {
		const aim = f.aim === undefined ? Math.atan2(-at[i].y, -at[i].x) : (f.aim * Math.PI) / 180;
		return aim + (i % 2 ? -1 : 1) * swing * (1 - 0.15 * i) * Math.sin(phase + i * 0.9);
	});
}

/**
 * A fan's lines at a point (the shader's `fan`): how much of a pixel they cover there, times how bright the fan is.
 *
 * @param {MoireLinesConfig} config The settings.
 * @param {number} index Which fan.
 * @param {number} x Heights from the middle, rightward.
 * @param {number} y Heights from the middle, downward.
 * @param {{ aspect: number, height: number, time?: number }} view The canvas: width over height, its height in CSS pixels, and seconds.
 * @returns {number} 0–1.
 */
export function fanAt(config, index, x, y, view) {
	const o = moireSettings(config);
	const f = o.fans[index];
	if (!f) return 0;
	const turn = turnsAt(o, view.aspect, view.time ?? 0)[index];
	const p = fansIn(o, view.aspect)[index];
	const vx = x - p.x;
	const vy = y - p.y;
	const r = Math.max(Math.hypot(vx, vy), 1e-4);
	let th = Math.atan2(vy, vx) - turn - o.bend * (r - p.reach);
	th = ((((th + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
	const spread = (o.spread * Math.PI) / 180;
	const half = spread / 2;
	const t = Math.min(1, Math.max(0, (Math.abs(th) - half * 0.55) / (half - half * 0.55)));
	let env = 1 - t * t * (3 - 2 * t);
	env *= 1 - o.glow + o.glow * Math.exp((-th * th) / (half * half * 0.2));
	const along = (r - p.reach) / 0.6;
	env *= 1 - o.fade + o.fade * Math.exp(-along * along);
	const step = spread / Math.max(1, o.lines);
	const perPx = Math.sqrt(1 / (r * r) + o.bend * o.bend) / view.height;
	const k = th / step + 0.5;
	const dist = (Math.abs(k - Math.floor(k) - 0.5) * step) / perPx;
	const gap = step / perPx;
	const line = Math.min(1, Math.max(0, o.width * 0.5 + 0.5 - dist));
	const even = Math.min(1, o.width / gap);
	const s = Math.min(1, Math.max(0, (gap - 1.6) / 1.9));
	return (even + (line - even) * s * s * (3 - 2 * s)) * env;
}

/**
 * The three colours as the shader takes them (fewer repeat).
 *
 * @param {MoireLinesConfig} config The settings.
 * @returns {[string, string, string]} The first fan's, the second's, and where they meet.
 */
export function moireColors(config) {
	const c = pickColors(config, COBALT);
	return [c[0], c[Math.min(1, c.length - 1)], c[c.length - 1]];
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGL: each fan as a repeating conic
 * gradient of hairlines from its point, over the ground.
 *
 * @param {MoireLinesConfig} config The settings (`colors`/`palette`, `background`, `fans`, `lines`, `spread`).
 * @param {number} [aspect=0.8] The element's width over its height (a 4:5 card by default), to aim the fans.
 * @returns {string} The CSS background.
 */
export function moireStill(config, aspect = 0.8) {
	const o = moireSettings(config);
	const inks = moireColors(config).map((c) => toHex(parseColor(c)));
	const step = o.spread / Math.max(1, o.lines);
	const turns = turnsAt(o, aspect, 0);
	const layers = o.fans.map((f, i) => {
		const ink = inks[i === 1 ? 1 : 0];
		// CSS turns from straight up, clockwise; the fans' aims from the right, down positive
		const from = ((turns[i] * 180) / Math.PI - o.spread / 2 + 90).toFixed(1);
		return `repeating-conic-gradient(from ${from}deg at ${Math.round(f.at[0] * 100)}% ${Math.round(f.at[1] * 100)}%, ${ink}99 0deg ${(step * 0.3).toFixed(3)}deg, transparent ${(step * 0.3).toFixed(3)}deg ${step.toFixed(3)}deg)`;
	});
	return [...layers, o.background].join(', ');
}

/**
 * Starts the fans on an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {MoireLinesConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function moireLines(el, config) {
	const o = moireSettings(config);
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let inks = moireColors(config).map(lab);
	const ground = lab(o.background);
	const start = frameNow();
	const spread = (o.spread * Math.PI) / 180;
	let aspect = 0.8;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // the fans turn slowly: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ gl, uniform }) {
			gl.uniform1f(uniform('uFans'), o.fans.length);
			gl.uniform1f(uniform('uSpread'), spread);
			gl.uniform1f(uniform('uStep'), spread / Math.max(1, o.lines));
			gl.uniform1f(uniform('uBend'), o.bend);
			gl.uniform1f(uniform('uGlow'), Math.min(1, Math.max(0, o.glow)));
			gl.uniform1f(uniform('uFade'), Math.min(1, Math.max(0, o.fade)));
			gl.uniform1f(uniform('uGrain'), o.grain);
			gl.uniform3f(uniform('uBg'), ground[0], ground[1], ground[2]);
		},
		resize({ gl, uniform, canvas }) {
			aspect = canvas.width / canvas.height;
			const at = new Float32Array(MAX_FANS * 2);
			const reach = new Float32Array(MAX_FANS);
			fansIn(o, aspect).forEach((f, i) => {
				at[i * 2] = f.x;
				at[i * 2 + 1] = f.y;
				reach[i] = f.reach;
			});
			gl.uniform2fv(uniform('uAt[0]'), at);
			gl.uniform1fv(uniform('uReach[0]'), reach);
			// the lines' width in the canvas's own pixels
			gl.uniform1f(uniform('uWidth'), o.width * (canvas.width / Math.max(1, el.clientWidth)));
			gl.uniform4f(uniform('uQuiet'), ...quietUniform(config.quiet, aspect));
		},
		uniforms({ gl, uniform }, now) {
			const t = ((now - start) / 1000) * Math.max(0, o.speed);
			const turns = new Float32Array(MAX_FANS);
			turnsAt(o, aspect, t).forEach((v, i) => (turns[i] = v));
			gl.uniform1f(uniform('uTime'), t);
			gl.uniform1fv(uniform('uTurn[0]'), turns);
			gl.uniform3fv(uniform('uInk[0]'), new Float32Array(inks.flat()));
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!stage.still) el.dataset.effectCycle = String(Math.max(1, o.loop) / o.speed);

	const unwatch = watchColors(el, (next) => {
		inks = moireColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		delete el.dataset.effectCycle;
		stop();
		unwatch();
	};
}
