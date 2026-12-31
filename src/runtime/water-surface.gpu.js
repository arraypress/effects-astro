/**
 * @module @arraypress/effects-astro/water-surface.gpu
 *
 * A close look at moving water (./water-surface.js, where how it is made is told), drawn with WebGPU: the same settings,
 * the same picture. The waves, the looks, the camera, the glints' grid and the stills are that file's; here are the
 * shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import {
	waterSettings,
	waterWaves,
	waterQuality,
	waterOffset,
	waterLight,
	waterTime,
	wavePhases,
	ringOf,
	focusDistance,
	glintGrid,
	sunDirection,
	MAX_WAVES,
	GEOMETRY_WAVES,
	WATER_EYE,
	WATER_FOV,
	WATER_DRAG,
} from './water-surface.js';
import { frameNow } from './loop.js';
import { pixelRatio } from './device.js';
import { WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { quietUniform } from './glsl.js';

export { waterStill, waterStillSvg } from './water-surface.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	period: 'f32', // the loop, seconds
	wave: `array<vec4f, ${MAX_WAVES}>`, // dir.xy, k, amp
	waveT: `array<vec4f, ${MAX_WAVES}>`, // phase this frame (worked out once a frame), peaked, angular frequency
	pitch: 'vec2f', // the camera's pitch: its cosine and sine
	tanH: 'f32',
	eye: 'f32',
	focusD: 'f32',
	aperture: 'f32',
	sparkle: 'f32',
	grain: 'f32',
	sunDir: 'vec3f',
	deep: 'vec3f',
	scatter: 'vec3f',
	horizon: 'vec3f',
	zenith: 'vec3f',
	sun: 'vec3f',
	power: 'f32',
	exposure: 'f32',
	ring: 'vec4f',
	ampSum: 'f32', // the long waves' amplitudes summed
	foam: 'f32',
	rough: 'f32', // the slope variance of the waves finer than the long ones
	glint: 'vec3f', // the glints' cell (a share of the height), their lives in a loop, the sparkle's
	skyAt: 'vec2f', // where in the cloud the sky starts
	quiet: 'vec4f',
};

/**
 * The fragment shader for a budget: the loops are fixed at compile time.
 *
 * @param {ReturnType<typeof waterQuality>} quality The budget.
 * @returns {string} The shader.
 */
