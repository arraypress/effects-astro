/**
 * @module @arraypress/effects-astro/waves.gpu
 *
 * Draws the audio motifs of ./waves.js: `signalLines`, layered waveform
 * lines with pulses of light running along them, and `waveBars`, a mirrored
 * bar waveform played by a sweeping playhead. The settings, what moves
 * (`lineMotion`, `barMotion`), the sound and the colours' gradient are in
 * that file; here are the two shaders and what feeds them.
 *
 * Both measure every line or bar at every pixel, in CSS pixels from the
 * bottom left, and add up linear light. Clear where nothing is lit.
 *
 * From the waveform-player site's hero backgrounds.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes } from './gpu-texture.js';
import { barMotion, barSettings, GRADIENT, gradient, lineMotion, lineSettings, PULSES, WAVE_POINTS } from './waves.js';
import { isMobileGpu } from './device.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { WGSL_QUIET } from './wgsl.js';

/** What both shaders read, as `u.name`. Those named after a setting are that setting. */
const LIGHT_UNIFORMS = {
	ratio: 'f32', // device pixels to a CSS pixel
	seed: 'f32', // where this frame's grain is taken from
	grain: 'f32', // how much of the light the grain moves
	glow: 'f32',
	quiet: 'vec4f', // the quiet area (`quietUniform`)
};

/**
 * What both shaders share: the colour gradient (`ink(at)`, linear light,
 * 0–1 from the left), and `present(light, frag)`, which dims the quiet area,
 * tone-maps the summed light, lays moving grain in it, dithers it and gives
 * it premultiplied, its alpha its brightest channel, so what is not lit
 * stays clear.
 */
const WGSL_LIGHT = `${WGSL_QUIET}
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn ink(at: f32) -> vec3f { return pow(textureSampleLevel(inks, inksSampler, vec2f(clamp(at, 0.0, 1.0), 0.5), 0.0).rgb, vec3f(2.2)); }
fn present(lit: vec3f, frag: vec2f) -> vec4f {
	var light = lit * mix(1.0 - u.quiet.w, 1.0, quietOpen((frag - 0.5 * u.res) / u.res.y, u.quiet));
	// A soft toe: faint light fades smoothly to nothing rather than to a grey edge.
	light = light * light / (light + 0.003);
	if (max(light.r, max(light.g, light.b)) < 0.00001) { return vec4f(0.0); }
	light *= 1.0 + (hash(frag + u.seed) - 0.5) * u.grain;
	var c = pow(1.0 - exp(-light), vec3f(1.0 / 2.2));
	c = clamp(c + (hash(frag.yx + u.seed * 1.7) - 0.5) / 255.0, vec3f(0.0), vec3f(1.0));
	return vec4f(c, max(c.r, max(c.g, c.b)));
}
`;

/** What the lines' shader reads besides. */
const LINE_UNIFORMS = {
	...LIGHT_UNIFORMS,
	time: 'f32', // the lines' clock, seconds
	lines: 'f32',
	amplitude: 'f32',
	depth: 'f32',
	bend: 'f32',
	pointer: 'vec3f', // the pointer: x, y (CSS px) and how present it is, 0–1
	pulses: `array<vec4f, ${PULSES}>`, // each pulse: its line, its head's x and its tail's length (CSS px), and its strength
	pulseInk: 'vec3f', // `pulse`, linear light
	live: 'f32', // how far the lines follow the sound, 0–1
	level: 'f32', // how loud it is, 0–1
};

