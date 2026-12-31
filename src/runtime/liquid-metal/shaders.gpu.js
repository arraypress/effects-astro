/**
 * @module @arraypress/effects-astro/liquid-metal/shaders.gpu
 *
 * The liquid metal's WGSL: the step of its wave simulation, and the render
 * that draws the logo as polished chrome in a studio.
 *
 * Both work in the logo's box (the area round it the simulation covers):
 * `uv` 0–1 across it with y up, and distances in box heights. The shape is
 * a distance field (../shape.js) as fine numbers (../fine.gpu.js), rows from
 * the top: 0.5 at the edge, rising inside. The simulation's state is a
 * height field (../height-field.gpu.js): the surface's height off its rest,
 * and its vertical speed.
 */

import { WGSL_OKLAB } from '../wgsl.js';
import { WGSL_FINE } from '../fine.gpu.js';
import { WGSL_HEIGHT_FIELD } from '../height-field.gpu.js';
import { MAX_BEADS } from './touch.js';

/** WGSL: `field(uv)`, the distance to the logo's edge in box heights: positive inside, negative outside. Reads the texture `sdf` and `u.spread`. */
const FIELD = `
fn field(uv: vec2f) -> f32 { return (fineAt(sdf, vec2f(uv.x, 1.0 - uv.y)).x - 0.5) * 2.0 * u.spread; }
`;

/**
 * One pass of a gaussian blur (`along`: one pixel along it): run across then
 * down over the byte field, it smooths the bytes' steps into ramps, which
 * the bevel's slope would otherwise show as stripes.
 */
export const SMOOTH = `
${WGSL_FINE}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	var sum = 0.0;
	var total = 0.0;
	for (var i = -8; i <= 8; i++) {
		let w = exp(-f32(i * i) / 18.0);
		sum += fineCell(source, vec2i(pos.xy) + vec2i(u.along) * i).x * w;
		total += w;
	}
	return finePack(vec2f(sum / total, 0.0));
}
`;

/**
 * One step of the wave (on ../height-field.gpu.js): a damped wave equation
 * on the height, with a spring pulling every cell back to its rest (the
 * surface tension that reforms the logo) and a little viscosity smoothing
 * the speed, so small ripples die first. Waves run only through the metal
 * (and just past its edge, where a swell pushes the outline out); elsewhere
 * they are damped away.
 */
export const STEP = `
${WGSL_HEIGHT_FIELD}
${FIELD}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / vec2f(textureDimensions(state));
	let s = waveState(vec2i(pos.xy));
	var h = s.x;
	// Metal is where the shape is, or where a swell has pushed its edge out to.
	let metal = smoothstep(-u.bevel * 1.5, 0.0, field(uv) + max(h, 0.0) * u.bulge);
	var v = s.y + waveForce(s) - wavePushes(uv);
	v *= mix(0.55, u.motion.z, metal);
	h = (h + v) * mix(0.8, 1.0, metal);
	return wavePack(h, v);
}
`;

/**
 * The render. The logo is a slab of metal seen from in front, a little in
 * perspective (`lens`), so its flat face reflects a sweep of the studio:
 * sky above the horizon, floor below, with the horizon's bright line across
 * it. Its edges round over in a quarter circle (`bevel` wide), so they
 * catch the softboxes round the room and darken where they turn away. The
 * waves tilt the surface and push the outline in or out; droplets are
 * spheres, drawn on top while they fly and melting into the edge as they
 * crawl back. Output is premultiplied: transparent round the logo, with a
 * soft shadow under it.
 */
