/**
 * @module @arraypress/effects-astro/ascii-noise.gpu
 *
 * A field of slow noise drawn as a grid of monospace characters, drawn with
 * WebGPU: the shader and what feeds it. The settings' defaults, the ramps and
 * the same field in plain JavaScript are in ./ascii-noise.js.
 *
 * After `ascii_noise_bg`, a Processing sketch shared with the owner
 * (2026-11-20); the lattice hash is Dave Hoskins' Hash without Sine (MIT,
 * © 2014 David Hoskins).
 */

import { createGpuStage } from './gpu-stage.js';
import { NOISE_DEFAULTS, noiseColors, rampOf } from './ascii-noise.js';
import { WGSL_GLYPHS, gpuGlyphs } from './glyphs.gpu.js';
import { WGSL_GRADIENT_NOISE, WGSL_NOISE_FIELD, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** A character cell, canvas px. */
	cell: 'vec2f',
	/** How many glyphs the ramp holds. */
	count: 'f32',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Noise features across the width. */
	scale: 'f32',
	/** How hard the edges are. */
	contrast: 'f32',
	/** Shifts the whole field. */
	brightness: 'f32',
	/** How fast the sample window pans, widths a second. */
	drift: 'vec2f',
	/** How fast the shapes morph. */
	evolve: 'f32',
	/** Where the sample window starts. */
	offset: 'vec2f',
	/** The quietest cells' colour, Oklab. */
	lo: 'vec3f',
	/** The loudest's, Oklab. */
	hi: 'vec3f',
	/** The ground behind the type, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: the field at the middle of a pixel's cell, and the character that stands for it. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_GLYPHS}
${WGSL_GRADIENT_NOISE}
${WGSL_NOISE_FIELD}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Cells counted from the top left, as the text still lays them.
	let px = pos.xy;
	let cell = floor(px / u.cell);
	let centre = (cell + 0.5) * u.cell;
	// The field in widths, so its features keep their size whatever the shape.
	let p = (centre / u.res.x) * u.scale + u.offset + u.drift * u.time;
	var v = noiseField(p, u.evolve * u.time, u.time);
	v = clamp((v - 0.5) * u.contrast + 0.5 + u.brightness, 0.0, 1.0);
	let q = vec2f(centre.x - 0.5 * u.res.x, 0.5 * u.res.y - centre.y) / u.res.y;
	v *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	let last = u.count - 1.0;
	let index = min(floor(v * u.count), last);
	let k = index / last;
	let a = glyph(fract(px / u.cell), k, u.count);
	let col = fromOklab(mix(u.lo, u.hi, k));
	return vec4f(col * a + u.bg.rgb * u.bg.a * (1.0 - a), a + u.bg.a * (1.0 - a));
}
`;

/**
 * Starts the noise on an element: a canvas inside it (its first), filling
 * it. With a `font`, the font is loaded before the glyphs are drawn.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./ascii-noise.js').AsciiNoiseConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function asciiNoise(el, config) {
	const o = { ...NOISE_DEFAULTS, ...config };
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [lo, hi] = noiseColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { glyphs: 'linear' },
		still: speed <= 0,
		async setup({ gpu, set, bind, keep }) {
			const strip = keep(await gpuGlyphs(gpu, rampOf(config.glyphs).join(''), { font: config.font, aspect: o.aspect }));
			bind({ glyphs: strip.view });
			set({
				count: strip.count,
				scale: o.scale,
				contrast: o.contrast,
				brightness: o.brightness,
				drift: o.drift,
				evolve: o.evolve,
				offset: config.offset ?? [0, 0],
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, canvas, ratio }) {
			const w = config.cols ? canvas.width / config.cols : (config.cell ?? 14) * ratio * o.aspect;
			set({ cell: [w, w / o.aspect], quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), lo, hi });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[lo, hi] = noiseColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