/** The lines' shader: every line measured at every pixel, with its pulses, the pointer's lens and lamp, and a sheen where lines cross. */
const LINE_SHADER = `
${WGSL_LIGHT}

// The sound's waveform under line L at x (CSS px), -1–1: each line reads
// it stretched and shifted its own way, there and back so it has no seam.
fn waveAt(L: f32, x: f32) -> f32 {
	let s = x / (u.res.x / u.ratio) * (0.55 + 0.12 * L) + L * 0.173;
	let t = textureSampleLevel(wave, waveSampler, vec2f(abs(fract(s * 0.5) * 2.0 - 1.0), 0.5), 0.0);
	return (t.r * 255.0 * 256.0 + t.g * 255.0) / 65535.0 * 2.0 - 1.0;
}

// A line at x (CSS px): its height (CSS px, up), slope, and loudness 0.32–1.
fn lineAt(L: f32, x: f32) -> vec3f {
	let H = u.res.y / u.ratio;
	let k = L / (u.lines - 1.0);
	let amp = H * (0.24 - 0.16 * k) * u.amplitude;
	let pace = 0.75 - 0.35 * k;
	let ph = L * 1.1;
	let a1 = x * 0.0032 - u.time * 0.45 + ph;
	let a2 = x * 0.0016 + u.time * 0.22;
	let swell = sin(a1) * 0.7 + sin(a2) * 0.3;
	// Following sound, the loudness is the sound's, and its waveform rides the line.
	let env = mix(0.32 + 0.68 * abs(swell), 0.3 + 0.7 * u.level, u.live);
	let dEnv = 0.68 * sign(swell) * (cos(a1) * 0.00224 + cos(a2) * 0.00048) * (1.0 - u.live);
	let b1 = x * 0.006 + u.time * pace + ph;
	let b2 = x * 0.015 - u.time * pace * 0.8 + ph * 1.5;
	let b3 = x * 0.033 + u.time * pace * 1.4 + ph;
	let shape = sin(b1) * 0.55 + sin(b2) * 0.3 + sin(b3) * 0.16;
	let dShape = cos(b1) * 0.0033 + cos(b2) * 0.0045 + cos(b3) * 0.00528;
	let own = 1.0 - 0.6 * u.live;
	var y = H * 0.5 + amp * env * shape * own;
	var slope = amp * (dEnv * shape + env * dShape) * own;
	if (u.live > 0.0) {
		let tall = u.live * H * 0.2 * u.amplitude * mix(1.0, 0.4, k) * (0.15 + 0.85 * u.level);
		let w0 = waveAt(L, x);
		y += tall * w0;
		slope += tall * (waveAt(L, x + 1.5) - w0) / 1.5;
	}
	// The pointer's lens: lines near it spread away from it.
	let d = vec2f(x, y) - u.pointer.xy;
	let m = 0.6 * u.bend * u.pointer.z * exp(-(d.x * d.x + d.y * d.y) / 26000.0);
	return vec3f(y + d.y * m, slope * (1.0 + m) - d.y * m * d.x / 13000.0, env);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let H = u.res.y / u.ratio;
	let W = u.res.x / u.ratio;
	let p = frag / u.ratio;
	var light = vec3f(0.0);

	// The pulses' heads: a hot point with a soft bloom and a thin flare along
	// the line, and a light that the lines near it catch.
	var heads = 0.0;
	for (var i = 0; i < ${PULSES}; i++) {
		let q = u.pulses[i];
		if (q.w <= 0.0) { continue; }
		let d = p - vec2f(q.y, lineAt(q.x, q.y).x);
		let r2 = dot(d, d);
		heads += q.w * exp(-r2 / 18000.0);
		light += u.pulseInk * q.w * (exp(-r2 / 10.0) * 2.0 + exp(-sqrt(r2) / 14.0) * 0.14 * u.glow + exp(-abs(d.y) / 1.2 - abs(d.x) / 36.0) * 0.22 * u.glow);
	}

	if (abs(p.y - H * 0.5) < H * 0.26 * u.amplitude + 200.0) {
		let toLamp = p - u.pointer.xy;
		let boost = 1.0 + heads * 2.4 + u.pointer.z * u.bend * 0.9 * exp(-dot(toLamp, toLamp) / 30000.0);
		let tint = ink(p.x / W);
		var sum = 0.0;
		var squares = 0.0;
		for (var L = 0.0; L < u.lines; L += 1.0) {
			let k = L / (u.lines - 1.0);
			let l = lineAt(L, p.x);
			let dist = (p.y - l.x) * inverseSqrt(1.0 + l.y * l.y);
			// Depth: back lines blur (a wider core, dimmer) and fringe.
			let sigma = max(0.6 + u.depth * 3.6 * k * k, 0.55 / u.ratio);
			let energy = (0.35 + 0.65 * l.z) * mix(1.0, 0.45, k) * sqrt(0.6 / sigma);
			let fringe = u.depth * (0.15 + 1.4 * k);
			let o = vec3f(dist - fringe, dist, dist + fringe);
			let core = exp(-o * o / (2.0 * sigma * sigma));
			let halo = exp(-abs(dist) / mix(6.0, 13.0, k));
			// Pulses running along this line: a bright run with a tail behind it,
			// its front sharp on the line and soft in the light round it.
			var run = 0.0;
			var runGlow = 0.0;
			for (var j = 0; j < ${PULSES}; j++) {
				let q = u.pulses[j];
				let a = q.y - p.x;
				let on = step(abs(q.x - L), 0.5) * q.w;
				let tail = exp(-max(a, 0.0) * 3.0 / max(q.z, 1.0));
				run += on * tail * exp(min(a, 0.0) / 3.0);
				runGlow += on * tail * exp(min(a, 0.0) / 24.0);
			}
			// Further back, a little cooler and greyer, as distance does.
			let hue = mix(tint, vec3f(0.55, 0.62, 0.72) * dot(tint, vec3f(0.3, 0.55, 0.15)), k * 0.35);
			light += hue * (core * 1.35 + halo * 0.09 * u.glow) * energy * boost;
			light += u.pulseInk * (run * core.g * 2.6 + runGlow * halo * 0.3 * u.glow) * mix(1.0, 0.5, k);
			let c = core.g * energy;
			sum += c;
			squares += c * c;
		}
		// Where lines cross, the palette's other end shimmers in.
		let crossing = clamp(sum * sum - squares, 0.0, 1.0);
		light += ink(fract(p.x / W + 0.5 + 0.2 * sin(u.time * 0.4 + p.x * 0.012))) * crossing * 0.7;
	}
	return present(light, frag);
}
`;

