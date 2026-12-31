/**
 * @module @arraypress/effects-astro/photo-glitch
 *
 * A photo whose broken part is alive: a signal that holds, breaks up, drops
 * out and comes back. Made for pixel-sorted and glitched portraits (a grey
 * face, a band of torn colour across it) behind a mark: the colour is where
 * the picture is broken, so that is the part that moves, and the rest of the
 * photo stays exactly as it was. With `area: 'all'` the whole picture is the
 * unsteady feed.
 *
 * One cycle (`loop` seconds, repeating exactly):
 *
 * - **Holding.** Rows of the broken part swell into flat streaks and let go
 *   (the picture sorting itself again), a hairline row jumps aside now and
 *   then, the colours sit a little apart. Twice it hiccups.
 * - **Breaking up.** More rows are thrown sideways, blocks show the wrong
 *   part of the picture, the colours part further, and row by row it blinks
 *   and goes.
 * - **Gone.** What is left is a dim grey ghost of it under scan lines.
 * - **Coming back.** A bright line runs down the frame and the picture
 *   returns behind it, hot at first, then settling.
 *
 * The broken part is found from the photo itself: where its colour is strong
 * (`areaOf`), spread along the rows. The glitch steps at `ticks` frames a
 * second, as a digital fault does; the fades are smooth.
 *
 * The signal's cycle is here in plain JavaScript too (`signalAt`, `burstAt`).
 * Transparent until the photo has loaded (the element's own still shows),
 * then opaque; with prefers-reduced-motion (or `speed: 0`) the photo as it
 * is. Without WebGL nothing is drawn.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { GLSL_HASH33 } from './hash-noise.js';
import { GLSL_QUIET, quietUniform } from './glsl.js';
import { loadImage, imageTexture, coverScale, GLSL_COVER } from './image.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

/**
 * @typedef {'colour' | 'all'} GlitchArea
 *
 * @typedef {object} PhotoGlitchConfig
 * @property {string} src The photo (same origin, or served for CORS).
 * @property {GlitchArea} [area='colour'] What moves: the part of the photo whose colour is strong, or all of it.
 * @property {number} [amount=1] How hard it glitches, 0–2.
 * @property {number} [tear=0.09] How far a row is thrown sideways, a share of the width.
 * @property {number} [streak=0.7] How far rows swell into flat streaks, 0–1; 0 for none.
 * @property {number} [split=0.012] How far the colours part, a share of the width; 0 for none.
 * @property {number} [blocks=0.5] How many blocks show the wrong part of the picture, 0–1; 0 for none.
 * @property {number} [fade=1] How far the signal drops out each cycle: 0 never, 1 all the way.
 * @property {number} [scan=0.35] Scan lines over the broken part, 0–1; 0 for none.
 * @property {number} [loop=9] Seconds one cycle takes (holding, breaking up, gone, coming back).
 * @property {number} [ticks=12] Glitch frames a second.
 * @property {number} [seed=0] Where the cycle starts and which rows break, so two cards differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for the photo as it is.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed a little for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults, shared by the shader and the JS twin. */
export const GLITCH_DEFAULTS = {
	area: /** @type {GlitchArea} */ ('colour'),
	amount: 1,
	tear: 0.09,
	streak: 0.7,
	split: 0.012,
	blocks: 0.5,
	fade: 1,
	scan: 0.35,
	loop: 9,
	ticks: 12,
	seed: 0,
};

/**
 * The cycle's moments, as shares of it: when it starts to break up, when it is gone, when the line starts down the
 * frame, and when the picture is whole again. The shader reads the same numbers.
 */
export const SIGNAL = { breaks: 0.46, gone: 0.6, returns: 0.7, back: 0.84 };

/** How strong a colour has to be to count as broken: nothing below `from`, all of it from `to` (max − min of RGB). */
export const CHROMA = { from: 0.12, to: 0.3 };

/**
 * The settings, filled with the defaults.
 *
 * @param {Partial<PhotoGlitchConfig>} config The settings.
 * @returns {typeof GLITCH_DEFAULTS & { speed: number }} The settings.
 */
export const glitchSettings = (config) => ({ ...GLITCH_DEFAULTS, speed: 1, ...config });

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
	const k = clamp01((x - a) / (b - a));
	return k * k * (3 - 2 * k);
};
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

/**
 * How hard the signal glitches at a moment of its cycle, before `amount`: a low shimmer while it holds, two hiccups,
 * a rise as it breaks up, quiet while it is gone, and a hot return that settles.
 *
 * @param {number} p The moment, 0–1 of the cycle.
 * @returns {number} 0–1.
 */
