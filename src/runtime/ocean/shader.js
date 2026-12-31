/**
 * @module @arraypress/effects-astro/ocean/shader
 *
 * The ocean's fragment shader, in WGSL: open sea to the horizon under an
 * analytic sky, one pass, every pixel its own ray.
 *
 * The sea is a heightfield: a sum of directional waves with sharp crests
 * and long troughs (each `exp(S·(sin θ - 1))`, a trochoid's profile), the
 * long ones drawn together at their crests as Gerstner waves are. A ray
 * strides through the band the crests and troughs can reach, each stride
 * as long as the sea could rise to meet it, then a few false-position
 * steps refine the hit; the sea's mean surface curves away
 * with the Earth, so the horizon is where it truly is, a few kilometres
 * out. The normal comes from the waves' analytic slopes. Waves too small
 * for a pixel's footprint are left out and their slopes become roughness
 * instead, so the distance never shimmers and the sun's path broadens
 * into the streaked glare real water has.
 *
 * Light: Schlick's Fresnel mixes the reflected sky (its clouds too) with
 * the deep water's own colour; sunlight glows through thin crests turned
 * from the sun; a sharp Beckmann lobe on the fine slopes makes the
 * glittering path; whitecaps break on the steepest crests; air hazes the
 * distance into the horizon's colour. Lit in linear light, tone mapped
 * with Krzysztof Narkowicz's fit of the ACES filmic curve (2015), and
 * dithered against banding.
 */

import { WGSL_NOISE, WGSL_OKLAB, WGSL_QUIET } from '../wgsl.js';

/**
 * @typedef {object} OceanQuality
 * @property {number} waves How many waves in all.
 * @property {number} geometry How many of the longest shape the surface the march finds.
 * @property {number} steps March steps through the waves' band.
 * @property {number} refine False-position steps after the march.
 */

/**
 * What the shader reads, as `u.name`, for a quality.
 *
 * @param {OceanQuality} quality The budget.
 * @returns {Record<string, string>} Each setting's name and WGSL type.
 */
export function oceanUniforms({ waves }) {
	return {
		eye: 'vec3f',
		right: 'vec3f',
		up: 'vec3f',
		fwd: 'vec3f',
		lens: 'vec2f', // the focal length and the shift, in units of the frame's height
		shape: `array<vec4f, ${waves}>`,
		motion: `array<vec4f, ${Math.ceil(waves / 2)}>`, // two waves to an item: each one's phase and sharpness
		crest: 'f32',
		slope: 'f32',
		sun: 'vec3f',
		light: 'vec3f',
		power: 'f32',
		size: 'f32',
		zenith: 'vec3f',
		horizon: 'vec3f',
		glow: 'vec3f',
		deep: 'vec3f',
		scatter: 'vec3f',
		cloud: 'vec3f',
		haze: 'f32',
		exposure: 'f32',
		stars: 'f32',
		clouds: 'f32',
		foam: 'f32',
		time: 'f32',
		drift: 'vec2f',
		wind: 'vec2f',
		quiet: 'vec4f',
	};
}

/**
 * The fragment shader for a quality: the loops are fixed at compile time.
 *
 * @param {OceanQuality} quality The budget (an even number of waves).
 * @returns {string} The shader.
 */