/** What the bars' shader reads besides. */
const BAR_UNIFORMS = {
	...LIGHT_UNIFORMS,
	count: 'f32', // how many bars
	step: 'f32',
	bar: 'f32',
	tallest: 'f32', // the tallest bar, CSS px (`height` of the element's)
	play: 'f32', // the playhead, CSS px across
	trail: 'f32', // how far behind it the bars stay lit, CSS px
	peaks: 'f32',
	scrub: 'vec2f', // the pointer: x (CSS px) and how much it lifts and lights the bars
};

/** The bars' shader: each pixel's bar and two neighbours either side (for their glow), each over its reflection with its peak marks, and the playhead. */
const BAR_SHADER = `
${WGSL_LIGHT}

const GAP = 1.0;

// A bar's height and peak mark, each 0–1, from 16 bits apiece.
fn barAt(b: f32) -> vec2f {
	let t = textureLoad(bars, vec2i(i32(b), 0), 0) * 255.0;
	return vec2f(t.r * 256.0 + t.g, t.b * 256.0 + t.a) / 65535.0;
}

// Distance (CSS px) to a bar rising from the gap: x across from its middle,
// s up from the gap, m its length, r its radius.
fn capsule(x: f32, s: f32, m: f32, r: f32) -> f32 {
	return length(vec2f(x, max(abs(s - m * 0.5) - (m * 0.5 - r), 0.0))) - r;
}

// Distance (CSS px) to a peak cap: as wide as a bar, 1.5px tall, rounded.
fn cap(x: f32, y: f32, r: f32) -> f32 {
	let q = abs(vec2f(x, y)) - vec2f(r - 0.75, 0.0);
	return length(max(q, vec2f(0.0))) - 0.75;
}

// Coverage of a shape at a distance (CSS px), smoothed over a device pixel.
fn edge(d: f32) -> f32 { return clamp(0.5 - d * u.ratio, 0.0, 1.0); }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let W = u.res.x / u.ratio;
	let H = u.res.y / u.ratio;
	let p = frag / u.ratio;
	let v = p.y - H * 0.5;
	let off = (W - u.count * u.step) * 0.5;
	let i = floor((p.x - off) / u.step);
	let r = u.bar * 0.5;
	// Up from the gap over the middle, and down from it into the reflection.
	let up = v - GAP;
	let down = -v - GAP;
	var light = vec3f(0.0);
	for (var b = i - 2.0; b <= i + 2.0; b += 1.0) {
		if (b < 0.0 || b >= u.count) { continue; }
		let bar = barAt(b);
		let bx = off + (b + 0.5) * u.step;
		let m = max(bar.x * u.tallest, r * 2.0);
		let dx = p.x - bx;
		// Lit by the playhead as it plays them (a tail of light behind it,
		// a glimmer just ahead), and by the pointer scrubbing.
		let behind = u.play - bx;
		var lit = select(exp(behind / 9.0) * 0.6, exp(-behind / u.trail), behind >= 0.0);
		lit = max(lit, u.scrub.y * exp(-(bx - u.scrub.x) * (bx - u.scrub.x) / 2400.0) * 0.7);
		let tint = ink(bx / W);
		// Unplayed bars are muted; played ones take the full colour. Each is
		// brighter towards its tip, and a played tip runs hot.
		let tone = mix(vec3f(dot(tint, vec3f(0.3, 0.59, 0.11))), tint, 0.6) * 0.17 + tint * 1.6 * lit;
		let along = clamp(up / m, 0.0, 1.0);
		// The bar, and its reflection: dimmer, fading as it goes down.
		let d = capsule(dx, up, m, r);
		let e = capsule(dx, down, m, r);
		light += (tone * (0.55 + 0.6 * along) + vec3f(0.9, 0.95, 1.0) * lit * lit * smoothstep(0.4, 1.0, along) * 0.9) * (edge(d) + exp(-max(d, 0.0) / 4.0) * 0.16 * u.glow);
		light += tone * (edge(e) + exp(-max(e, 0.0) / 4.0) * 0.1 * u.glow) * 0.36 * (1.0 - 0.8 * clamp(down / m, 0.0, 1.0));
		// The peak marks: a short cap over the bar, and its reflection.
		let mark = max(bar.y * u.tallest, m) + 3.5;
		let markInk = mix(tint, vec3f(1.0), 0.4) * (0.18 + 1.3 * lit) * u.peaks;
		light += markInk * (edge(cap(dx, up - mark, r)) + edge(cap(dx, down - mark, r)) * 0.22);
	}
	// The playhead: a fine bright line with a soft column of light round it,
	// reaching a little past the bar it is playing, dimmer in the reflection.
	let d = abs(p.x - u.play);
	let playing = barAt(clamp(floor((u.play - off) / u.step), 0.0, u.count - 1.0)).x * u.tallest;
	let reach = exp(-pow(abs(v) / (playing + 24.0), 8.0)) * select(1.0, 0.45, v < 0.0);
	light += mix(ink(u.play / W), vec3f(1.0), 0.55) * reach * (exp(-d * d / 0.7) * 1.5 + (exp(-d / 7.0) * 0.1 + exp(-d / 32.0) * 0.025) * u.glow);
	return present(light, frag);
}
`;

