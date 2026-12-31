/**
 * @module @arraypress/effects-astro/photo-glitch.gpu
 *
 * A photo whose broken part is alive (./photo-glitch.js), drawn with WebGPU:
 * the same settings, the same picture. The signal's cycle, the settings and
 * the still are that file's; here are the shader and what feeds it.
 *
 * The canvas stays clear until the photo is on the GPU, so the element's own
 * still (the same photo) shows until there is something to add to it, and
 * stays if the photo can't be loaded.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { gpuImage } from './gpu-texture.js';
import { glitchSettings, signalAt, SIGNAL, CHROMA } from './photo-glitch.js';
import { WGSL_COVER, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { quietUniform } from './glsl.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

export { photoGlitchStill } from './photo-glitch.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	scale: 'vec2f',
	live: 'f32',
	phase: 'f32',
	ticks: 'f32',
	amount: 'f32',
	tear: 'f32',
	streak: 'f32',
	split: 'f32',
	blocks: 'f32',
	fade: 'f32',
	scan: 'f32',
	area: 'f32',
	seed: 'f32',
	quiet: 'vec4f',
};

/** A number as WGSL takes it. */
const n = (/** @type {number} */ value) => value.toFixed(3);

const SHADER = `
// The photo is read after an early return, and where a row is torn its coordinate jumps, so the mipmap is picked from a
// step between two neighbouring pixels: WGSL won't have it without being told. It is what the GLSL does too, and part of
// the look: a blurred hairline along some torn edges, above or below by how the pixels pair up.
diagnostic(off, derivative_uniformity);
${WGSL_COVER}
${WGSL_QUIET}
${WGSL_HASH33}

// one number from two, different for each seed
fn h1(a: f32, b: f32) -> f32 { return hash33(vec3f(a + 3.0, b + 5.0, u.seed * 7.0 + 1.0)).x; }

// the photo at a box point (0-1, y down), read at a softness (its mipmap bias)
fn at(uv: vec2f, bias: f32) -> vec3f { return textureSampleBias(photo, photoSampler, coverUv(uv, u.scale), bias).rgb; }

fn chroma(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }

// where the picture is broken: where its colour is strong, spread along the rows (a sorted row runs on past its
// colour) and a little up and down, so the whole torn patch moves as one
fn areaAt(uv: vec2f) -> f32 {
	var s = chroma(at(uv, 3.0));
	for (var i = 1.0; i <= 3.0; i += 1.0) {
		let d = vec2f(i * 0.032, 0.0);
		let side = max(chroma(at(uv + d, 3.0)), chroma(at(uv - d, 3.0)));
		s = max(s, side * (1.0 - 0.17 * i));
	}
	let d = vec2f(0.0, 0.022);
	s = max(s, 0.8 * max(chroma(at(uv + d, 3.0)), chroma(at(uv - d, 3.0))));
	return mix(smoothstep(${n(CHROMA.from)}, ${n(CHROMA.to)}, s), 1.0, u.area);
}

fn bump(x: f32, c: f32, w: f32) -> f32 { let d = (x - c) / w; return exp(-d * d); }

// how hard it glitches at a moment of the cycle (burstAt in the JS)
fn burstAt(p: f32) -> f32 {
	var b = 0.16 + 0.6 * bump(p, 0.14, 0.012) + 0.5 * bump(p, 0.31, 0.01);
	b += 0.85 * smoothstep(${n(SIGNAL.breaks - 0.02)}, ${n(SIGNAL.gone - 0.02)}, p) * (1.0 - smoothstep(${n(SIGNAL.gone - 0.02)}, ${n(SIGNAL.gone + 0.06)}, p));
	b += 0.9 * smoothstep(${n(SIGNAL.returns - 0.01)}, ${n(SIGNAL.returns + 0.03)}, p) * (1.0 - smoothstep(${n(SIGNAL.returns + 0.08)}, 0.98, p));
	return clamp(b, 0.0, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let uv = px / u.res;
	let aspect = u.res.x / u.res.y;
	let base = at(uv, 0.0);
	if (u.live < 0.5) { return vec4f(base, 1.0); }

	// a little quieter where the copy sits
	let open = quietOpen(vec2f((uv.x - 0.5) * aspect, 0.5 - uv.y), u.quiet);
	let dim = mix(1.0 - u.quiet.w * 0.45, 1.0, open);

	let m = areaAt(uv);
	if (m < 0.004) { return vec4f(base * dim, 1.0); }

	let p = u.phase;
	let tick = floor(p * u.ticks);
	let a = burstAt(p) * u.amount;

	// rows of two heights: stretches of hairlines between stretches of thick bands
	let coarse = floor(uv.y * 9.0);
	let rows = mix(26.0, 96.0, step(0.5, h1(coarse, 3.0)));
	let row = floor(uv.y * rows) + coarse * 131.0;
	let rh = h1(row, 11.0);

	// breaking up: the rows go one by one, in no order, blinking before they do
	let going = smoothstep(${n(SIGNAL.breaks)}, ${n(SIGNAL.gone)}, p);
	let rowOut = smoothstep(rh * 0.8, rh * 0.8 + 0.2, going);
	let blink = going * (1.0 - going) * 4.0 * step(0.55, h1(row, tick + 40.0));
	// coming back: a line runs down the frame, and the rows return behind it (each a touch early or late)
	let sw = (p - ${n(SIGNAL.returns)}) / ${n(SIGNAL.back - SIGNAL.returns)};
	let lineY = sw * 1.1 - 0.05 + (rh - 0.5) * 0.04;
	let rowBack = step(0.0, sw) * smoothstep(-0.02, 0.02, lineY - uv.y);
	let there = 1.0 - u.fade * clamp(rowOut * (1.0 - rowBack) + 0.7 * blink * (1.0 - rowOut), 0.0, 1.0);

	// rows thrown sideways: few and near while it holds, many and far as it breaks
	let share = 0.03 + 0.6 * a * a;
	let thrown = step(1.0 - share, h1(row, tick * 1.7 + 1.0));
	let dx = (h1(row + 5.0, tick * 1.7 + 2.0) - 0.5) * 2.0 * u.tear * thrown * (0.15 + a);

	// rows swelling into flat streaks and letting go: each band lives a few times a cycle, and while it does its rows
	// are drawn out from a few points along them, as a pixel sort draws a row out
	let band = floor(uv.y * 15.0);
	let lives = 1.0 + floor(h1(band, 5.0) * 3.0);
	let lp = p * lives + h1(band, 6.0);
	let life = fract(lp);
	let which = floor(lp) % lives; // neither is ever negative, so % is mod
	let arc = sin(3.14159265 * life);
	let swell = arc * arc * arc;
	let on = step(0.62 - 0.4 * min(a, 1.0), h1(band + 9.0, which));
	let k = u.streak * swell * on * (0.3 + 0.7 * min(a, 1.0));
	let parts = 2.0 + floor(h1(band + 13.0, which) * 4.0);
	let anchor = (floor(uv.x * parts + rh) + 0.5 - rh) / parts;

	var src = uv;
	src.x = mix(src.x, anchor, k * 0.9 * m);
	src.x += dx * m;

	// blocks that show the wrong part of the picture
	let cell = floor(vec2f(uv.x * aspect, uv.y) * 13.0);
	let tb = floor(tick / 2.0);
	let broke = step(1.0 - u.blocks * 0.2 * min(a, 1.0), hash33(vec3f(cell + u.seed * 3.0 + 1.0, tb)).x);
	let jump = (hash33(vec3f(cell + 3.7, tb + 9.0)).xy - 0.5) * vec2f(0.24, 0.03) * broke;
	src += jump * m * m;

	// the rows the line has just brought back are still hot: brighter, their colours further apart, cooling behind it
	let heat = step(0.0, sw) * step(uv.y, lineY) * exp(-(lineY - uv.y) / 0.16) * (1.0 - smoothstep(1.0, 1.5, sw));

	// the colours a little apart, further as it breaks
	let sp = vec2f(u.split * (0.35 + 2.2 * a + 2.5 * heat) * m * (0.5 + rh), 0.0);
	var live = vec3f(at(src + sp, 0.0).r, at(src, 0.0).g, at(src - sp, 0.0).b);
	live *= 1.0 + 0.45 * a * a + 0.7 * heat;

	// gone: the colour has drained out of it. What is left is the same torn rows in a dim grey, a part of the grey
	// portrait now, with a little static and a few short runs of row that still spark
	let lum = dot(live, vec3f(0.299, 0.587, 0.114));
	let fuzz = hash33(vec3f(floor(px * 0.5), tick)).x - 0.5;
	var dead = vec3f(lum * 0.46 + fuzz * 0.035) * vec3f(0.92, 0.98, 1.05);
	let run = floor(uv.x * 7.0 + rh * 5.0);
	let spark = step(0.965, h1(row + run * 17.0, floor(tick / 2.0) + 60.0));
	dead = mix(dead, live, spark * 0.85);

	var inArea = mix(dead, live, there);
	// the returning line: the picture's own colours, white hot
	let line = step(0.0, sw) * step(sw, 1.0) * bump(uv.y, lineY, 0.011);
	inArea += (live * 1.6 + 0.35) * line * u.fade;
	// scan lines, plainest where the signal is weakest
	let lines = 0.5 + 0.5 * sin(px.y * 3.14159265 / max(1.5, u.res.y / 260.0));
	inArea *= 1.0 - u.scan * lines * (0.18 + 0.82 * max(1.0 - there, min(a, 1.0)));

	let col = mix(base, inArea, m) * dim;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the signal on an element: a canvas inside it (its first), the photo loaded from `src`.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./photo-glitch.js').PhotoGlitchConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function photoGlitch(el, config) {
	const o = glitchSettings(config);
	const loop = Math.max(0.5, o.loop);
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x));
	let imageAspect = 1;
	/** Loaded once, whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let photo = null;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { photo: 'linear' },
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // the glitch steps a dozen times a second and the fades are slow: every other frame is enough
		async setup({ gpu, set, bind, keep }) {
			set({
				live: !frozen,
				ticks: Math.max(1, Math.round(loop * Math.max(1, o.ticks))),
				amount: Math.min(2, Math.max(0, o.amount)),
				tear: o.tear,
				streak: clamp01(o.streak),
				split: o.split,
				blocks: clamp01(o.blocks),
				fade: clamp01(o.fade),
				scan: clamp01(o.scan),
				area: o.area === 'all',
				seed: o.seed,
			});
			const image = await (photo ??= loadImage(config.src));
			imageAspect = image.naturalWidth / image.naturalHeight;
			bind({ photo: keep(await gpuImage(gpu, image, { mipmap: true })).view });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			set({ scale: coverScale(imageAspect, aspect), quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			set({ phase: signalAt(o, ((now - start) / 1000) * Math.max(0, o.speed)).phase });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(loop / o.speed);
	return () => {
		delete el.dataset.effectCycle;
		stop();
	};
}