export function oceanShader({ waves, geometry, steps, refine }) {
	return `
// The waves, the ones the surface is lifted by, the steps to it, and the halvings that settle where it is hit.
const WAVES = ${waves};
const GEO = ${geometry};
const STEPS = ${steps};
const REFINE = ${refine};
// The Earth's radius, m.
const EARTH = 6371000.0;
// How far a wave pulls the smaller ones after it towards its crest.
const DRAG = 0.32;
// The most a pixel's footprint on the water counts as stretched, times its width.
const ANISO = 6.0;
// How rough the water is where every wave is drawn.
const SHARP = 0.09;
const PI = 3.14159265;
${WGSL_OKLAB}
${WGSL_NOISE}
${WGSL_QUIET}

// The scene's colours in linear light, converted once a pixel in fs().
var<private> cZenith: vec3f;
var<private> cHorizon: vec3f;
var<private> cGlow: vec3f;
var<private> cLight: vec3f;
var<private> cDeep: vec3f;
var<private> cScatter: vec3f;
var<private> cCloud: vec3f;

// Krzysztof Narkowicz's fit of the ACES filmic tone curve (2015).
fn aces(x: vec3f) -> vec3f {
	return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

// The sky without its clouds or sun disc: the horizon's haze rising into
// the zenith, and the sun's glow, wide and low along the horizon.
fn skyBase(rd: vec3f) -> vec3f {
	let y = max(rd.y, 0.0);
	let mu = max(dot(rd, u.sun), 0.0);
	// The horizon's band is deeper towards the sun, thinner away from it.
	var col = mix(cHorizon, cZenith, 1.0 - exp(-y * mix(16.0, 7.0, mu * mu)));
	let low = exp(-y * 9.0);
	col += cGlow * (0.3 * pow(mu, 8.0) * (0.25 + low) + 0.5 * pow(mu, 90.0) + 0.06 * low * mu);
	return col;
}

// High cloud along a ray going up, 0–1: a warped sheet at altitude seen in
// perspective, so it crowds into streaks towards the horizon, torn into
// wisps at its edges. Reflections, blurred by the waves, take a cheaper
// warp (fine 0).
fn cloudAt(rd: vec3f, fine: f32) -> f32 {
	if (u.clouds <= 0.0 || rd.y <= 0.0) { return 0.0; }
	let sheet = rd.xz / (rd.y + 0.04) * 0.7 + u.drift;
	let q = vec2f(dot(sheet, vec2f(u.wind.y, -u.wind.x)), dot(sheet, u.wind) * 1.8);
	var warp: f32;
	if (fine > 0.0) { warp = fbm(q * 0.25 + 7.0); } else { warp = noise(q * 0.25 + 7.0); }
	let n = fbm(q * 0.4 + warp * 1.6);
	let cover = smoothstep(0.56 - 0.14 * u.clouds, 0.8, n) * (0.5 + 0.5 * noise(q * 3.3));
	return cover * smoothstep(0.0, 0.12, rd.y);
}

// The clouds' colour along a ray: shaded underneath, their undersides lit
// warm low down, their edges bright towards the sun.
fn cloudColor(rd: vec3f, cover: f32) -> vec3f {
	let mu = max(dot(rd, u.sun), 0.0);
	let low = exp(-max(rd.y, 0.0) * 4.0);
	return cCloud + cGlow * (0.45 * low * (0.3 + 0.7 * mu)) + cLight * u.power * 0.12 * pow(mu, 14.0) * (1.3 - cover);
}

// Stars: a sparse grid of points, each a pixel or two across, twinkling.
fn starsAt(rd: vec3f, pix: f32) -> f32 {
	if (u.stars <= 0.0 || rd.y <= 0.0) { return 0.0; }
	let sp = vec2f(atan2(rd.z, rd.x), rd.y) * 160.0;
	let cell = floor(sp);
	let r = hash(cell);
	if (r < 0.982) { return 0.0; }
	let at = vec2f(hash(cell + 3.1), hash(cell + 7.7)) * 0.6 + 0.2;
	let d = length(fract(sp) - at) / (pix * 160.0);
	let twinkle = 0.7 + 0.3 * sin(u.time * (2.0 + 3.0 * r) + r * 40.0);
	return (1.0 - smoothstep(0.0, 1.4, d)) * (r - 0.982) * 55.0 * twinkle * smoothstep(0.02, 0.25, rd.y) * u.stars;
}

// The whole sky along a ray: gradient, glow, clouds, and the sun or moon.
fn skyColor(rd: vec3f, pix: f32) -> vec3f {
	var col = skyBase(rd);
	let cover = cloudAt(rd, 1.0);
	col = mix(col, cloudColor(rd, cover), cover);
	let mu = dot(rd, u.sun);
	let angle = sqrt(max(2.0 * (1.0 - mu), 0.0));
	let disc = 1.0 - smoothstep(u.size * 0.8, u.size, angle);
	if (disc > 0.0) {
		let edge = angle / u.size;
		var limb = 1.0 - 0.45 * (1.0 - sqrt(max(1.0 - edge * edge, 0.0)));
		// The moon is mottled; the sun only darkens at its limb.
		let local = rd - u.sun;
		limb *= mix(1.0, 0.8 + 0.25 * noise(local.xy / u.size * 2.5 + 4.0), u.stars);
		col += cLight * u.power * 0.7 * disc * limb * (1.0 - 0.9 * cover);
	}
	// The bloom a lens sees round it.
	let m = max(mu, 0.0);
	col += cLight * u.power * (0.03 * pow(m, 700.0) + 0.12 * pow(m, 7000.0)) * (1.0 - 0.7 * cover);
	col += vec3f(0.8, 0.88, 1.0) * starsAt(rd, pix) * (1.0 - cover);
	return col;
}

// How far along a ray it meets the sea's mean surface raised by level, a
// sphere the Earth's size; -1 when it misses. The stable root of
// above + rd.y·t + t²/(2R) = 0.
fn toLevel(ro: vec3f, rd: vec3f, level: f32) -> f32 {
	let above = ro.y - level;
	let disc = rd.y * rd.y - 2.0 * above / EARTH;
	if (rd.y >= 0.0 || disc < 0.0) { return -1.0; }
	return 2.0 * above / (-rd.y + sqrt(disc));
}

// A pixel's footprint on the sea at distance t: the ray's heading on the
// water (xy), and the footprint across it (z) and along it (w), metres.
// Along it, the footprint stretches as the ray grazes the surface; the
// stretch is capped at ANISO times its width, or only the waves running
// across the view would survive into the distance, as a fan of stripes.
fn footprint(t: f32, rd: vec3f, pix: f32, grazing: f32) -> vec4f {
	let along = normalize(rd.xz + vec2f(0.0, 1e-6));
	let stretch = t * pix / max(grazing, 0.015);
	return vec4f(along, max(t * pix, stretch / ANISO), stretch);
}

// How much of a wave a footprint keeps: all of it while the wave spans
// several footprints, none once it is shorter than about four.
fn keep(w: vec4f, foot: vec4f) -> f32 {
	let seen = vec2f(dot(w.xy, vec2f(-foot.y, foot.x)) * foot.z, dot(w.xy, foot.xy) * foot.w);
	return 1.0 - smoothstep(0.6, 1.5, w.z * length(seen));
}

// A wave's phase now, and how sharp its crest is.
fn motionOf(i: i32) -> vec2f {
	let two = u.motion[i / 2];
	return select(two.zw, two.xy, i % 2 == 0);
}

// The long waves' height at a point: the surface the march finds. Waves too
// small for the footprint fade out.
fn seaHeight(point: vec2f, foot: vec4f) -> f32 {
	var p = point;
	var h = 0.0;
	for (var i = 0; i < GEO; i++) {
		let w = u.shape[i];
		let amp = w.w * keep(w, foot);
		if (amp <= 0.0) { continue; }
		let m = motionOf(i);
		let a = dot(w.xy, p) * w.z + m.x;
		let e = exp(m.y * (sin(a) - 1.0));
		h += amp * (2.0 * e - 1.0);
		p -= w.xy * (m.y * cos(a) * e * amp * DRAG);
	}
	return h;
}

// The sea at a point. The whole sea and the long waves alone (swell): height (x) and slope (y: dh/dx, z: dh/dz).
// Rough: the summed slopes of the waves too small to see.
struct SeaDetail { whole: vec3f, swell: vec3f, rough: f32 }

// The whole sea at a point, seen along rd. The long waves come first; the
// short ones are then filtered by how the ray grazes the long waves' own
// slope there, so the backs of crests do not shimmer. The short waves
// swell and calm in patches, as gusts leave them; those too small for the
// footprint are left out, their slopes summed into rough instead.
fn seaDetail(point: vec2f, rd: vec3f, t: f32, pix: f32) -> SeaDetail {
	var p = point;
	var h = vec3f(0.0);
	var swell = vec3f(0.0);
	var rough = 0.0;
	var foot = footprint(t, rd, pix, -rd.y);
	let gust = 0.55 + 0.9 * noise(p * 0.021 - u.wind * u.time * 0.05);
	for (var i = 0; i < WAVES; i++) {
		if (i == GEO) {
			swell = h;
			foot = footprint(t, rd, pix, -dot(rd, normalize(vec3f(-h.y, 1.0, -h.z))));
		}
		let w = u.shape[i];
		let m = motionOf(i);
		var amp = w.w * select(gust, 1.0, i < GEO);
		let kept = keep(w, foot);
		// The wave's mean square slope: (a·k)² · 0.4·S for this profile.
		let slope = amp * w.z;
		rough += slope * slope * 0.4 * m.y * (1.0 - kept);
		if (kept <= 0.0) { continue; }
		amp *= kept;
		let a = dot(w.xy, p) * w.z + m.x;
		let e = exp(m.y * (sin(a) - 1.0));
		let c = cos(a);
		h += vec3f(amp * (2.0 * e - 1.0), (2.0 * amp * m.y * c * e * w.z) * w.xy);
		if (i < GEO) { p -= w.xy * (m.y * c * e * amp * DRAG); }
	}
	return SeaDetail(h, swell, rough);
}

// How far a point on a ray is above the sea (negative below it).
fn gap(ro: vec3f, rd: vec3f, t: f32, pix: f32) -> f32 {
	let p = ro + rd * t;
	return p.y + t * t / (2.0 * EARTH) - seaHeight(p.xz, footprint(t, rd, pix, -rd.y));
}

// Where a ray meets the sea, or -1 when it passes over to the sky: a march
// through the band the waves can reach, then false-position steps.
fn marchSea(ro: vec3f, rd: vec3f, pix: f32) -> f32 {
	let t0 = toLevel(ro, rd, u.crest);
	if (t0 < 0.0) { return -1.0; }
	var t1 = toLevel(ro, rd, -u.crest);
	// Grazing the far crests but no trough: it may pass over them to the sky.
	let grazing = t1 < 0.0;
	if (grazing) { t1 = -rd.y * EARTH; }
	// Each step goes as far as the sea could rise to meet the ray, given
	// how steep the long waves get: long strides high above the water,
	// short ones as it skims a crest, so crests are not stepped over. It
	// never stalls (a share of the distance at least), and the last step is
	// the far end.
	var ta = t0;
	var fa = gap(ro, rd, t0, pix);
	var tb = t1;
	var fb = -1.0;
	var hit = false;
	for (var i = 0; i <= STEPS; i++) {
		let t = select(min(ta + max(fa / (u.slope - rd.y), ta * 0.02), t1), t1, i == STEPS);
		let f = gap(ro, rd, t, pix);
		if (f < 0.0) {
			tb = t;
			fb = f;
			hit = true;
			break;
		}
		ta = t;
		fa = f;
		if (t >= t1) { break; }
	}
	if (!hit) { return select(t1, -1.0, grazing); }
	// Regula falsi, Illinois style: an end kept twice has its gap halved, so it converges from both sides.
	var side = 0.0;
	for (var i = 0; i < REFINE; i++) {
		let t = ta + (tb - ta) * fa / (fa - fb);
		let f = gap(ro, rd, t, pix);
		if (f < 0.0) {
			tb = t;
			fb = f;
			if (side < 0.0) { fa *= 0.5; }
			side = -1.0;
		} else {
			ta = t;
			fa = f;
			if (side > 0.0) { fb *= 0.5; }
			side = 1.0;
		}
	}
	return ta + (tb - ta) * fa / (fa - fb);
}

// The sea's colour where a ray meets it, t along.
fn seaColor(ro: vec3f, rd: vec3f, t: f32, pix: f32) -> vec3f {
	let p = ro + rd * t;
	let sea = seaDetail(p.xz, rd, t, pix);
	var n = normalize(vec3f(-sea.whole.y, 1.0, -sea.whole.z));
	let v = -rd;
	// A ripple's back, turned from the eye, is hidden behind its own crest:
	// what the pixel sees leans towards the eye, and catches no sun.
	let facing = dot(n, v);
	n = normalize(n + v * max(0.0, 0.02 - facing));
	let nv = max(dot(n, v), 0.0);

	// Fresnel: the sky the water mirrors, against its own deep colour.
	let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
	// Rough water mirrors the sky over a spread of heights, higher on average than a smooth sea.
	var r = reflect(rd, n);
	r.y = abs(r.y) + sqrt(sea.rough) * 0.7;
	r = normalize(r);
	let cover = cloudAt(r, 0.0);
	let sky = mix(skyBase(r), cloudColor(r, cover), cover);

	// Light through the crests: thin water turned from the sun, seen against it, glows.
	let crest = clamp(sea.swell.x / u.crest + 0.5, 0.0, 1.0);
	let level = normalize(vec3f(u.sun.x, 0.0, u.sun.z) + 1e-5);
	let against = pow(max(dot(rd, level), 0.0), 3.0);
	let thin = pow(clamp(0.5 - 0.5 * dot(u.sun, n), 0.0, 1.0), 3.0);
	let ambient = cZenith * 0.6 + cHorizon * 0.4;
	var body = cDeep + cScatter * (ambient * (0.08 + 0.35 * crest * crest) * 0.6);
	body += cScatter * cLight * u.power * (0.4 * crest * crest * crest * crest * against * thin + 0.015 * crest * nv * nv) * smoothstep(-0.05, 0.15, u.sun.y);

	// The sun's glitter: a sharp lobe on the fine slopes, broadened by those too small to see.
	let hv = normalize(u.sun + v);
	let nh = max(dot(n, hv), 1e-3);
	let m2 = SHARP * SHARP + sea.rough * 0.5;
	let nh2 = nh * nh;
	let lobe = exp((nh2 - 1.0) / (m2 * nh2)) / (PI * m2 * nh2 * nh2);
	let shine = 0.02 + 0.98 * pow(1.0 - max(dot(hv, v), 0.0), 5.0);
	let nl = max(dot(n, u.sun), 0.0);
	// Smith-Schlick masking, by the unresolved ripples: at grazing angles they hide one another.
	let k = SHARP * 0.8;
	let masked = nl / (nl * (1.0 - k) + k) / (nv * (1.0 - k) + k);
	let glitter = cLight * u.power * lobe * shine * masked * 0.25 * smoothstep(-0.01, 0.02, facing);

	var col = mix(body, sky, fresnel) + glitter;

	// Whitecaps on the steepest crests of a rough sea, torn by noise, fading as they shrink below a pixel.
	if (u.foam > 0.0) {
		let steep = sea.swell.x / u.crest + length(sea.swell.yz) * 0.6;
		var cap = smoothstep(0.42 - 0.14 * u.foam, 0.62 - 0.14 * u.foam, steep);
		let q = p.xz - u.wind * u.time * 0.6;
		let torn = noise(q * 0.3) * 0.55 + noise(q * 1.3) * 0.3 + noise(q * 4.1) * 0.15;
		// Whitecaps come and go in groups: most crests carry none.
		cap *= smoothstep(0.45, 0.72, torn) * smoothstep(0.45, 0.7, noise(q * 0.045 + 3.0)) * (1.0 - smoothstep(0.06, 0.4, t * pix));
		let white = ambient * 1.1 + cLight * u.power * max(u.sun.y, 0.05) * 0.35;
		col = mix(col, white, cap * 0.85);
	}

	// Haze: the air between hides the sea in the horizon's colour.
	let air = 1.0 - exp(-t / u.haze);
	return mix(col, skyBase(normalize(vec3f(rd.x, 0.0, rd.z))), air);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	cZenith = oklabToLinear(u.zenith);
	cHorizon = oklabToLinear(u.horizon);
	cGlow = oklabToLinear(u.glow);
	cLight = oklabToLinear(u.light);
	cDeep = oklabToLinear(u.deep);
	cScatter = oklabToLinear(u.scatter);
	cCloud = oklabToLinear(u.cloud);

	// Heights from the bottom: up the frame is up in the world.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = (frag - 0.5 * u.res) / u.res.y;
	let rd = normalize(u.right * uv.x + u.up * (uv.y - u.lens.y) + u.fwd * u.lens.x);
	let pix = 1.0 / (u.lens.x * u.res.y);
	let t = marchSea(u.eye, rd, pix);
	var col: vec3f;
	if (t < 0.0) { col = skyColor(rd, pix); } else { col = seaColor(u.eye, rd, t, pix); }

	col = oklabToSrgb(aces(col * u.exposure));
	col *= mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet));
	col += (hash(frag + fract(u.time) * 61.0) - 0.5) / 255.0;
	return vec4f(col, 1.0);
}
`;
}