/** @typedef {import('./gpu-texture.js').Bytes} Bytes */

/**
 * The colour gradient both shaders read (`inks`), following the element's `data-colors`.
 *
 * @param {string[]} start The colours to start with.
 * @returns {{ on: (gpu: import('./gpu.js').Gpu) => Bytes, watch: (el: HTMLElement, stage: import('./gpu-stage.js').GpuStageHandle) => () => void }}
 *   `on` puts it on a device; `watch` fills it again when the element's colours change, redrawing a still frame, and
 *   returns what stops that.
 */
function inkGradient(start) {
	let colors = start;
	/** @type {Bytes | null} */
	let inks = null;
	/** Fills the gradient there is with the colours there are. */
	const fill = () => inks?.write(gradient(colors), GRADIENT, 1);
	return {
		on(gpu) {
			inks = gpuBytes(gpu);
			fill();
			return inks;
		},
		watch: (el, stage) =>
			watchColors(el, (next) => {
				colors = next.colors;
				fill();
				if (stage.still) stage.redraw();
			}),
	};
}

/**
 * Starts signal lines on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./waves.js').SignalLinesConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function signalLines(el, config) {
	const c = lineSettings(config);
	const motion = lineMotion(el, c, config.audio);
	const ink = inkGradient(c.colors);
	/** The sound's waveform. */
	let wave = /** @type {Bytes | null} */ (null);
	const { stage, stop } = createGpuStage(el, {
		shader: LINE_SHADER,
		uniforms: LINE_UNIFORMS,
		textures: { inks: 'linear', wave: 'linear' },
		scale: isMobileGpu() ? 0.75 : 1,
		setup({ gpu, set, bind, keep, still }) {
			set({ lines: c.lines, amplitude: c.amplitude, glow: c.glow, grain: c.grain, depth: c.depth, bend: c.bend, pulseInk: c.pulse });
			const inks = keep(ink.on(gpu));
			wave = keep(gpuBytes(gpu));
			bind({ inks: inks.view, wave: wave.view });
			return motion.listen(still);
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, bind, canvas, ratio, still }, now, dt) {
			const { wave: heard, ...frame } = motion.read({ width: canvas.width / ratio, height: canvas.height / ratio, still }, now, dt);
			if (heard && wave?.write(heard, WAVE_POINTS, 1)) bind({ wave: wave.view });
			set({ ...frame, ratio });
		},
	});
	if (!stage) return stop;
	const unwatch = ink.watch(el, stage);
	return () => {
		stop();
		unwatch();
	};
}

