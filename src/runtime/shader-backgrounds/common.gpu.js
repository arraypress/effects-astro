/**
 * @module @arraypress/effects-astro/shader-backgrounds/common.gpu
 *
 * What every shader background shader starts with, in WGSL: the noise they
 * share, a rotation, a vortex, and `premultiply`.
 *
 * The noise is the shader backgrounds' own (`hash`, value noise `vnoise`, and a
 * five-octave `fbm` without rotation between octaves), not wgsl.js's: the
 * two give different fields, and every shader background was tuned against this one.
 *
 * Each shader names the settings it reads, as `u.name`, out of these (set by
 * shader-background.gpu.js), besides `u.res`, the canvas size in pixels:
 *
 * - `time`: seconds since it started, times `speed`.
 * - `clock`: seconds since it started, whatever the `speed` (0 when
 *   still), for what keeps real time, such as grain.
 * - `colors`: the four colours, 0–1. Only mesh-gradient, grain-gradient and
 *   silk read the last.
 * - `intensity`: the strength, 0–2.
 * - `mouse`: the smoothed pointer, 0–1 from the bottom left (the middle when idle).
 * - `pointer`: how present the pointer is, eased 0–1 (0 when it is away,
 *   still, or not `interactive`).
 *
 * Each shader works out a straight colour and an alpha that follows its
 * brightness, so dark pixels let the page through, and hands them to
 * `premultiply` for the stage's premultiplied canvas.
 */

/** WGSL: the shader backgrounds' noise, rotation, vortex, `fromBottom` and `premultiply`. */
export const SHADER_BACKGROUND_WGSL = `
// A random number, 0-1, for a point.
fn hash(point: vec2f) -> f32 {
	var p = fract(point * vec2f(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}
// Smooth value noise, 0-1.
fn vnoise(p: vec2f) -> f32 {
	let i = floor(p);
	var f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	let a = hash(i);
	let b = hash(i + vec2f(1.0, 0.0));
	let c = hash(i + vec2f(0.0, 1.0));
	let d = hash(i + vec2f(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Five octaves of it, about 0-1.
fn fbm(point: vec2f) -> f32 {
	var p = point;
	var v = 0.0;
	var a = 0.5;
	for (var i = 0; i < 5; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
	return v;
}
// Rotates p about the origin by a radians.
fn rot(p: vec2f, a: f32) -> vec2f {
	let s = sin(a);
	let c = cos(a);
	return mat2x2f(c, -s, s, c) * p;
}
// A vortex: turns hardest at the centre, falling to nothing by the edge, so it reads as a swirl rather than a spin.
fn swirl(p: vec2f, amt: f32) -> vec2f { return rot(p, amt * (1.0 - smoothstep(0.0, 0.9, length(p)))); }
// A pixel's place with its height from the bottom, as the shaders and the pointer measure it.
fn fromBottom(pos: vec4f) -> vec2f { return vec2f(pos.x, u.res.y - pos.y); }
// A straight colour and alpha as the premultiplied canvas takes them (each clamped to 0-1 first, as a straight canvas would).
fn premultiply(color: vec3f, alpha: f32) -> vec4f {
	let a = clamp(alpha, 0.0, 1.0);
	return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)) * a, a);
}
`;
