/**
 * @module @arraypress/effects-astro/ink-field/shaders.gpu
 *
 * The ink field's WGSL: the passes of its stable-fluids sim, and the
 * display that draws the dye as ink in water, lit by a lamp.
 *
 * Adapted from Trirat's ink shader for LumiThemes (smoke-sim.ts), itself
 * ported from a reference stable-fluids sim (Jos Stam's Stable Fluids). The
 * look is his, unchanged but for the display's `gain` (the sound it follows
 * brightening it).
 *
 * Velocity is in grid cells per second. Every field has y up: its first
 * row is the element's bottom.
 *
 * Dye channels: r is the ink's density, g its density times a palette
 * phase, b its density times a stripe pattern. The display maps the phase
 * through the live palette, so new colours reach ink already on screen.
 */

import { WGSL_NOISE } from '../wgsl.js';
import { WGSL_CELL } from '../fluid.gpu.js';

/** Moves a quantity along the velocity, and lets it decay to `keep` of itself. */
export const ADVECT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = cellAt(pos, textureDimensions(field)).uv;
	let v = textureSampleLevel(velocity, velocitySampler, uv, 0.0).xy;
	let at = clamp(uv - v / vec2f(textureDimensions(velocity)) * u.dt, vec2f(0.0), vec2f(1.0));
	return u.keep * textureSampleLevel(field, fieldSampler, at, 0.0);
}
`;

/** The velocity's divergence: how much flows out of each cell. */
export const DIVERGENCE = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(velocity, velocitySampler, cell.l, 0.0).x;
	let r = textureSampleLevel(velocity, velocitySampler, cell.r, 0.0).x;
	let b = textureSampleLevel(velocity, velocitySampler, cell.b, 0.0).y;
	let t = textureSampleLevel(velocity, velocitySampler, cell.t, 0.0).y;
	return vec4f(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}
`;

/** One Jacobi iteration of the pressure solve. */
export const PRESSURE = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(pressure));
	let l = textureSampleLevel(pressure, pressureSampler, cell.l, 0.0).x;
	let r = textureSampleLevel(pressure, pressureSampler, cell.r, 0.0).x;
	let b = textureSampleLevel(pressure, pressureSampler, cell.b, 0.0).x;
	let t = textureSampleLevel(pressure, pressureSampler, cell.t, 0.0).x;
	let d = textureSampleLevel(divergence, divergenceSampler, cell.uv, 0.0).x;
	return vec4f((l + r + b + t - d) * 0.25, 0.0, 0.0, 1.0);
}
`;

/** Subtracts the pressure's gradient, leaving the velocity divergence-free. */
export const GRADIENT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(pressure, pressureSampler, cell.l, 0.0).x;
	let r = textureSampleLevel(pressure, pressureSampler, cell.r, 0.0).x;
	let b = textureSampleLevel(pressure, pressureSampler, cell.b, 0.0).x;
	let t = textureSampleLevel(pressure, pressureSampler, cell.t, 0.0).x;
	return vec4f(textureSampleLevel(velocity, velocitySampler, cell.uv, 0.0).xy - 0.5 * vec2f(r - l, t - b), 0.0, 1.0);
}
`;

/** The velocity's curl. */
export const CURL = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(velocity, velocitySampler, cell.l, 0.0).y;
	let r = textureSampleLevel(velocity, velocitySampler, cell.r, 0.0).y;
	let b = textureSampleLevel(velocity, velocitySampler, cell.b, 0.0).x;
	let t = textureSampleLevel(velocity, velocitySampler, cell.t, 0.0).x;
	return vec4f(0.5 * (r - l - (t - b)), 0.0, 0.0, 1.0);
}
`;

/** Vorticity confinement: pushes along the curl, so eddies keep turning. */
export const VORTICITY = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = abs(textureSampleLevel(curl, curlSampler, cell.l, 0.0).x);
	let r = abs(textureSampleLevel(curl, curlSampler, cell.r, 0.0).x);
	let b = abs(textureSampleLevel(curl, curlSampler, cell.b, 0.0).x);
	let t = abs(textureSampleLevel(curl, curlSampler, cell.t, 0.0).x);
	let c = textureSampleLevel(curl, curlSampler, cell.uv, 0.0).x;
	let eta = normalize(vec2f(t - b, r - l) + 1e-5);
	let f = u.strength * vec2f(eta.y, -eta.x) * c;
	return vec4f(textureSampleLevel(velocity, velocitySampler, cell.uv, 0.0).xy + f * u.dt, 0.0, 1.0);
}
`;