export const RENDER = `
${WGSL_FINE}
${FIELD}
${WGSL_OKLAB}

const PI = 3.14159265;
const TAU = 6.2831853;
// How far the waves tilt the surface.
const WAVE_TILT = 0.5;

// A softbox: a bright panel with soft edges. at: azimuth, elevation, half
// width (radians), half height (elevation).
fn softbox(az: f32, el: f32, at: vec4f) -> f32 {
	let turn = az - at.x + PI;
	let da = abs(turn - TAU * floor(turn / TAU) - PI) / at.z;
	let de = abs(el - at.y) / at.w;
	let edge = pow(pow(da, 6.0) + pow(de, 6.0), 1.0 / 6.0);
	return 1.0 - smoothstep(0.7, 1.0, edge);
}

// The studio, in linear light, by the direction a reflection leaves in (y up,
// z towards the viewer): sky, a bright horizon, a dark floor, softboxes
// round the walls and a light overhead. The room turns slowly (u.spin), so
// the reflections glide.
fn studio(r: vec3f) -> vec3f {
	let el = r.y;
	let az = atan2(r.x, r.z) - u.spin;
	// The room is lit in front of the logo and dim behind it.
	let front = smoothstep(-0.8, 0.5, r.z);
	let sky = oklabToLinear(u.sky) * (0.05 + 0.75 * exp(-max(el, 0.0) * 4.0));
	var ground = oklabToLinear(u.ground) * (0.008 + 0.16 * (1.0 - smoothstep(-0.55, -0.03, el)));
	// A pool of light on the floor, a band across the lower face.
	let pool = (el + 0.21) / 0.07;
	ground += oklabToLinear(u.ground) * exp(-pool * pool) * 0.22;
	var col = mix(ground, sky, smoothstep(-0.006, 0.006, el)) * mix(0.25, 1.0, front);
	col += oklabToLinear(u.band) * (exp(-abs(el - 0.004) / 0.008) * 2.2 + exp(-abs(el) / 0.07) * 0.25) * mix(0.08, 1.0, front);
	col += 4.5 * softbox(az, el, vec4f(-0.95, 0.4, 0.42, 0.18));
	col += 6.0 * softbox(az, el, vec4f(1.3, 0.16, 0.12, 0.4));
	col += 2.5 * softbox(az, el, vec4f(2.7, 0.25, 0.35, 0.1));
	col += 2.2 * smoothstep(0.8, 0.96, el);
	return col;
}

// The key light: a small hard lamp, for the sharp glints on curves.
fn key(r: vec3f) -> f32 {
	let a = 0.75 + u.spin;
	let l = normalize(vec3f(sin(a) * 0.8, 0.6, cos(a) * 0.8));
	return pow(max(dot(r, l), 0.0), 1800.0) * 60.0;
}

// The metal at a point with a normal: the studio reflected, by Fresnel's
// law (the metal's colour face on, white at grazing angles), plus a faint
// film's colour where it turns away.
fn metalAt(n: vec3f, p: vec2f) -> vec3f {
	let eye = normalize(vec3f((p - u.centre) * u.lens, -1.0));
	let r = reflect(eye, n);
	let facing = clamp(dot(n, -eye), 0.0, 1.0);
	let f0 = oklabToLinear(u.metal);
	let fresnel = f0 + (1.0 - f0) * pow(1.0 - facing, 5.0);
	var col = (studio(r) + key(r)) * fresnel;
	let graze = pow(1.0 - facing, 3.0);
	col *= mix(vec3f(1.0), 0.8 + 0.2 * cos(TAU * (vec3f(0.0, 0.33, 0.67) + graze * 1.3 + 0.15)), graze * 0.5);
	return col;
}

// Linear light to the screen: a filmic curve (Narkowicz's ACES fit), then sRGB.
fn toScreen(light: vec3f) -> vec3f {
	let c = light * 0.9;
	return oklabToSrgb(clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)));
}

// The bevel's profile: a quarter circle from the edge (0) to the flat top
// (1); returns its height and its slope. The slope is capped just short of
// upright, so the outermost pixel does not flicker between reflections.
fn profile(along: f32) -> vec2f {
	let x = clamp(along, 0.0, 1.0);
	let s = sqrt(max(2.0 * x - x * x, 0.012));
	return vec2f(s, (1.0 - x) / s);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = (vec2f(pos.x, u.res.y - pos.y) / u.res - u.box.xy) / u.box.zw;
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return vec4f(0.0); }
	let box = vec2f(u.aspect, 1.0);
	let p = uv * box;
	let d = field(uv);
	if (d < -u.spread * 0.97 && u.beadCount == 0) { return vec4f(0.0); }

	// The rest shape's slope. A distance field's gradient is a unit vector,
	// so only its direction is read: the bytes' steps do not ripple the chrome.
	let e = 2.0 / vec2f(textureDimensions(sdf));
	let g = vec2f(field(uv + vec2f(e.x, 0.0)) - field(uv - vec2f(e.x, 0.0)), field(uv + vec2f(0.0, e.y)) - field(uv - vec2f(0.0, e.y)));
	let inward = g / max(length(g), 1e-6);

	// The waves: height off the rest, and its slope per box height.
	var h = 0.0;
	var gh = vec2f(0.0);
	if (u.waves > 0.5) {
		let s = 1.0 / vec2f(textureDimensions(state));
		h = fineAt(state, uv).x;
		gh = vec2f(fineAt(state, uv + vec2f(s.x, 0.0)).x - fineAt(state, uv - vec2f(s.x, 0.0)).x, fineAt(state, uv + vec2f(0.0, s.y)).x - fineAt(state, uv - vec2f(0.0, s.y)).x) / (2.0 * s * box);
	}

	// The outline, moved by the waves: a swell pushes it out, a dent pulls it in (and parts it).
	var de = d + h * u.bulge;
	var gde = inward + gh * u.bulge;
	var bevel = u.bevel;
	let under = clamp((field(uv + vec2f(0.0, 0.014)) + h * u.bulge + 0.05) / 0.06, 0.0, 1.0);
	let shadow = u.shadow * under * under * 0.6;

	// Droplets: those crawling back melt into the edge (a smooth union, so a
	// neck of metal reaches out to them); those in the air sit on top.
	var drop = vec3f(0.0, 0.0, 1.0);
	var dropCover = 0.0;
	var dropTop = -1.0;
	var shade = 0.0;
	for (var i = 0; i < u.beadCount; i++) {
		let b = u.beads[i];
		let off = p - b.xy;
		let len = length(off);
		if (b.w < 0.0) {
			let db = b.z - len;
			let k = b.z * 1.4;
			let m = clamp(0.5 + 0.5 * (db - de) / k, 0.0, 1.0);
			de = mix(de, db, m) + k * m * (1.0 - m);
			gde = mix(gde, -off / max(len, 1e-5), m);
			bevel = mix(bevel, b.z, m);
		} else {
			// Its shadow, cast down and wider the higher it flies.
			let below = off + vec2f(0.0, b.w * 0.5 + b.z * 0.4);
			shade = max(shade, exp(-dot(below, below) / (b.z * b.z * (1.2 + b.w * 60.0))) * 0.55);
			let cover = 1.0 - smoothstep(b.z - u.px, b.z + u.px, len);
			if (cover > 0.0 && b.w > dropTop) {
				let q = off / b.z;
				drop = vec3f(q, sqrt(max(1.0 - dot(q, q), 0.0)) + 0.05);
				dropCover = cover;
				dropTop = b.w;
			}
		}
	}

	// Premultiplied: the metal, a droplet over it, and the shadows under both.
	var drawn = vec4f(0.0);
	let cover = smoothstep(-u.px, u.px, de);
	if (cover > 0.0) {
		let slope = profile(de / bevel);
		let n = normalize(vec3f(-(gde * slope.y + gh * WAVE_TILT * bevel), 1.0));
		drawn = vec4f(toScreen(metalAt(n, p) * (1.0 - shade)), 1.0) * cover;
	}
	if (dropCover > 0.0) { drawn = vec4f(toScreen(metalAt(normalize(drop), p)), 1.0) * dropCover + drawn * (1.0 - dropCover); }
	drawn.a += max(shadow, shade) * (1.0 - drawn.a);
	return drawn;
}
`;

/** What the render reads, as `u.name`. */
export const RENDER_UNIFORMS = {
	box: 'vec4f', // the logo's box on the canvas, from the bottom left
	aspect: 'f32',
	centre: 'vec2f',
	lens: 'f32',
	px: 'f32', // a canvas pixel, in box heights
	bevel: 'f32',
	spread: 'f32',
	bulge: 'f32',
	waves: 'f32',
	spin: 'f32',
	shadow: 'f32',
	metal: 'vec3f',
	sky: 'vec3f',
	band: 'vec3f',
	ground: 'vec3f',
	beads: `array<vec4f, ${MAX_BEADS}>`,
	beadCount: 'i32',
};
