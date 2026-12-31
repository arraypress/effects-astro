/**
 * @module @arraypress/effects-astro/wgsl
 *
 * The shader pieces more than one effect uses, in WGSL: the twins of
 * `GLSL_OKLAB` (./color.js), `GLSL_HASH33` (./hash-noise.js), `GLSL_QUIET`
 * (./glsl.js) and `GLSL_COVER` (./image.js), whose JavaScript halves are still
 * where they were. Same names, same arguments.
 */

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