/** Adds a soft round splat to a field: velocity in xy, or ink laid in stripes. */
export const SPLAT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = cellAt(pos, textureDimensions(field)).uv;
	var d = uv - u.at;
	d.x *= u.aspect;
	let g = exp(-dot(d, d) / (u.radius * u.radius));
	// Z is laid down in stripes (angle, frequency): layers inside the ink that
	// the flow then stretches into folds. Velocity splats put nothing in Z.
	let dir = vec2f(cos(u.stripe.x), sin(u.stripe.x));
	let s = 0.5 + 0.5 * sin(dot(d, dir) * u.stripe.y + u.stripe.x * 7.0);
	return vec4f(textureSampleLevel(field, fieldSampler, uv, 0.0).xyz + g * vec3f(u.value.xy, u.value.z * s), 1.0);
}
`;

/**
 * Ink in water, lit by the palette. The dye is read as the amount of ink in
 * the light's path: soft pale veils where it is thin, deep saturated cores
 * where it is thick, clear water between. It stands as a surface, lit by one
 * lamp (a point above the plane): wrapped diffuse, soft shade from ink in
 * front, light coming through the thin parts, and only the faintest sheen.
 * `gain` brightens it all (0 for as is).
 *
 * Tunable, at the top: BUMP (how steep the ink's surface is), LAMP_Z (how
 * high the lamp hangs), AMBIENT (light left on the shadowed side) and SHEEN.
 */
export const DISPLAY = `
// Tunable: how steep the ink's surface is, how high the lamp hangs, how much
// of the ambient light is left on the shadowed side, and the (very soft) sheen.
const BUMP = 0.05;
const LAMP_Z = 0.5;
const AMBIENT = 0.38;
const SHEEN = 0.08;

// How much ink stands at a point: its amount and its layers.
fn thick(q: vec2f) -> f32 {
	let d = textureSampleLevel(dye, dyeSampler, q, 0.0);
	return 0.75 * d.r + 0.5 * d.b;
}