export function burstAt(p) {
	let b = 0.16 + 0.6 * bump(p, 0.14, 0.012) + 0.5 * bump(p, 0.31, 0.01);
	b += 0.85 * smooth(SIGNAL.breaks - 0.02, SIGNAL.gone - 0.02, p) * (1 - smooth(SIGNAL.gone - 0.02, SIGNAL.gone + 0.06, p));
	b += 0.9 * smooth(SIGNAL.returns - 0.01, SIGNAL.returns + 0.03, p) * (1 - smooth(SIGNAL.returns + 0.08, 0.98, p));
	return clamp01(b);
}

/**
 * Where the signal is in its cycle at a time.
 *
 * @param {Partial<PhotoGlitchConfig>} config The settings.
 * @param {number} t Seconds (already at its speed).
 * @returns {{ phase: number, presence: number, burst: number, sweep: number }} The moment (0–1 of the cycle); how much
 *   of the broken part is there (1 whole, `1 - fade` when gone; the rows go and return one by one, so this is their
 *   average); how hard it glitches (0–2, with `amount`); and how far down the frame the returning line is (0–1; below 0
 *   before it starts, above 1 once it has left).
 */
export function signalAt(config, t) {
	const o = glitchSettings(config);
	const x = t / Math.max(0.5, o.loop) + o.seed * 0.618034;
	const phase = x - Math.floor(x);
	const sweep = (phase - SIGNAL.returns) / (SIGNAL.back - SIGNAL.returns);
	const gone = smooth(SIGNAL.breaks, SIGNAL.gone, phase) * (1 - clamp01(sweep));
	return { phase, presence: 1 - clamp01(o.fade) * gone, burst: burstAt(phase) * Math.max(0, o.amount), sweep };
}

/**
 * How much a colour counts as part of the broken area: nothing for a grey, all of it for a strong colour.
 *
 * @param {number} r Red, 0–1.
 * @param {number} g Green, 0–1.
 * @param {number} b Blue, 0–1.
 * @returns {number} 0–1.
 */
export function areaOf(r, g, b) {
	return smooth(CHROMA.from, CHROMA.to, Math.max(r, g, b) - Math.min(r, g, b));
}

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform sampler2D uPhoto;
uniform vec2 uScale;
uniform float uReady;
uniform float uLive;
uniform float uPhase;
uniform float uTicks;
uniform float uAmount;
uniform float uTear;
uniform float uStreak;
uniform float uSplit;
uniform float uBlocks;
uniform float uFade;
uniform float uScan;
uniform float uArea;
uniform float uSeed;
${GLSL_COVER}
${GLSL_QUIET}
${GLSL_HASH33}

// one number from two, different for each seed
float h1(float a, float b) { return hash33(vec3(a + 3.0, b + 5.0, uSeed * 7.0 + 1.0)).x; }

// the photo at a box point (0-1, y down), read at a softness (its mipmap bias)
vec3 photo(vec2 uv, float bias) { return texture2D(uPhoto, coverUv(uv, uScale), bias).rgb; }

float chroma(vec3 c) { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }

// where the picture is broken: where its colour is strong, spread along the rows (a sorted row runs on past its
// colour) and a little up and down, so the whole torn patch moves as one
float areaAt(vec2 uv) {
	float s = chroma(photo(uv, 3.0));
	for (int i = 1; i <= 3; i++) {
		float d = float(i) * 0.032;
		float side = max(chroma(photo(uv + vec2(d, 0.0), 3.0)), chroma(photo(uv - vec2(d, 0.0), 3.0)));
		s = max(s, side * (1.0 - 0.17 * float(i)));
	}
	s = max(s, 0.8 * max(chroma(photo(uv + vec2(0.0, 0.022), 3.0)), chroma(photo(uv - vec2(0.0, 0.022), 3.0))));
	return mix(smoothstep(${CHROMA.from.toFixed(3)}, ${CHROMA.to.toFixed(3)}, s), 1.0, uArea);
}

float bump(float x, float c, float w) { float d = (x - c) / w; return exp(-d * d); }

// how hard it glitches at a moment of the cycle (burstAt in the JS)
float burstAt(float p) {
	float b = 0.16 + 0.6 * bump(p, 0.14, 0.012) + 0.5 * bump(p, 0.31, 0.01);
	b += 0.85 * smoothstep(${(SIGNAL.breaks - 0.02).toFixed(3)}, ${(SIGNAL.gone - 0.02).toFixed(3)}, p) * (1.0 - smoothstep(${(SIGNAL.gone - 0.02).toFixed(3)}, ${(SIGNAL.gone + 0.06).toFixed(3)}, p));
	b += 0.9 * smoothstep(${(SIGNAL.returns - 0.01).toFixed(3)}, ${(SIGNAL.returns + 0.03).toFixed(3)}, p) * (1.0 - smoothstep(${(SIGNAL.returns + 0.08).toFixed(3)}, 0.98, p));
	return clamp(b, 0.0, 1.0);
}