/**
 * Starts tuning wave bars on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./waves.js').WaveBarsConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function waveBars(el, config) {
	const c = barSettings(config);
	const motion = barMotion(el, c, config.audio);
	const ink = inkGradient(c.colors);
	/** The bars' heights and peak marks, and how many there are. */
	let bars = /** @type {Bytes | null} */ (null);
	let count = 0;
	const { stage, stop } = createGpuStage(el, {
		shader: BAR_SHADER,
		uniforms: BAR_UNIFORMS,
		textures: { inks: 'linear', bars: 'nearest' },
		setup({ gpu, set, bind, keep, still }) {
			set({ step: c.step, bar: c.bar, glow: c.glow, grain: c.grain, peaks: c.peaks });
			const inks = keep(ink.on(gpu));
			bars = keep(gpuBytes(gpu));
			bind({ inks: inks.view, bars: bars.view });
			return motion.listen(still);
		},
		resize({ set, canvas, ratio }) {
			count = motion.resize(canvas.width / ratio);
			set({ count, quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, bind, canvas, ratio, still }, now, dt) {
			const width = canvas.width / ratio;
			const height = canvas.height / ratio;
			const { bars: heights, pointer, play, seed } = motion.read({ width, height, still }, now, dt);
			if (bars?.write(heights, count, 1)) bind({ bars: bars.view });
			set({ ratio, seed, play, trail: width * 0.22, tallest: height * c.height, scrub: [pointer[0], pointer[2] * c.scrub] });
		},
	});
	if (!stage) return stop;
	const unwatch = ink.watch(el, stage);
	return () => {
		stop();
		unwatch();
	};
}
