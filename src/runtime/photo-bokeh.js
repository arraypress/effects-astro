/**
 * @module @arraypress/effects-astro/photo-bokeh
 *
 * A photo seen through a lens racking its focus: the plane of focus sweeps
 * slowly from near to far and back, so one part of the picture sharpens while
 * the rest melts into soft blur, and out-of-focus lights (soft filled glows,
 * round or six-bladed, tinted from the photo's highlights and brighter where
 * they cross them) drift slowly upward through it. Made for flowers and close
 * portraits behind a mark: no pointer, the copy sharp in front.
 *
 * There is no depth map, so the depth is a guess from the picture itself:
 * its blurred brightness and colour (the bright, saturated subject nearer)
 * and where it sits (lower nearer), so the blur follows the picture's forms
 * rather than lying flat over it. The blur is a golden-angle disc of taps
 * read from the photo's mipmaps, so a wide blur stays smooth and cheap.
 *
 * The focus and the lights are here in plain JavaScript too (`focusAt`,
 * `blurAt`, `discAt`). Transparent until the photo has loaded (the element's
 * own still shows), then opaque; with prefers-reduced-motion (or `speed: 0`)
 * one still frame. Without WebGPU nothing is drawn.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { gpuImage } from './texture.js';
import { WGSL_COVER, WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';

/**
 * @typedef {'round' | 'blades'} BokehShape
 *
 * @typedef {object} PhotoBokehConfig
 * @property {string} src The photo (same origin, or served for CORS).
 * @property {number} [blur=0.03] The widest blur, a share of the height.
 * @property {number} [rate=0.06] How fast the focus racks, cycles a second.
 * @property {number} [near=0.55] How much the depth guess leans on the picture (its brightness and colour) against its height in the frame, 0–1.
 * @property {number} [discs=6] Out-of-focus lights drifting through it, up to 12; 0 for none.
 * @property {number} [size=0.11] Their radius, a share of the height.
 * @property {number} [glow=0.35] How bright they are.
 * @property {BokehShape} [shape='round'] Round lights, or six-bladed ones.
 * @property {number} [drift=0.02] How fast they rise, heights a second.
 * @property {number} [vignette=0.35] Darkening toward the edges; 0 for none.
 * @property {number} [grain=0.04] Fine grain over all of it; 0 for none.
 * @property {number} [seed=0] Where the focus and the lights start, so two cards differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed a little for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults, shared by the shader and the JS twin. */
export const BOKEH_DEFAULTS = {
	blur: 0.03,
	rate: 0.06,
	near: 0.55,
	discs: 6,
	size: 0.11,
	glow: 0.35,
	shape: /** @type {BokehShape} */ ('round'),
	drift: 0.02,
	vignette: 0.35,
	grain: 0.04,
	seed: 0,
};

/** The most lights the shader draws. */
export const MAX_DISCS = 12;

/**
 * The settings, filled with the defaults.
 *
 * @param {Partial<PhotoBokehConfig>} config The settings.
 * @returns {typeof BOKEH_DEFAULTS & { speed: number }} The settings.
 */
const bokehSettings = (config) => ({ ...BOKEH_DEFAULTS, speed: 1, ...config });

/**
 * Where the plane of focus is: a depth from 0 (far) to 1 (near), sweeping back and forth.
 *
 * @param {Partial<PhotoBokehConfig>} config The settings.
 * @param {number} t Seconds (already at its speed).
 * @returns {number} The depth in focus.
 */
export function focusAt(config, t) {
	const o = bokehSettings(config);
	return 0.5 + 0.45 * Math.sin(2 * Math.PI * t * o.rate + o.seed * 1.7);
}

/**
 * How soft a point is: nothing at the plane of focus, the widest blur well away from it.
 *
 * @param {Partial<PhotoBokehConfig>} config The settings.
 * @param {number} depth The point's depth, 0 (far) to 1 (near).
 * @param {number} t Seconds.
 * @returns {number} The blur's radius, a share of the height.
 */
