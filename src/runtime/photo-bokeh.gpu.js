/**
 * @module @arraypress/effects-astro/photo-bokeh.gpu
 *
 * Draws the photo of ./photo-bokeh.js, seen through a lens racking its
 * focus. The settings, the lights' tints and the still are in that file; here
 * are the shader and what feeds it.
 *
 * The canvas stays clear until the photo is on the GPU, so the element's own
 * still (the same photo) shows until there is something to draw, and stays if
 * the photo can't be loaded.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { gpuImage } from './gpu-texture.js';
import { bokehSettings, photoTints, MAX_DISCS } from './photo-bokeh.js';
import { WGSL_COVER, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { quietUniform } from './glsl.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';

export { photoBokehStill } from './photo-bokeh.js';

/** What the shader reads, as `u.name`. Those named after a setting are that setting. */
const UNIFORMS = {
	time: 'f32', // seconds, at its speed
	scale: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	texH: 'f32', // the photo's height, pixels
	blur: 'f32',
	rate: 'f32',
	near: 'f32',
	discs: 'f32',
	size: 'f32',
	glow: 'f32',
	blades: 'f32', // 1 for six-bladed lights, 0 for round ones
	drift: 'f32',
	vignette: 'f32',
	grain: 'f32',
	seed: 'f32',
	quiet: 'vec4f', // `quietUniform`
	tint: 'array<vec3f, 4>', // the lights' colours, sRGB
};

/** The fragment shader: the photo blurred by its guessed depth, then the lights, the vignette and the grain. */
const SHADER = `
${WGSL_COVER}
${WGSL_QUIET}
${WGSL_HASH33}

// the photo at a box point (0-1, y down), read at a softness (its mipmap bias)
fn at(uv: vec2f, bias: f32) -> vec3f { return textureSampleBias(photo, photoSampler, coverUv(uv, u.scale), bias).rgb; }

// a guess at how near a point is: its blurred brightness and colour (the lit, saturated subject nearer), and its height
fn depthAt(uv: vec2f) -> f32 {
	let c = at(uv, 5.0);
	let l = dot(c, vec3f(0.299, 0.587, 0.114));
	let sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
	let picture = clamp(l * 0.85 + sat * 0.6, 0.0, 1.0);
	return clamp(mix(uv.y, picture, u.near), 0.0, 1.0);
}

fn hash1(n: f32) -> f32 { return fract(sin(n * 12.9898 + u.seed * 3.1) * 43758.5453); }

// one out-of-focus light: a soft, filled glow (brightest in its middle, no ring at its edge), round or six-bladed
fn disc(p: vec2f, c: vec2f, r: f32) -> f32 {
	let d = p - c;
	var dist = length(d);
	if (u.blades > 0.5) {
		let a = atan2(d.y, d.x);
		let k = 3.14159265 / 6.0;
		dist *= cos(k) / cos(a - 2.0 * k * floor(a / (2.0 * k)) - k); // the angle is negative over half the light: not %
	}
	let x = dist / r;
	return exp(-x * x * 1.6) * (1.0 - smoothstep(0.9, 1.3, x));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let uv = px / u.res;
	let aspect = u.res.x / u.res.y;

	let focus = 0.5 + 0.45 * sin(6.2831853 * u.time * u.rate + u.seed * 1.7);
	let depth = depthAt(uv);
	let k = smoothstep(0.04, 0.4, abs(depth - focus));
	let radius = u.blur * k; // heights
	// a golden-angle disc of taps, read from the mipmap whose texels match their spacing
	var sum = vec3f(0.0);
	let bias = clamp(log2(max(radius * u.texH / 3.0, 1.0)), 0.0, 6.0);
	const TAPS = 20;
	for (var i = 0; i < TAPS; i++) {
		let f = (f32(i) + 0.5) / f32(TAPS);
		let a = f32(i) * 2.39996323;
		let off = vec2f(cos(a), sin(a)) * sqrt(f) * radius;
		sum += at(uv + vec2f(off.x / aspect, off.y), bias);
	}
	var col = sum / f32(TAPS);

	// the lights drift through, tinted from the photo's highlights, added like light
	let p = vec2f(uv.x * aspect, uv.y);
	var lights = vec3f(0.0);
	for (var i = 0; i < ${MAX_DISCS}; i++) {
		if (f32(i) >= u.discs) { break; }
		let fi = f32(i) + 1.0;
		let rise = u.drift * (0.6 + hash1(fi * 7.0 + 2.0) * 0.8);
		let sunk = hash1(fi * 7.0 + 1.0) * 1.3 + u.time * rise;
		let y = 1.15 - (sunk - 1.3 * floor(sunk / 1.3));
		let x = hash1(fi * 7.0) + 0.03 * sin(u.time * 0.4 + f32(i) * 1.9);
		let r = u.size * (0.6 + hash1(fi * 7.0 + 3.0) * 0.8);
		lights += u.tint[i % 4] * disc(p, vec2f(x * aspect, y), r) * (0.5 + 0.5 * hash1(fi * 7.0 + 5.0));
	}
	// brighter where they pass over the photo's own highlights, as light out of focus would be
	let lum = dot(col, vec3f(0.299, 0.587, 0.114));
	col = 1.0 - (1.0 - col) * (1.0 - clamp(lights * u.glow * (0.75 + lum * 1.6), vec3f(0.0), vec3f(1.0)));

	// a little quieter where the copy sits, darker toward the edges, and grain
	let q = vec2f((uv.x - 0.5) * aspect, 0.5 - uv.y);
	col *= mix(1.0 - u.quiet.w * 0.45, 1.0, quietOpen(q, u.quiet));
	let v = length((uv - 0.5) * vec2f(aspect, 1.0));
	col *= 1.0 - u.vignette * smoothstep(0.35, 0.95, v);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the rack focus on an element: a canvas inside it (its first), the photo loaded from `src`.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./photo-bokeh.js').PhotoBokehConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function photoBokeh(el, config) {
	const o = bokehSettings(config);
	const start = frameNow();
	let imageAspect = 1;
	/** Loaded once, whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let photo = null;

	return createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { photo: 'linear' },
		alpha: true,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		async setup({ gpu, set, bind, keep }) {
			set({
				blur: o.blur,
				rate: o.rate,
				near: o.near,
				discs: Math.min(MAX_DISCS, Math.max(0, o.discs)),
				size: o.size,
				glow: o.glow,
				blades: o.shape === 'blades',
				drift: o.drift,
				vignette: o.vignette,
				grain: o.grain,
				seed: o.seed,
			});
			const image = await (photo ??= loadImage(config.src));
			imageAspect = image.naturalWidth / image.naturalHeight;
			// the lights take the photo's highlights
			set({ texH: image.naturalHeight, tint: photoTints(image) });
			bind({ photo: keep(await gpuImage(gpu, image, { mipmap: true })).view });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			set({ scale: coverScale(imageAspect, aspect), quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, o.speed) });
		},
	}).stop;
}
