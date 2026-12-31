/**
 * @module @arraypress/effects-astro/dither-field.gpu
 *
 * A field of slow noise in square dots, drawn with WebGPU: the shader and
 * what feeds it. The settings' defaults, the dither zones, the field in plain
 * JavaScript and the still are in ./dither-field.js.
 *
 * After `ripple_dither_bg`, a Processing sketch shared with the owner
 * (2026-11-20); the hashes are Dave Hoskins' Hash without Sine (MIT, © 2014
 * David Hoskins).
 */

import { createGpuStage } from './gpu-stage.js';
import { DITHER_DEFAULTS, ZONES, ditherColors, phaseOf } from './dither-field.js';
import { dotCanvas } from './dot-canvas.js';
import { WGSL_BAYER, WGSL_GRADIENT_NOISE, WGSL_NOISE_FIELD, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { ditherStill } from './dither-field.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** The element in dots, which may end part of the way through one. */
	size: 'vec2f',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Noise features across the width. */
	scale: 'f32',
	/** How hard the edges are. */
	contrast: 'f32',
	/** Shifts the whole field. */
	brightness: 'f32',
	/** Colour bands across the field; 0 blends smoothly. */
	steps: 'f32',
	/** How fast the field pans, noise features a second. */
	drift: 'vec2f',
	/** How fast the shapes morph. */
	evolve: 'f32',
	/** Where the field starts. */
	offset: 'vec2f',
	/** Where the rings start, widths from the top left. */
	origin: 'vec2f',
	/** How far a full ring lifts the contrast, rings across the width, and how fast they travel, widths a second. */
	ripple: 'vec3f',
	/** Where on the ring signal it starts. */
	phase: 'f32',
	/** The dim edge's colour, Oklab. */
	edge: 'vec3f',
	/** The bright core's colour, Oklab. */
	core: 'vec3f',
	/** The ground behind the dots, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/**
 * WGSL: `ripplePulse(s: f32)`, a smooth 1-D noise, 0–1, that the rings are
 * cut from (`ripplePulse` in ./dither-field.js is the same in JavaScript).
 * The Bayer threshold is WGSL_BAYER's.
 */
const WGSL_DITHER = `
${WGSL_BAYER}
fn hash11(n: f32) -> f32 {
	var p = fract(n * 0.1031);
	p *= p + 33.33;
	p *= p + p;
	return fract(p);
}
fn ripplePulse(s: f32) -> f32 {
	let i = floor(s);
	let f = s - i;
	let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return smoothstep(0.2, 0.8, mix(hash11(i), hash11(i + 1.0), w));
}
`;

/** The shader, run once a dot: the field and its rings there, and whether the dither lights it. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_GRADIENT_NOISE}
${WGSL_NOISE_FIELD}
${WGSL_DITHER}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// One pixel a dot, counted from the top left (the canvas may run a dot past the element).
	let cell = floor(pos.xy);
	// In widths, so the shapes keep their size whatever the shape of the target.
	let c = (cell + 0.5) / u.size.x;
	let t = u.time;
	var v = noiseField(c * u.scale + u.offset + u.drift * t, u.evolve * t, t);

	// The rings: a smooth noise of (t - d / travel), d bent by a slow turbulence.
	let ws = gnoise(c * ${ZONES.warpScale.toFixed(1)} + u.offset.yx + u.drift * 0.4 * t) - 0.5;
	let d = distance(c + ws * ${ZONES.warp.toFixed(1)}, u.origin);
	let s = (t * u.ripple.z - d) * u.ripple.y + u.phase;
	let band = 0.5 + 0.5 * cos(6.2831853 * s);
	let ring = ripplePulse(s) * band * band * (1.0 - smoothstep(${ZONES.fadeFrom.toFixed(1)}, ${ZONES.fadeTo.toFixed(1)}, d));
	v = clamp((v - 0.5) * (u.contrast + ring * u.ripple.x) + 0.5 + u.brightness + ring * u.ripple.x * ${(ZONES.lift / ZONES.gain).toFixed(4)}, 0.0, 1.0);

	let q = vec2f(c.x - 0.5, (0.5 * u.size.y - (cell.y + 0.5)) / u.size.x) * u.size.x / u.size.y;
	v *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));

	// Dots from the edge in, packing tighter toward the core; solid from the core on.
	let near = smoothstep(${ZONES.edge}, ${ZONES.core}, v);
	let dots = step(bayer8(cell), v + ${ZONES.bias} + near * ${ZONES.inner});
	let fuzz = grad(cell + 17.0).x * ${ZONES.fuzz};
	let lit = mix(dots, 1.0, step(${ZONES.core}, v)) * step(${ZONES.edge} + fuzz, v);

	let tone = select(v, floor(v * u.steps + 0.5) / u.steps, u.steps > 0.5);
	let col = fromOklab(mix(u.edge, u.core, smoothstep(0.35, 0.75, tone)));
	return vec4f(col * lit + u.bg.rgb * u.bg.a * (1.0 - lit), lit + u.bg.a * (1.0 - lit));
}
`;

/**
 * Starts the field on an element: a canvas inside it (its first), one
 * pixel a dot, scaled up to cover it with square pixels.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./dither-field.js').DitherFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ditherField(el, config) {
	const o = { ...DITHER_DEFAULTS, ...config };
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [edge, core] = ditherColors(config).map(lab);
	const dots = dotCanvas(el, Math.max(0.5, o.dot));
	const start = frameNow();
	const canvas = el.querySelector('canvas');

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		// One pixel a dot already: never lower it further.
		adaptive: false,
		scale: dots.scale,
		setup({ set }) {
			set({
				scale: o.scale,
				contrast: o.contrast,
				brightness: o.brightness,
				steps: o.steps,
				drift: o.drift,
				evolve: o.evolve,
				offset: config.offset ?? [0, 0],
				ripple: [ZONES.gain * Math.max(0, o.ripple), o.rings, o.rippleSpeed],
				phase: phaseOf(config.offset),
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize(run) {
			const [w, h] = dots.fit(run);
			run.set({ size: [w, h], origin: [o.origin[0], (o.origin[1] * h) / w], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), edge, core });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[edge, core] = ditherColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		dots.clear(canvas);
	};
}
