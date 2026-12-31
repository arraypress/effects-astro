/**
 * @module @arraypress/effects-astro/rain-on-glass/shader.gpu
 *
 * The rain on glass fragment shader, in WGSL. Drops are procedural, one per
 * cell of a few grids: small beads that swell and dry where they sit, and
 * larger runners that slide down tall cells along wandering paths, clearing
 * a trail that beads up and fogs over behind them. Each drop is a little
 * fisheye lens, showing the photo sharp and upside down; between them the
 * photo is the soft, bokeh'd copy under a veil of condensation.
 */

import { WGSL_COVER, WGSL_NOISE } from '../wgsl.js';

/** What the shader reads, as `u.name`. Those named after a setting are that setting. */
export const UNIFORMS = {
	time: 'f32', // the rain's clock, seconds
	unit: 'f32', // device pixels to a unit of glass, the scale the drops are sized in
	cover: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	rain: 'f32',
	fog: 'f32',
	clearBias: 'f32', // the mip bias the photo is read at where the glass is clear
	tint: 'vec3f',
	show: 'f32', // how far the picture has faded in, 0–1
};

/** The pictures it reads: the photo, its soft copy (`backdrop`) and where the glass is wiped (its rows from the bottom up). */
export const TEXTURES = /** @type {const} */ ({ photo: 'linear', softCopy: 'linear', wiped: 'linear' });