void main() {
	vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
	vec2 uv = px / uRes;
	float aspect = uRes.x / uRes.y;
	if (uReady < 0.5) { gl_FragColor = vec4(0.0); return; }
	vec3 base = photo(uv, 0.0);
	if (uLive < 0.5) { gl_FragColor = vec4(base, 1.0); return; }

	// a little quieter where the copy sits
	vec2 q = vec2((uv.x - 0.5) * aspect, 0.5 - uv.y);
	float open = quietOpen(q);
	float dim = mix(1.0 - uQuiet.w * 0.45, 1.0, open);

	float m = areaAt(uv);
	if (m < 0.004) { gl_FragColor = vec4(base * dim, 1.0); return; }

	float p = uPhase;
	float tick = floor(p * uTicks);
	float a = burstAt(p) * uAmount;

	// rows of two heights: stretches of hairlines between stretches of thick bands
	float coarse = floor(uv.y * 9.0);
	float rows = mix(26.0, 96.0, step(0.5, h1(coarse, 3.0)));
	float row = floor(uv.y * rows) + coarse * 131.0;
	float rh = h1(row, 11.0);

	// breaking up: the rows go one by one, in no order, blinking before they do
	float going = smoothstep(${SIGNAL.breaks.toFixed(3)}, ${SIGNAL.gone.toFixed(3)}, p);
	float rowOut = smoothstep(rh * 0.8, rh * 0.8 + 0.2, going);
	float blink = going * (1.0 - going) * 4.0 * step(0.55, h1(row, tick + 40.0));
	// coming back: a line runs down the frame, and the rows return behind it (each a touch early or late)
	float sw = (p - ${SIGNAL.returns.toFixed(3)}) / ${(SIGNAL.back - SIGNAL.returns).toFixed(3)};
	float lineY = sw * 1.1 - 0.05 + (rh - 0.5) * 0.04;
	float rowBack = step(0.0, sw) * smoothstep(-0.02, 0.02, lineY - uv.y);
	float P = 1.0 - uFade * clamp(rowOut * (1.0 - rowBack) + 0.7 * blink * (1.0 - rowOut), 0.0, 1.0);

	// rows thrown sideways: few and near while it holds, many and far as it breaks
	float share = 0.03 + 0.6 * a * a;
	float thrown = step(1.0 - share, h1(row, tick * 1.7 + 1.0));
	float dx = (h1(row + 5.0, tick * 1.7 + 2.0) - 0.5) * 2.0 * uTear * thrown * (0.15 + a);

	// rows swelling into flat streaks and letting go: each band lives a few times a cycle, and while it does its rows
	// are drawn out from a few points along them, as a pixel sort draws a row out
	float band = floor(uv.y * 15.0);
	float lives = 1.0 + floor(h1(band, 5.0) * 3.0);
	float lp = p * lives + h1(band, 6.0);
	float life = fract(lp);
	float which = mod(floor(lp), lives);
	float swell = sin(3.14159265 * life);
	swell = swell * swell * swell;
	float on = step(0.62 - 0.4 * min(a, 1.0), h1(band + 9.0, which));
	float k = uStreak * swell * on * (0.3 + 0.7 * min(a, 1.0));
	float parts = 2.0 + floor(h1(band + 13.0, which) * 4.0);
	float anchor = (floor(uv.x * parts + rh) + 0.5 - rh) / parts;

	vec2 src = uv;
	src.x = mix(src.x, anchor, k * 0.9 * m);
	src.x += dx * m;

	// blocks that show the wrong part of the picture
	vec2 cell = floor(vec2(uv.x * aspect, uv.y) * 13.0);
	float tb = floor(tick / 2.0);
	float broke = step(1.0 - uBlocks * 0.2 * min(a, 1.0), hash33(vec3(cell + uSeed * 3.0 + 1.0, tb)).x);
	vec2 jump = (hash33(vec3(cell + 3.7, tb + 9.0)).xy - 0.5) * vec2(0.24, 0.03) * broke;
	src += jump * m * m;

	// the rows the line has just brought back are still hot: brighter, their colours further apart, cooling behind it
	float heat = step(0.0, sw) * step(uv.y, lineY) * exp(-(lineY - uv.y) / 0.16) * (1.0 - smoothstep(1.0, 1.5, sw));

	// the colours a little apart, further as it breaks
	float sp = uSplit * (0.35 + 2.2 * a + 2.5 * heat) * m * (0.5 + rh);
	vec3 live = vec3(photo(src + vec2(sp, 0.0), 0.0).r, photo(src, 0.0).g, photo(src - vec2(sp, 0.0), 0.0).b);
	live *= 1.0 + 0.45 * a * a + 0.7 * heat;

	// gone: the colour has drained out of it. What is left is the same torn rows in a dim grey, a part of the grey
	// portrait now, with a little static and a few short runs of row that still spark
	float lum = dot(live, vec3(0.299, 0.587, 0.114));
	float fuzz = hash33(vec3(floor(px * 0.5), tick)).x - 0.5;
	vec3 dead = vec3(lum * 0.46 + fuzz * 0.035) * vec3(0.92, 0.98, 1.05);
	float run = floor(uv.x * 7.0 + rh * 5.0);
	float spark = step(0.965, h1(row + run * 17.0, floor(tick / 2.0) + 60.0));
	dead = mix(dead, live, spark * 0.85);

	vec3 inArea = mix(dead, live, P);
	// the returning line: the picture's own colours, white hot
	float line = step(0.0, sw) * step(sw, 1.0) * exp(-pow((uv.y - lineY) / 0.011, 2.0));
	inArea += (live * 1.6 + 0.35) * line * uFade;
	// scan lines, plainest where the signal is weakest
	float lines = 0.5 + 0.5 * sin(px.y * 3.14159265 / max(1.5, uRes.y / 260.0));
	inArea *= 1.0 - uScan * lines * (0.18 + 0.82 * max(1.0 - P, min(a, 1.0)));

	vec3 col = mix(base, inArea, m) * dim;
	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * A CSS `background` that stands in before the shader starts and without WebGL: the photo itself, covering.
 *
 * @param {Pick<PhotoGlitchConfig, 'src'>} config The settings.
 * @returns {string} The CSS background.
 */
export function photoGlitchStill(config) {
	return `center / cover no-repeat url(${JSON.stringify(config.src)})`;
}

/**
 * Starts the signal on an element: a canvas inside it (its first), the photo loaded from `src`.
 *
 * @param {HTMLElement} el The element.
 * @param {PhotoGlitchConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function photoGlitch(el, config) {
	const o = glitchSettings(config);
	const loop = Math.max(0.5, o.loop);
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	let ready = false;
	let imageAspect = 1;
	let aspect = 0.8;
	/** @type {WebGLTexture | null} */
	let texture = null;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // the glitch steps a dozen times a second and the fades are slow: every other frame is enough
		setup({ gl, uniform }) {
			gl.uniform1i(uniform('uPhoto'), 0);
			gl.uniform1f(uniform('uLive'), frozen ? 0 : 1);
			gl.uniform1f(uniform('uTicks'), Math.max(1, Math.round(loop * Math.max(1, o.ticks))));
			gl.uniform1f(uniform('uAmount'), Math.min(2, Math.max(0, o.amount)));
			gl.uniform1f(uniform('uTear'), o.tear);
			gl.uniform1f(uniform('uStreak'), clamp01(o.streak));
			gl.uniform1f(uniform('uSplit'), o.split);
			gl.uniform1f(uniform('uBlocks'), clamp01(o.blocks));
			gl.uniform1f(uniform('uFade'), clamp01(o.fade));
			gl.uniform1f(uniform('uScan'), clamp01(o.scan));
			gl.uniform1f(uniform('uArea'), o.area === 'all' ? 1 : 0);
			gl.uniform1f(uniform('uSeed'), o.seed);
			return () => gl.deleteTexture(texture);
		},
		resize({ gl, uniform, canvas }) {
			aspect = canvas.width / canvas.height;
			gl.uniform2fv(uniform('uScale'), coverScale(imageAspect, aspect));
			gl.uniform4f(uniform('uQuiet'), ...quietUniform(config.quiet, aspect));
		},
		uniforms({ gl, uniform }, now) {
			gl.uniform1f(uniform('uPhase'), signalAt(o, ((now - start) / 1000) * Math.max(0, o.speed)).phase);
			gl.uniform1f(uniform('uReady'), ready ? 1 : 0);
			if (texture) {
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_2D, texture);
			}
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(loop / o.speed);

	let alive = true;
	loadImage(o.src)
		.then((image) => {
			if (!alive) return;
			const { gl, uniform, program } = stage;
			gl.activeTexture(gl.TEXTURE0);
			texture = imageTexture(gl, image, { mipmap: true });
			imageAspect = image.naturalWidth / image.naturalHeight;
			gl.useProgram(program);
			gl.uniform2fv(uniform('uScale'), coverScale(imageAspect, aspect));
			ready = true;
			stage.redraw();
		})
		.catch((error) => {
			// the still stays
			console.warn('[effects-astro]', error);
		});
	return () => {
		alive = false;
		delete el.dataset.effectCycle;
		stop();
	};
}
