/**
 * @module @arraypress/effects-astro/wgsl
 *
 * The shader pieces more than one effect uses, in WGSL, with the JavaScript
 * that feeds them. Several are also functions here, for a still or a test:
 * the colours in ./color.js, the noise in ./hash-noise.js, the dither in
 * ./bayer.js and the crop in ./image.js. A piece that reads a setting takes
 * it as its last argument.
 */

import { parseColor, toOklab } from './color.js';

/** WGSL: `toOklab`, `fromOklab` and `oklabMix(a, b, t)`, with sRGB colours in and out. */
export const WGSL_OKLAB = `
fn oklabToLinear(c: vec3f) -> vec3f { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3f(2.4)), step(vec3f(0.04045), c)); }
fn oklabToSrgb(linear: vec3f) -> vec3f { let c = max(linear, vec3f(0.0)); return mix(c * 12.92, 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, step(vec3f(0.0031308), c)); }
fn toOklab(srgb: vec3f) -> vec3f {
	let c = oklabToLinear(srgb);
	let lms = pow(mat3x3f(0.4122214708, 0.2119034982, 0.0883024619, 0.5363325363, 0.6806995451, 0.2817188376, 0.0514459929, 0.1073969566, 0.6299787005) * c, vec3f(1.0 / 3.0));
	return mat3x3f(0.2104542553, 1.9779984951, 0.0259040371, 0.7936177850, -2.4285922050, 0.7827717662, -0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
fn fromOklab(lab: vec3f) -> vec3f {
	let lms = mat3x3f(1.0, 1.0, 1.0, 0.3963377774, -0.1055613458, -0.0894841775, 0.2158037573, -0.0638541728, -1.2914855480) * lab;
	return oklabToSrgb(mat3x3f(4.0767416621, -1.2684380046, -0.0041960863, -3.3077115913, 2.6097574011, -0.7034186147, 0.2309699292, -0.3413193965, 1.7076147010) * (lms * lms * lms));
}
fn oklabMix(a: vec3f, b: vec3f, t: f32) -> vec3f { return fromOklab(mix(toOklab(a), toOklab(b), t)); }
`;

/** WGSL: `hash33(p: vec3f) -> vec3f`, three values 0–1 from three inputs (Hash without Sine; the credit is in ./hash-noise.js). */
export const WGSL_HASH33 = `
fn hash33(p: vec3f) -> vec3f {
	var p3 = fract(p * vec3f(0.1031, 0.1030, 0.0973));
	p3 += dot(p3, p3.yxz + 33.33);
	return fract((p3.xxy + p3.yxx) * p3.zyx);
}
`;

/**
 * WGSL: `quietOpen(uv, quiet)`: 0 at the quiet area's centre rising to 1 at its edge and beyond. `quiet` is what
 * `quietUniform` gives (a `vec4f` uniform), and `uv` is centred, in units of the height and, as that is, y up. Dim by
 * `mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet))`.
 */
export const WGSL_QUIET = `
fn quietOpen(uv: vec2f, quiet: vec4f) -> f32 {
	return select(1.0, smoothstep(quiet.z * 0.06, quiet.z, length(uv - quiet.xy)), quiet.z > 0.0);
}
`;

/** WGSL: `coverUv(uv, scale)`, a 0–1 box coordinate to a picture's, cropped to cover (scale from `coverScale`). */
export const WGSL_COVER = `
fn coverUv(uv: vec2f, scale: vec2f) -> vec2f { return (uv - 0.5) * scale + 0.5; }
`;

/** WGSL: `hash(p)`, smooth value `noise(p)` and five-octave `fbm(p)`, each 0–1 from a `vec2f`. */
export const WGSL_NOISE = `
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
	let i = floor(p);
	let f = fract(p);
	let w = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), w.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
fn fbm(point: vec2f) -> f32 {
	var p = point;
	var v = 0.0;
	var a = 0.5;
	let m = mat2x2f(1.6, 1.2, -1.2, 1.6);
	for (var i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
	return v;
}
`;

/**
 * WGSL: `pal(t, colours)`, a palette looped through its three colours and back, eased, in sRGB. `colours` is what
 * `paletteUniform` gives, as an `array<vec3f, 3>` uniform (hand the setting a list of three lists: `paletteList`).
 * Includes WGSL_OKLAB.
 */