${WGSL_NOISE}
// The palette looped through its three colours and back, eased.
fn pal(t: f32) -> vec3f {
	let x = fract(t) * 3.0;
	let k = smoothstep(0.0, 1.0, fract(x));
	if (x < 1.0) { return mix(u.pal[0], u.pal[1], k); }
	if (x < 2.0) { return mix(u.pal[1], u.pal[2], k); }
	return mix(u.pal[2], u.pal[0], k);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// y up from here on, as the ink and the lamp have it
	let px = vec2f(pos.x, u.res.y - pos.y);
	let screen = px / u.res;
	let uv = (px - 0.5 * u.res) / u.res.y;
	let t = u.time * 0.05;

	// A light warp only: the sim makes the tendrils, this roughs them a little.
	let w = vec2f(fbm(uv * 3.2 + vec2f(0.0, t * 2.0)), fbm(uv * 3.2 + vec2f(5.2, -t * 2.0))) - 0.5;
	let q = screen + w * 0.014;
	let laid = textureSampleLevel(dye, dyeSampler, q, 0.0);

	// How much ink is in the light's path. Clear water stays clear (the floor),
	// thin ink is a pale veil, thick ink is deep and nearly opaque.
	var ink = 1.0 - exp(-laid.r * 2.1);
	ink = smoothstep(0.02, 1.0, ink);
	// The layers inside the ink (Z of the dye, as a share of what is there).
	let stri = clamp(laid.b / max(laid.r, 1e-3), 0.0, 1.2);
	ink *= 0.72 + 0.4 * stri;
	ink *= 0.94 + 0.12 * fbm(uv * 6.0 + w * 3.0 + t * 2.0);

	// The ink as a surface: its thickness is the height, and the lamp lights
	// it. Sampled a texel and a half out, so the dye's grid does not show.
	let e = 1.5 / vec2f(textureDimensions(dye));
	let h = thick(q);
	let slope = vec2f(thick(q + vec2f(e.x, 0.0)) - thick(q - vec2f(e.x, 0.0)),
	                  thick(q + vec2f(0.0, e.y)) - thick(q - vec2f(0.0, e.y))) / (2.0 * e);
	let n = normalize(vec3f(-slope * BUMP, 1.0));

	let aspect = u.res.x / u.res.y;
	let lamp = (u.light - 0.5) * vec2f(aspect, 1.0);
	let toLamp = vec3f(lamp - uv, LAMP_Z);
	let lampDist = length(toLamp);
	let l = toLamp / lampDist;

	// Wrapped diffuse, so the far side of a fold is dim, not black.
	let diffuse = pow(clamp(dot(n, l) * 0.5 + 0.5, 0.0, 1.0), 1.5);
	let reach = 0.55 + 0.9 / (1.0 + 2.2 * lampDist * lampDist);

	// Ink in front of the lamp shades the ink behind it: three taps toward it.
	let toward = normalize(l.xy + 1e-4) * vec2f(1.0 / aspect, 1.0);
	var blocked = 0.0;
	blocked += max(thick(q + toward * 0.012) - h - 0.02, 0.0);
	blocked += max(thick(q + toward * 0.028) - h - 0.04, 0.0);
	blocked += max(thick(q + toward * 0.055) - h - 0.06, 0.0);
	let shade = exp(-blocked * 2.2);

	// Ink deepens as it thickens: the colour is raised to a power, which
	// darkens and saturates it, the way a thicker column of dye does.
	let phase = laid.g / max(laid.r, 1e-4);
	let base = pal(phase + 0.1 * (fbm(uv * 2.4 + w * 2.0) - 0.5));
	let albedo = pow(base, vec3f(0.75 + 1.0 * ink));
	var col = albedo * ink * (AMBIENT + 1.05 * diffuse * shade * reach);

	// Light through the thin parts: a glow where the ink is half there.
	col += base * (4.0 * ink * (1.0 - ink)) * 0.22 * shade * reach;

	// A broad, soft sheen on the lit side, not a highlight.
	let hv = normalize(l + vec3f(0.0, 0.0, 1.0));
	col += vec3f(1.0, 0.92, 0.95) * pow(max(dot(n, hv), 0.0), 10.0) * SHEEN * ink * shade;

	// The water itself: a faint, slow glow the ink sits in, pushed aside by it.
	let water = mix(pal(t * 0.6 + 0.15 * uv.y), pal(t * 0.6 + 0.5 + 0.2 * fbm(uv * 1.3)), 0.5);
	col += water * 0.07 * (1.0 - ink);

	// Brighter with the sound the field follows, if any (0 without).
	col *= 1.0 + u.gain;

	// Dim behind the copy, and towards the corners.
	let copy = smoothstep(0.05, 0.8, length((uv - vec2f(0.0, 0.02)) * vec2f(1.05, 1.0)));
	col *= mix(0.3, 1.0, copy);
	col *= 1.0 - 0.45 * dot(uv * 0.55, uv * 0.55);

	// Grain, so the dark ramps do not band.
	col += (hash(px + fract(u.time)) - 0.5) * 0.035;

	return vec4f(max(col, vec3f(0.0)) + vec3f(0.031, 0.031, 0.039), 1.0);
}
`;