const waterShader = ({ waves, discs, march }) => `
// The waves, the long ones the surface is lifted by, the layers of glints, and the steps to the surface.
const WAVES = ${waves};
const LONG = ${GEOMETRY_WAVES};
const DISC_LAYERS = ${discs};
const MARCH = ${march};
// How far a ripple is dragged along the slope of the waves under it (WATER_DRAG in ./water-surface.js).
const DRAG = ${WATER_DRAG};
${WGSL_QUIET}
${WGSL_HASH33}

// a pixel, as a share of the height
fn pixel() -> f32 { return 1.0 / u.res.y; }

// one wave's height and slope at a point on the water: a smooth sine (a rounded swell) blended into a peaked crest over
// a broad trough (a ripple) by wt.y; both have the same mean
fn wave(w: vec4f, wt: vec4f, xz: vec2f) -> vec3f {
	let ph = w.z * dot(w.xy, xz) + wt.x;
	let sn = sin(ph);
	let cs = cos(ph);
	let e = exp(sn - 1.0);
	let prof = mix(0.4658 + 0.43 * sn, e, wt.y);
	let dprof = mix(0.43 * cs, e * cs, wt.y);
	return vec3f(w.w * (prof - 0.4658), w.w * w.z * dprof * w.xy);
}

// the same wave's height alone (the lift needs no slope)
fn waveHeight(w: vec4f, wt: vec4f, xz: vec2f) -> f32 {
	let sn = sin(w.z * dot(w.xy, xz) + wt.x);
	return w.w * (mix(0.4658 + 0.43 * sn, exp(sn - 1.0), wt.y) - 0.4658);
}

// the water's height at a point: the long waves together
fn liftAt(xz: vec2f) -> f32 {
	var h = 0.0;
	for (var i = 0; i < LONG; i++) { h += waveHeight(u.wave[i], u.waveT[i], xz); }
	return h;
}

// how near breaking the long waves are at a point, lag seconds ago: their height as a share of the most they can reach
// together, pushed onto the crests' forward faces (where the water falls away ahead of a wave), so foam starts as a
// crescent along a crest's front and not as a cap on a mound
fn breakAt(xz: vec2f, lag: f32) -> f32 {
	var h = 0.0;
	var s = 0.0;
	for (var i = 0; i < LONG; i++) {
		let w = u.wave[i];
		let wt = u.waveT[i];
		let ph = w.z * dot(w.xy, xz) + wt.x + wt.z * lag;
		let sn = sin(ph);
		let cs = cos(ph);
		let e = exp(sn - 1.0);
		h += w.w * (mix(0.4658 + 0.43 * sn, e, wt.y) - 0.4658);
		s += w.w * mix(0.43 * cs, e * cs, wt.y);
	}
	return (h - 0.9 * s) / u.ampSum;
}

// smooth value noise, 0-1
fn vnoise(p: vec2f) -> f32 {
	let i = floor(p);
	var f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	let a = hash33(vec3f(i, 1.7)).x;
	let b = hash33(vec3f(i + vec2f(1.0, 0.0), 1.7)).x;
	let c = hash33(vec3f(i + vec2f(0.0, 1.0), 1.7)).x;
	let d = hash33(vec3f(i + vec2f(1.0, 1.0), 1.7)).x;
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Foam's holes: a scatter of burst bubbles, each a round hole of its own size (grow scales them all, wide is how soft
// their edges are, both in cells). 1 inside a hole, 0 on the foam left between them: round-edged islands and threads,
// never a net of straight walls.
fn holes(q: vec2f, grow: f32, wide: f32) -> f32 {
	let i = floor(q);
	let f = fract(q);
	var open = 0.0;
	for (var y = -1; y <= 1; y++) {
		for (var x = -1; x <= 1; x++) {
			let g = vec2f(f32(x), f32(y));
			let h = hash33(vec3f(i + g, 5.3));
			let rad = grow * (0.25 + 0.75 * h.z);
			open = max(open, 1.0 - smoothstep(rad - wide, rad + wide, length(g + h.xy - f)));
		}
	}
	return open;
}

// the camera's ray through a point of the frame (heights from the centre, y up), pitched down past the horizon
fn rayOf(p: vec2f) -> vec3f {
	let dc = normalize(vec3f(p * 2.0 * u.tanH, 1.0));
	return vec3f(dc.x, dc.y * u.pitch.x - dc.z * u.pitch.y, dc.y * u.pitch.y + dc.z * u.pitch.x);
}

// the long waves' slope alone at a point on the water
fn swellSlopeAt(xz: vec2f) -> vec2f {
	var s = vec2f(0.0);
	for (var i = 0; i < LONG; i++) {
		let w = u.wave[i];
		let ph = w.z * dot(w.xy, xz) + u.waveT[i].x;
		let sn = sin(ph);
		let cs = cos(ph);
		s += w.w * w.z * mix(0.43 * cs, exp(sn - 1.0) * cs, u.waveT[i].y) * w.xy;
	}
	return s;
}

// The sky a patch of water mirrors: the bright horizon low down, a darker dome above with broad soft cloud in it (so
// the light lying on the water is uneven, as a real sky's is) and the sun's glow. The patch is not one mirror but many
// (the ripples too fine to draw, and whatever the lens blurred together), tilted every way about the slope drawn, so
// it shows the sky smeared over an angle (spread, the tilts' standard deviation as a slope): no hard line where the
// horizon's reflection ends, and no thin bright contour round a mound that a lens out of focus could never draw.
fn skyAt(rf: vec3f, spread: f32) -> vec3f {
	let w = 2.0 * spread;
	let up = clamp(0.5 * (rf.y + sqrt(rf.y * rf.y + w * w * 0.5)), 0.0, 1.0);
	var sky = mix(u.horizon, u.zenith, pow(up, 0.6));
	sky += u.horizon * 0.28 * smoothstep(0.15, 0.9, up);
	let dome = rf.xz / (up + 0.3) + u.skyAt;
	let cl = vnoise(dome * 0.8) * 0.6 + vnoise(dome * 2.1 + 9.2) * 0.4;
	sky *= 1.0 + (smoothstep(0.3, 0.8, cl) - 0.45) * 0.7 / (1.0 + 3.0 * spread);
	let sunAlign = max(dot(rf, u.sunDir), 0.0);
	// the sky is far brighter round a low sun than away from it: a warm sheen lies on the water on the sun's side
	sky += u.sun * u.power * (pow(sunAlign, 22.0) * 0.2 + pow(sunAlign, 5.0) * 0.05) / (1.0 + 2.0 * spread);
	// rays turned back into the water by a steep face show the water's own light
	return mix(u.horizon * 0.5, sky, smoothstep(-0.12 - w, 0.03 + w, rf.y));
}

// The sparkle in focus: the water cut into tiny facets (q is the water in facets), each tilted its own way and turning
// over on its own beat; one flashes as a point of light while it happens to mirror the sun.
fn sparkle(q: vec2f, tick: f32, n: vec3f, hv: vec3f) -> f32 {
	let cell = floor(q);
	let hc = hash33(vec3f(cell, 3.7));
	let ph = tick + hc.z;
	let hz = hash33(vec3f(cell, floor(ph) % u.glint.z));
	let nm = normalize(n + vec3f(hz.x - 0.5, 0.0, hz.y - 0.5) * 0.5);
	let inCell = fract(q) - (0.25 + 0.5 * hc.xy);
	let f = fract(ph);
	return pow(max(dot(nm, hv), 0.0), 380.0) * exp(-dot(inCell, inCell) * 60.0) * smoothstep(0.0, 0.25, f) * (1.0 - smoothstep(0.6, 1.0, f));
}

// How wide the lens draws a point of light at a distance: the radius of its disc, a share of the height.
fn discOf(d: f32) -> f32 {
	return 0.054 * u.aperture * abs(1.0 - u.focusD / d);
}

// One layer of the sun's glints as the lens draws them. A glint is a point of light on the water, and a lens out of
// focus draws a point as a disc the shape of its aperture: so the frame is cut into cells (each layer's turned and
// sized a little differently, so the layers never line up), and each cell holds at most one glint for a short life,
// then another somewhere else in it. Whether it is lit is asked once, at its own centre (does the swell there face
// the sun, given how rough the ripples on it are), so the whole disc is one brightness, as a real one is. Wide discs
// are dimmer (the same light over more of the frame); in focus they shrink to hard points.
fn glintDisc(p: vec2f, k: f32, t: f32) -> f32 {
	let a = 0.6 + k * 1.3;
	let ca = vec2f(cos(a), sin(a));
	let c = u.glint.x * (0.82 + 0.2 * k);
	let g = vec2f(ca.x * p.x - ca.y * p.y, ca.y * p.x + ca.x * p.y) / c + k * 3.7;
	let id = floor(g);
	let h = hash33(vec3f(id, k * 13.0 + 2.0));
	let phase = t * u.glint.y / u.period + h.z;
	let epoch = floor(phase) % u.glint.y;       // whole lives in a loop, so the loop's end meets its start
	let lived = fract(phase);
	let h2 = hash33(vec3f(id + epoch * 3.1, k * 7.0 + epoch));
	// the cell's own distance sets how wide its disc is; the glint sits anywhere in the cell the disc still fits
	let q0 = (id + 0.5 - k * 3.7) * c;
	let p0 = vec2f(ca.x * q0.x + ca.y * q0.y, -ca.y * q0.x + ca.x * q0.y);
	let R = clamp(discOf(u.eye / max(-rayOf(p0).y, 0.02)), pixel() * 1.2, 0.4 * c);
	let j = (h2.xy - 0.5) * 2.0 * (0.49 * c - R);
	let pc = p0 + vec2f(ca.x * j.x + ca.y * j.y, -ca.y * j.x + ca.x * j.y);
	let dist = length(p - pc);
	if (dist >= R) { return 0.0; }
	// is it lit: the swell's slope at its centre against the sun, as rough as the ripples riding it make it
	let rc = rayOf(pc);
	let xzc = rc.xz * (u.eye / max(-rc.y, 0.02));
	let sl = swellSlopeAt(xzc);
	let nc = normalize(vec3f(-sl.x, 1.0, -sl.y));
	let nh = max(dot(nc, normalize(u.sunDir - rc)), 0.0);
	let c2 = nh * nh;
	let lit = exp(-(1.0 - c2) / max(c2, 1e-4) / u.rough);
	let on = smoothstep(0.0, 0.14, lit * 1.5 - h2.z);
	let life = smoothstep(0.0, 0.3, lived) * (1.0 - smoothstep(0.55, 1.0, lived));
	let edge = 1.0 - smoothstep(R - max(pixel() * 1.5, R * 0.12), R, dist);
	let rim = 0.86 + 0.3 * smoothstep(0.5 * R, R, dist);   // a lens's disc is a touch brighter at its rim
	let hush = mix(0.2, 1.0, quietOpen(pc, u.quiet));
	return on * mix(0.2, 1.0, lit) * life * edge * rim * hush * (0.25 + 1.5 * h.x * h.x) / (1.0 + R * R / 1.2e-4);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let p = (frag - 0.5 * u.res) / u.res.y;           // y up, heights from the centre
	let t = u.time % u.period;
	// the camera's ray, pitched down past the horizon
	let dir = rayOf(p);
	let down = max(-dir.y, 0.02);

	// Where it meets the water. The long waves lift the surface, and seen this low a crest hides what is behind it: so
	// the ray starts above the tallest crest there can be and is walked down to the first place it touches the surface,
	// each step no longer than the water's steepest slope lets it be sure of (a height field's sphere tracing), then
	// that place is refined (a secant step). Stepping straight to the flat water and correcting from there does not
	// settle this low to the water: it sees through crests onto their backs, as dimples.
	let hz = length(dir.xz);
	let rate = 1.0 / (down + 0.42 * hz);
	var d = (u.eye - 0.48 * u.ampSum) / down;
	var xz = dir.xz * d;
	var above = 0.0;
	var dWas = d;
	var aboveWas = 0.0;
	for (var j = 0; j < MARCH; j++) {
		above = u.eye - d * down - liftAt(xz);
		if (abs(above) < 3e-4) { break; }
		dWas = d;
		aboveWas = above;
		d += clamp(above * rate, -0.04, 0.16);
		xz = dir.xz * d;
	}
	above = u.eye - d * down - liftAt(xz);
	if (abs(above - aboveWas) > 1e-6) { d = clamp(d - above * (d - dWas) / (above - aboveWas), min(d, dWas) - 0.03, max(d, dWas) + 0.03); }
	xz = dir.xz * d;

	// the footprint each wave is filtered at: the pixel's, and the lens's circle of confusion there
	let pix = d * 2.0 * u.tanH / u.res.y;
	let coc = u.aperture * 0.034 * abs(1.0 - u.focusD / d) * d * 2.0 * u.tanH;
	let r = sqrt(pix * pix + coc * coc);
	let along = normalize(dir.xz);
	let stretch = inverseSqrt(max(down, 0.12));

	var slope = vec2f(0.0);
	var lost = 0.0;                                 // slope variance the filter took out: goes into roughness
	var crest = 0.0;
	var swellSlope = vec2f(0.0);                    // the long waves' slope: the ripples ride it
	let wind = u.wave[0].xy;
	var pull = vec2f(0.0);                          // every wave's slope so far: the ripples are dragged along it
	// The wind never ruffles water evenly: it comes in patches (cat's-paws), rippled water beside glassy water. The
	// rippled patches mirror less sky and sparkle more, so the surface is mottled at a scale the lens still sees out of
	// focus.
	let drift = 0.05 * vec2f(cos(6.28318 * t / u.period), sin(6.28318 * t / u.period));
	let gust = vnoise(xz * 0.8 + 3.0 * drift + 11.3) * 0.62 + vnoise(xz * 2.3 - 2.0 * drift + 4.1) * 0.38;
	let ruffle = mix(0.7, 1.4, smoothstep(0.3, 0.7, gust));
	for (var i = 0; i < WAVES; i++) {
		let w = u.wave[i];
		let ri = r * mix(1.0, stretch, abs(dot(w.xy, along)));
		let kr = w.z * ri;
		// fine ripples gather on the swell's forward faces and thin on its backs, so they read as riding it
		let ride = select(clamp(0.85 + 5.0 * dot(swellSlope, wind), 0.4, 1.7) * ruffle, 1.0, i < LONG);
		// a wave far finer than the footprint is filtered right out (under a twenty-thousandth of it left): all of its
		// slope goes into the roughness, and its shape is not worked out (most ripples, out of focus and far off)
		if (kr > 4.5) {
			let gone = w.w * w.z * ride;
			lost += 0.5 * gone * gone;
			continue;
		}
		let f = exp(-0.5 * kr * kr);
		// a ripple sits where the waves under it have pushed it (a little way along their slope), which bends its crest
		// and bunches ripples on the faces: without it they are ruled lines
		let hs = wave(w, u.waveT[i], select(xz + DRAG * pull, xz, i < LONG));
		pull += hs.yz * f;
		if (i < LONG) { swellSlope += hs.yz * f; }
		slope += hs.yz * f * ride;
		crest += hs.x * f * ride;
		let ak = w.w * w.z * ride;
		lost += 0.5 * ak * ak * (1.0 - f * f);
	}
	// a slow ring of ripples spreading from a point out on the water, as a drop or a fish leaves (curved crests among
	// the straight ones)
	let rc = xz - u.ring.xy;
	let rr = length(rc);
	let rk = 26.0;
	let rph = rk * rr - u.ring.z * t;
	let re = exp(sin(rph) - 1.0);
	let ramp = u.ring.w * exp(-rr * 1.4) / (1.0 + rr * 2.0);
	let rf0 = exp(-0.5 * pow(rk * r, 2.0));
	slope += ramp * rk * re * cos(rph) * (rc / max(rr, 1e-3)) * rf0;
	crest += ramp * (re - 0.4658) * rf0;
	let n = normalize(vec3f(-slope.x, 1.0, -slope.y));
	let v = -dir;
	let nv = max(dot(n, v), 0.001);

	// What is not drawn of the surface here: the ripples too fine to draw at all, and whatever the lens took out. As a
	// slope variance (sig2), and as a share from 0 (sharp) towards 1 (all of it blurred away).
	let sig2 = 0.012 + lost * 0.4;
	let soft = 1.0 - exp(-lost * 14.0);
	// glints never flare behind the words: the quiet area behind the lockup takes most of their light
	let open = quietOpen(p, u.quiet);
	let hush = mix(0.25, 1.0, open);

	// the sky reflected, and the water's own colour: deep in the troughs, lit where light scatters through a thin crest
	let rf = reflect(dir, n);
	let sky = skyAt(rf, sqrt(sig2));
	let thin = clamp(crest * 13.0 + 0.3, 0.0, 1.0);
	let through = pow(max(dot(-v, u.sunDir), 0.0), 3.0) * 0.6 + 0.4;
	let lit = thin * thin * through;
	let body = mix(u.deep, u.scatter, 0.09 + 0.42 * lit * lit);

	// How much sky the water mirrors (Schlick's Fresnel), over water that is never smooth: those unseen tilts turn some
	// of every patch towards the eye, so even edge-on a wave's back mirrors a share of the sky and not all of it. (Flat
	// water's Fresnel there goes to a full mirror: chrome, not water.)
	let nvE = min(sqrt(nv * nv + sig2), 1.0);
	let fres = 0.02 + 0.98 * pow(1.0 - nvE, 5.0);
	var col = mix(body, sky, fres);

	// The sun on the water. Water is never glass-smooth: ripples too fine to draw scatter the sun's mirror image into a
	// lobe a few degrees wide (m2, wider still where the lens took detail out), so what is seen is a soft-edged glow
	// with a grain of glints in it, not a hard white shape. Three parts: the glow (a Beckmann lobe with a wide, dim skirt,
	// the lens's halation), the sparkle in focus, and the discs the lens makes of the glints out of focus.
	let hv = normalize(u.sunDir + v);
	let nh = max(dot(n, hv), 0.0);
	let m2 = 0.011 + lost * 2.0 + 0.0011 * d * (1.0 + u.aperture) + 90.0 * pix * pix;
	let c2 = nh * nh;
	let tan2 = (1.0 - c2) / max(c2, 1e-4);
	let D = exp(-tan2 / m2) / (3.14159 * m2 * c2 * c2);
	let mw = m2 * 5.0 + 0.01;
	let Dw = exp(-tan2 / mw) / (3.14159 * mw * c2 * c2);
	let nl = max(dot(n, u.sunDir), 0.0);
	let sunL = u.sun * u.power;
	let sheen = fres * nl / (4.0 * nvE) * hush;
	// in focus the glow is grainy (the facets below); out of focus most of the sun's light is in the discs
	col += sunL * sheen * (D * mix(0.3, 0.02, soft) + Dw * 0.03);

	// the sparkle: two sizes of facet, only where the water is in focus
	let sharp = exp(-pow(r * 110.0, 2.0));
	if (sharp > 0.01) {
		let tick = t * u.glint.z / u.period;
		let facing = 0.6 + 0.8 * clamp(crest * 20.0 + 0.5, 0.0, 1.0);   // crests catch it more than troughs
		let sp = sparkle(xz * 48.0, tick, n, hv) + 0.7 * sparkle(xz * 104.0 + 17.0, tick + 0.5, n, hv);
		col += sunL * sp * sharp * facing * u.sparkle * 4.0 * hush;
	}

	// the glints through the lens: discs out of focus, points in it
	var discs = 0.0;
	for (var k = 0; k < DISC_LAYERS; k++) { discs += glintDisc(p, f32(k), t); }
	col += sunL * discs * u.sparkle * 1.7;

	// foam: where the long waves pile highest a crest breaks, and what it leaves stays on the water as the wave runs on.
	// The surface is asked where its crests were at five moments back (each spot of water a little off its neighbours'
	// beat, so the trail has a ragged edge, not steps), newest densest.
	if (u.foam > 0.0) {
		let patchy = vnoise(xz * 1.7 + 3.0 * drift) + 0.5 * vnoise(xz * 4.3 - 2.0 * drift);
		let thr = 0.44 - 0.09 * u.foam + 0.10 * (patchy - 0.75);
		let jit = vnoise(xz * 23.0) * 0.7 + vnoise(xz * 61.0) * 0.3;
		var dens = 0.0;
		let rag = xz + 0.07 * (vec2f(vnoise(xz * 5.0 + 31.0), vnoise(xz * 5.0 + 57.0)) - 0.5) + 0.02 * (vec2f(vnoise(xz * 19.0 + 3.0), vnoise(xz * 19.0 + 11.0)) - 0.5);
		for (var j = 0; j < 5; j++) {
			let lag = (f32(j) + jit) * 0.24;
			dens = max(dens, smoothstep(thr - 0.02, thr + 0.10, breakAt(rag, lag)) * exp(-lag * 1.5));
		}
		if (dens > 0.004) {
			// Foam is bubbles packed together: seen whole it is white; as it thins the bubbles burst, round holes open in
			// it at two sizes and grow, and what is left is islands and threads between them. Stretched along the crest and
			// bent by a slow warp, so no two patches are alike. What the lens cannot resolve here softens every edge, and
			// far out of focus the lace is a pale veil.
			let across = vec2f(-wind.y, wind.x);
			var q = vec2f(dot(xz, across) * 15.0, dot(xz, wind) * 30.0);
			q += 1.7 * vec2f(vnoise(xz * 4.2 + drift * 5.0), vnoise(xz * 4.2 + 17.0 - drift * 5.0));
			let aa = 0.04 + r * 22.0;
			let grow = 1.3 - 0.8 * dens;
			let left = (1.0 - holes(q, grow * 0.78, aa)) * (1.0 - 0.85 * holes(q * 2.7 + 4.7, grow * 0.62, aa * 2.7));
			let veil = smoothstep(0.1, 0.9, dens) * 0.36;
			let a = mix(left, veil, smoothstep(0.12, 0.45, aa)) * smoothstep(0.02, 0.2, dens);
			// lit as a rough white thing under the sky and the sun, never brighter than white paper would be there; thin
			// foam lets the water show through
			let foamC = 0.85 * (u.horizon * 0.62 + u.zenith * 0.3 + sunL * 0.07 * (0.4 + nl));
			col = mix(col, foamC, a * (0.5 + 0.3 * dens) * mix(0.3, 1.0, open));
		}
	}

	// a little haze with distance, a soft vignette
	col = mix(col, mix(u.horizon, u.zenith, 0.5) * 0.9, 1.0 - exp(-d * 0.012));
	col *= mix(1.0 - u.quiet.w, 1.0, open);
	let vig = 1.0 - 0.32 * dot(p, p);
	col *= vig;

	// the film: a soft shoulder on the light (worked in linear light to here), then the screen's curve
	col = 1.0 - exp(-col * u.exposure);
	col = pow(col, vec3f(1.0 / 2.2));
	col += (hash33(vec3f(frag, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the water on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./water-surface.js').WaterSurfaceConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function waterSurface(el, config = {}) {
	const o = waterSettings(config);
	const quality = waterQuality();
	const waves = waterWaves(config);
	const start = frameNow();
	const offset = waterOffset(o);

	const { stop } = createGpuStage(el, {
		shader: waterShader(quality),
		uniforms: UNIFORMS,
		alpha: false,
		scale: Math.min(1, quality.ratio / pixelRatio()),
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			const look = o.lookColors;
			const pitch = (o.pitch * Math.PI) / 180;
			const glint = glintGrid(o);
			const ring = ringOf(o);
			set({
				wave: waves.map((w) => [...w.dir, w.k, w.amp]),
				period: o.loop,
				pitch: [Math.cos(pitch), Math.sin(pitch)],
				tanH: Math.tan(((WATER_FOV / 2) * Math.PI) / 180),
				eye: WATER_EYE,
				focusD: focusDistance(o),
				aperture: Math.max(0, o.aperture),
				sparkle: Math.max(0, o.sparkle),
				grain: o.grain,
				sunDir: sunDirection(o),
				deep: waterLight(look.deep),
				scatter: waterLight(look.scatter),
				horizon: waterLight(look.horizon),
				zenith: waterLight(look.zenith),
				sun: waterLight(look.sun),
				power: look.power,
				exposure: look.exposure * 1.3,
				rough: glint.rough,
				glint: [glint.cell, glint.lives, glint.ticks],
				skyAt: [(o.seed * 1.37) % 7, (o.seed * 2.11) % 5],
				ring: [ring.x, ring.z, ring.omega, ring.amp],
				ampSum: waves.slice(0, GEOMETRY_WAVES).reduce((n, w) => n + w.amp, 0),
				foam: o.foam,
			});
		},
		resize({ set }) {
			set({ quiet: quietUniform(config.quiet, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight)) });
		},
		frame({ set }, now) {
			const time = waterTime(o, now - start) + offset;
			// each wave's phase at this moment in the loop, wrapped to a turn (kept exact here, not at every pixel)
			const phases = wavePhases(waves, time, o.loop);
			set({ time, waveT: waves.map((w, i) => [phases[i * 2], w.peaked, w.omega, 0]) });
		},
	});
	return stop;
}