export const WGSL_PALETTE = `${WGSL_OKLAB}
fn pal(t: f32, colours: array<vec3f, 3>) -> vec3f {
	let x = fract(t) * 3.0;
	let k = smoothstep(0.0, 1.0, fract(x));
	if (x < 1.0) { return fromOklab(mix(colours[0], colours[1], k)); }
	if (x < 2.0) { return fromOklab(mix(colours[1], colours[2], k)); }
	return fromOklab(mix(colours[2], colours[0], k));
}
`;

/**
 * Flat colour channels (what `paletteUniform`, `gradientUniform` and the like give) as the list of threes a
 * `vec3f` array setting takes.
 *
 * @param {ArrayLike<number>} channels Three a colour.
 * @returns {number[][]} One list a colour.
 */
export function paletteList(channels) {
	return Array.from({ length: Math.floor(channels.length / 3) }, (_, i) => [channels[i * 3], channels[i * 3 + 1], channels[i * 3 + 2]]);
}

/** WGSL: `grad(p)`, a lattice point's gradient (−1 to 1), and `gnoise(p)`, gradient noise with a quintic fade, 0–1. */
export const WGSL_GRADIENT_NOISE = `
fn grad(p: vec2f) -> vec2f {
	var p3 = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
	p3 += dot(p3, p3.yzx + 33.33);
	return -1.0 + 2.0 * fract((p3.xx + p3.yz) * p3.zy);
}
fn gnoise(p: vec2f) -> f32 {
	let i = floor(p);
	let f = p - i;
	let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	let a = dot(grad(i), f);
	let b = dot(grad(i + vec2f(1.0, 0.0)), f - vec2f(1.0, 0.0));
	let c = dot(grad(i + vec2f(0.0, 1.0)), f - vec2f(0.0, 1.0));
	let d = dot(grad(i + vec2f(1.0, 1.0)), f - vec2f(1.0, 1.0));
	return 0.5 + 0.5 * mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
`;

/** WGSL: `noiseField(p, evo, wt)`, five octaves of gradient noise each warped by the sum so far, 0–1. Needs WGSL_GRADIENT_NOISE. */
export const WGSL_NOISE_FIELD = `
fn noiseField(p: vec2f, evo: f32, wt: f32) -> f32 {
	var warp = gnoise(p + wt * 0.04);
	var v = 0.0;
	var amp = 0.5;
	var freq = 1.0;
	for (var i = 0; i < 5; i++) {
		v += amp * gnoise(p * freq + vec2f(warp * 0.3, warp * 0.25) + evo * 0.06);
		amp *= 0.5;
		freq *= 2.07;
		warp = v;
	}
	return v;
}
`;

/** WGSL: `bayer8(cell)`, the 8 × 8 ordered-dither threshold 0–63/64 at a dot (it repeats every 8 dots). */
export const WGSL_BAYER = `
fn bayer2(a: vec2f) -> f32 { return fract(a.x * 0.5 + a.y * a.y * 0.75); }
fn bayer8(cell: vec2f) -> f32 {
	let c = floor(cell);
	let a = c - 8.0 * floor(c / 8.0);
	return bayer2(a) + bayer2(floor(a * 0.5)) * 0.25 + bayer2(floor(a * 0.25)) * 0.0625;
}
`;

/**
 * Three colours as `pal` takes them: in Oklab, so the shader mixes there.
 * Fewer than three repeat; more are cut to three.
 *
 * @param {string[]} colors CSS hex colours.
 * @returns {Float32Array} Nine channels.
 */
export function paletteUniform(colors) {
	return new Float32Array([0, 1, 2].flatMap((i) => toOklab(parseColor(colors[i % colors.length]))));
}

/**
 * A quiet area as `quietOpen` takes it.
 *
 * @param {{ x?: number, y?: number, radius?: number, depth?: number } | null | undefined} quiet
 *   Centre x/y (0–1 from the top left, default the middle), radius (a share
 *   of the height, default 0.8) and depth (0–1, default 0.72); none for no area.
 * @param {number} aspect The target's width over height.
 * @returns {[number, number, number, number]} Centre (centred uv), radius, depth; all 0 for none.
 */
export function quietUniform(quiet, aspect) {
	if (!quiet) return [0, 0, 0, 0];
	return [((quiet.x ?? 0.5) - 0.5) * aspect, 0.5 - (quiet.y ?? 0.5), quiet.radius ?? 0.8, quiet.depth ?? 0.72];
}