/** The fragment shader. */
export const SHADER = `
${WGSL_NOISE}
${WGSL_COVER}

// The drop that covers this pixel most so far: how much, where in it the
// pixel sits (centre 0, rim 1), and its centre in glass units.
var<private> lensCover = 0.0;
var<private> lensAt = vec2f(0.0);
var<private> lensCentre = vec2f(0.0);

fn hash3(p: vec2f) -> vec3f { return vec3f(hash(p), hash(p + 19.19), hash(p + 47.31)); }

// A box coordinate (0–1, y up) to the photo's (cropped to cover, y down).
fn photoUv(uv: vec2f) -> vec2f {
	let c = coverUv(uv, u.cover);
	return vec2f(c.x, 1.0 - c.y);
}

// Offers a drop to this pixel; it is kept when it covers the pixel more
// than the last. squash < 1 draws its top out into a tail.
fn offer(q: vec2f, centre: vec2f, radius: f32, squash: f32) {
	if (radius < 1e-4) { return; }
	var o = (q - centre) / radius;
	o.y *= select(1.0, squash, o.y > 0.0);
	let cover = clamp((1.0 - length(o)) * radius * u.unit / 1.5, 0.0, 1.0);
	if (cover > lensCover) {
		lensCover = cover;
		lensAt = o;
		lensCentre = centre;
	}
}

// Beads: at most one in each cell, which swells in, sits and dries away on
// a clock of its own. keep shrinks them where the glass was just cleared.
fn beads(q: vec2f, cell: f32, seed: f32, amount: f32, keep: f32) {
	let id = floor(q / cell);
	let h = hash3(id + seed);
	if (h.x > amount) { return; }
	let life = fract(u.time * (0.015 + 0.03 * h.y) + h.z);
	let grow = smoothstep(0.0, 0.2, life) * (1.0 - smoothstep(0.85, 1.0, life));
	let radius = (0.08 + 0.2 * h.y * h.y) * cell * grow * keep;
	let centre = (id + 0.3 + 0.4 * hash3(id + seed + 7.0).xy) * cell;
	offer(q, centre, radius, 0.9);
}

// A runner's x in its cell at height y (both 0–1): a lazy wander, the same
// for the drop and for the trail it leaves.
fn path(y: f32, h: vec3f) -> f32 {
	return 0.5 + 0.17 * sin(y * (4.0 + 5.0 * h.y) + h.z * 6.283) + 0.06 * sin(y * 17.0 + h.x * 40.0);
}

// Runners: in each tall cell, maybe a drop that slides down in fits and
// starts, leaving a clear trail that beads up and fogs over again behind
// it. Returns how clear the trail leaves the glass here, 0–1.
fn runners(q: vec2f, cell: vec2f, seed: f32, amount: f32) -> f32 {
	let column = floor(q.x / cell.x);
	let lift = hash(vec2f(column, seed)) * cell.y * 9.0;
	let s = q + vec2f(0.0, lift);
	let id = floor(s / cell);
	let at = fract(s / cell);
	let h = hash3(id + seed);
	if (h.x > amount) { return 0.0; }

	let run = fract(u.time * (0.04 + 0.05 * h.y) + h.z);
	let k = 6.283 * (2.0 + floor(h.z * 3.0));
	let fall = run - 0.9 * sin(k * run) / k;
	let y = mix(0.92, 0.08, fall);
	let alive = smoothstep(0.0, 0.05, run) * (1.0 - smoothstep(0.9, 1.0, run));
	let radius = (0.14 + 0.1 * h.y) * cell.x;
	let drop = (id + vec2f(path(y, h), y)) * cell;
	offer(q, drop - vec2f(0.0, lift), radius * alive, 0.6);

	// The trail: as wide as most of the drop, fogging over as it ages and
	// gone by the top of the cell.
	let above = (at.y - y) * cell.y;
	let across = abs(at.x - path(at.y, h)) * cell.x;
	let trail = (1.0 - smoothstep(radius * 0.35, radius * 1.05, across)) * smoothstep(-0.2 * radius, 0.8 * radius, above) * exp(-max(above, 0.0) / 0.28) * (1.0 - smoothstep(0.7, 1.0, at.y)) * alive;

	// The beads it leaves behind, one in each short stretch of the trail.
	let gap = radius * 1.6;
	let row = floor(s.y / gap);
	let by = (row + 0.5) * gap / cell.y - id.y;
	let hb = hash(vec2f(row, id.x + seed * 3.7));
	let since = (by - y) * cell.y;
	let size = radius * (0.2 + 0.22 * hb) * step(hb, 0.7) * smoothstep(radius, radius * 2.5, since) * exp(-since / 0.35) * step(by, 0.98) * alive;
	offer(q, vec2f((id.x + path(by, h) + (hb - 0.5) * 0.08) * cell.x, (row + 0.5) * gap - lift), size, 1.0);
	return trail;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = frag / u.res;
	let q = frag / u.unit;

	let trail = max(runners(q, vec2f(0.13, 0.75), 1.0, u.rain * 0.7), runners(q + vec2f(0.04, 0.0), vec2f(0.08, 0.45), 2.0, u.rain * 0.5));
	let wipe = textureSampleLevel(wiped, wipedSampler, uv, 0.0).r;
	let clear = clamp(max(trail, wipe), 0.0, 1.0);
	let keep = 1.0 - clear;
	beads(q, 0.075, 5.0, 0.05 + 0.3 * u.rain, keep);
	beads(q, 0.034, 3.0, 0.15 + 0.6 * u.rain, keep);
	beads(q, 0.014, 4.0, 0.3 + 0.55 * u.rain, keep);

	// Behind the glass: the soft copy, sharper where the glass is clear,
	// under a mottled veil of condensation in the tint.
	let p = photoUv(uv);
	let soft = textureSampleLevel(softCopy, softCopySampler, p, 0.0).rgb;
	let sharp = textureSampleBias(photo, photoSampler, p, u.clearBias).rgb;
	var col = mix(soft, sharp, clear * 0.8);
	col = max(mix(vec3f(dot(col, vec3f(0.2126, 0.7152, 0.0722))), col, 1.25), vec3f(0.0));
	let haze = u.fog * keep * (0.75 + 0.5 * noise(q * 12.0));
	col = mix(col, 1.0 - (1.0 - col) * (1.0 - u.tint * 0.3), haze);
	col = mix(col, vec3f(dot(col, vec3f(0.2126, 0.7152, 0.0722))), haze * 0.2);

	// A drop: a fisheye lens, the photo sharp and upside down in it, dark
	// at the rim, lit at the top and focusing a crescent at the bottom.
	let rr = dot(lensAt, lensAt);
	let centre = lensCentre * u.unit / u.res;
	let look = centre - lensAt * (1.0 + 0.7 * rr) * vec2f(u.res.y / u.res.x, 1.0) * 0.14;
	var seen = textureSample(photo, photoSampler, photoUv(look)).rgb * 1.3 + 0.02;
	let r = sqrt(rr);
	let rim = smoothstep(0.72, 1.0, r);
	seen = mix(seen, seen * 0.3, rim * 0.8);
	let glint = 1.0 - smoothstep(0.0, 0.24, length(lensAt - vec2f(-0.3, 0.45)));
	let crescent = smoothstep(0.5, 0.8, r) * (1.0 - smoothstep(0.8, 0.98, r)) * (1.0 - smoothstep(-0.8, 0.1, lensAt.y));
	seen += glint * glint * 0.6 + crescent * (0.06 + soft * 0.6 + u.tint * 0.08);
	col = mix(col, seen, lensCover);

	// A soft vignette, and a little dither so the gradients do not band.
	let v = uv - 0.5;
	col *= 1.0 - 0.7 * dot(v, v);
	col += (hash(frag + fract(u.time)) - 0.5) / 128.0;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)) * u.show, u.show);
}
`;