export function blurAt(config, depth, t) {
	const o = bokehSettings(config);
	const d = Math.abs(depth - focusAt(config, t));
	const k = Math.min(1, Math.max(0, (d - 0.04) / 0.36));
	return o.blur * k * k * (3 - 2 * k);
}

/**
 * Where an out-of-focus light is: rising slowly, swaying, wrapping round from the bottom.
 *
 * @param {Partial<PhotoBokehConfig>} config The settings.
 * @param {number} i Which light.
 * @param {number} t Seconds.
 * @returns {{ x: number, y: number, r: number }} Its centre (0–1 from the top left of the frame) and radius (heights).
 */
export function discAt(config, i, t) {
	const o = bokehSettings(config);
	const h = (n) => {
		const s = Math.sin((i + 1) * 12.9898 + n * 78.233 + o.seed * 3.1) * 43758.5453;
		return s - Math.floor(s);
	};
	const rise = o.drift * (0.6 + h(2) * 0.8);
	const y = 1.15 - ((h(1) * 1.3 + t * rise) % 1.3);
	const x = h(0) + 0.03 * Math.sin(t * 0.4 + i * 1.9);
	return { x, y, r: o.size * (0.6 + h(3) * 0.8) };
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGPU: the photo itself, covering.
 *
 * @param {Pick<PhotoBokehConfig, 'src'>} config The settings.
 * @returns {string} The CSS background.
 */
export function photoBokehStill(config) {
	return `center / cover no-repeat url(${JSON.stringify(config.src)})`;
}

/**
 * The photo's brightest, most coloured pixels, for the lights' tints: four, from a small copy of it.
 *
 * @param {ArrayLike<number>} rgba The small copy's pixels, RGBA 0–255.
 * @returns {[number, number, number][]} Four colours, 0–1 (lightened, so a light reads as light).
 */
export function highlightTints(rgba) {
	const px = [];
	for (let i = 0; i < rgba.length; i += 4) {
		const r = rgba[i] / 255,
			g = rgba[i + 1] / 255,
			b = rgba[i + 2] / 255;
		const l = 0.299 * r + 0.587 * g + 0.114 * b;
		const sat = Math.max(r, g, b) - Math.min(r, g, b);
		px.push({ c: [r, g, b], score: l + sat * 0.6 });
	}
	px.sort((a, b) => b.score - a.score);
	const picks = [];
	for (const p of px) {
		if (picks.length === 4) break;
		if (picks.every((q) => Math.hypot(q[0] - p.c[0], q[1] - p.c[1], q[2] - p.c[2]) > 0.18)) picks.push(p.c);
	}
	while (picks.length < 4) picks.push(picks[0] ?? [1, 0.9, 0.8]);
	return picks.map((c) => /** @type {[number, number, number]} */ (c.map((v) => Math.min(1, v * 0.6 + 0.4))));
}

/** The width and height of the copy of the photo its highlights are picked from, in pixels. */
const TINT_COPY = 24;

/**
 * The lights' tints for a loaded photo: `highlightTints` of a small copy of it.
 *
 * @param {CanvasImageSource} image The photo.
 * @returns {[number, number, number][]} Four colours, 0–1.
 */
function photoTints(image) {
	const small = document.createElement('canvas');
	small.width = TINT_COPY;
	small.height = TINT_COPY;
	const context = /** @type {CanvasRenderingContext2D} */ (small.getContext('2d', { willReadFrequently: true }));
	context.drawImage(image, 0, 0, TINT_COPY, TINT_COPY);
	return highlightTints(context.getImageData(0, 0, TINT_COPY, TINT_COPY).data);
}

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
 * @param {PhotoBokehConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function photoBokeh(el, config) {
	const o = bokehSettings(config);
	const start = frameNow();
	let imageAspect = 1;
	/** Loaded once, whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let photo = null;

	return createStage(el, {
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
