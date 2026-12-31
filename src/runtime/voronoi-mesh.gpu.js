/**
 * @module @arraypress/effects-astro/voronoi-mesh.gpu
 *
 * A Voronoi mesh of thin lines in two nested tiers, drawn with WebGPU: the
 * shader and what feeds it. The settings, the clocks, the seeds and cells in
 * plain JavaScript and the still are in ./voronoi-mesh.js.
 *
 * After `voronoi_bg`, a Processing sketch shared with the owner (2026-11-20);
 * the lattice hash is Dave Hoskins' Hash without Sine (MIT, © 2014 David
 * Hoskins).
 */

import { createGpuStage } from './gpu-stage.js';
import { DEAD_ZONE, INNER_WIDTH, MAX_INNER, ORBIT_HZ, PHASE_JITTER, PULSE_HZ, WIDTH_BOOST, clockAt, driveAt, meshColors, seedOptions, withDefaults } from './voronoi-mesh.js';
import { WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { meshStill } from './voronoi-mesh.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** Macro cells across the width. */
	cells: 'f32',
	/** Where the grid starts, in cells. */
	offset: 'vec2f',
	/** The seeds' clock, seconds. */
	clock: 'f32',
	/** The furthest a macro seed rests off its square's centre, in cells. */
	jitter: 'f32',
	/** The widest it orbits, in cells. */
	orbit: 'f32',
	/** Inner seeds a macro cell. */
	inner: 'f32',
	/** How far out the inner seeds push, in cells. */
	spread: 'f32',
	/** How far they pulse, 0–1. */
	pulse: 'f32',
	/** The macro and inner lines' widths, canvas px. */
	width: 'vec2f',
	/** The macro and inner lines' opacity. */
	alpha: 'vec2f',
	/** The macro lines' colour, Oklab. */
	macroInk: 'vec3f',
	/** The inner lines' colour, Oklab. */
	innerInk: 'vec3f',
	/** The ground, Oklab and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** WGSL: the hash, the seeds and the pulse, which `hash33`, `macroSeed`, `innerSeeds` and `pulseWave` work out in JavaScript. */
const WGSL_SEEDS = `
const TAU = 6.28318530718;
${WGSL_HASH33}
fn macroSeed(c: vec2f) -> vec2f {
	let a = hash33(vec3f(c, 0.0));
	let b = hash33(vec3f(c, 1.0));
	let ph = TAU * (${ORBIT_HZ} * u.clock + a.z);
	return c + 0.5 + (a.xy - 0.5) * 2.0 * u.jitter + vec2f(cos(ph), sin(ph)) * u.orbit * (0.7 + 0.3 * b.x);
}
fn pulseWave(t: f32) -> f32 {
	let s = sin(3.14159265 * clamp((t - ${DEAD_ZONE / 2}) / ${1 - DEAD_ZONE}, 0.0, 1.0));
	return s * s;
}
fn innerSeed(c: vec2f, s: vec2f, b: vec3f, k: f32) -> vec2f {
	let h = hash33(vec3f(c, 2.0 + k));
	let ang = TAU * ((k + 0.5 + 0.6 * (h.x - 0.5)) / u.inner + b.z);
	let t = fract(${PULSE_HZ} * u.clock + b.y + (h.y - 0.5) * ${2 * PHASE_JITTER});
	let r = u.spread * (0.7 + 0.4 * h.z) * (1.0 - u.pulse * (1.0 - pulseWave(t)));
	return s + r * vec2f(cos(ang), sin(ang));
}
`;

/** The shader: the distance from a pixel to its macro cell's border and to its inner cell's, each drawn as a line. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_SEEDS}

// A line's coverage at d device px from its centre, w device px wide;
// under a pixel wide it fades rather than thins, so it never breaks up.
fn line(d: f32, w: f32) -> f32 {
	return clamp(0.5 + 0.5 * max(w, 1.0) - d, 0.0, 1.0) * min(w, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Counted from the top left, as the still's polygons are.
	let px = pos.xy;
	let unit = u.res.x / u.cells;
	let p = px / unit + u.offset;
	let ip = floor(p);

	// The macro tier: the nearest seed, then the nearest bisector around it.
	var best = 1e9;
	var bc = ip;
	var bs = ip;
	for (var j = -1; j <= 1; j++) {
		for (var i = -1; i <= 1; i++) {
			let c = ip + vec2f(f32(i), f32(j));
			let s = macroSeed(c);
			let d = dot(s - p, s - p);
			if (d < best) { best = d; bc = c; bs = s; }
		}
	}
	var edge = 1e9;
	for (var j = -1; j <= 1; j++) {
		for (var i = -1; i <= 1; i++) {
			if (i == 0 && j == 0) { continue; }
			let s = macroSeed(bc + vec2f(f32(i), f32(j)));
			let n = s - bs;
			let l = length(n);
			if (l > 1e-5) { edge = min(edge, dot(0.5 * (s + bs) - p, n / l)); }
		}
	}

	// The inner tier: the same among only this cell's inner seeds.
	var iedge = 1e9;
	if (u.inner > 0.5) {
		let b = hash33(vec3f(bc, 1.0));
		var ib = 1e9;
		var iseed = bs;
		var ik = -1.0;
		for (var k = 0; k < ${MAX_INNER}; k++) {
			if (f32(k) >= u.inner) { break; }
			let q = innerSeed(bc, bs, b, f32(k));
			let d = dot(q - p, q - p);
			if (d < ib) { ib = d; iseed = q; ik = f32(k); }
		}
		for (var k = 0; k < ${MAX_INNER}; k++) {
			if (f32(k) >= u.inner) { break; }
			if (f32(k) == ik) { continue; }
			let q = innerSeed(bc, bs, b, f32(k));
			let n = q - iseed;
			let l = length(n);
			if (l > 1e-5) { iedge = min(iedge, dot(0.5 * (q + iseed) - p, n / l)); }
		}
	}

	let uv = vec2f(px.x - 0.5 * u.res.x, 0.5 * u.res.y - px.y) / u.res.y;
	let hush = mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet));
	let am = line(edge * unit, u.width.x) * u.alpha.x * hush;
	let ai = line(iedge * unit, u.width.y) * u.alpha.y * hush;
	if (u.bg.a > 0.5) {
		// On the ground: inner, then macro over it, mixed in Oklab.
		return vec4f(fromOklab(mix(mix(u.bg.rgb, u.innerInk, ai), u.macroInk, am)), 1.0);
	}
	// No ground: premultiplied, macro over inner.
	return vec4f(fromOklab(u.macroInk) * am + fromOklab(u.innerInk) * ai * (1.0 - am), am + ai * (1.0 - am));
}
`;

/**
 * Starts the mesh on an element: a canvas inside it (its first), filling it.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./voronoi-mesh.js').VoronoiMeshConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function voronoiMesh(el, config) {
	const o = withDefaults(config);
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [macroInk, innerInk] = meshColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		setup({ set }) {
			set({
				...seedOptions(config),
				cells: Math.max(0.5, o.cells),
				offset: config.offset ?? [0, 0],
				bg: o.background && o.background !== 'transparent' ? [...lab(o.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, canvas }) {
			set({ quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set, ratio }, now) {
			const t = ((now - start) / 1000) * Math.max(0, speed);
			const drive = driveAt(t, o.breathe);
			const w = o.width * (1 + drive * WIDTH_BOOST) * ratio;
			set({
				clock: clockAt(t, o.breathe),
				width: [w, w * INNER_WIDTH],
				alpha: [Math.min(1, o.opacity[0] * (1 + drive)), o.inner > 0 ? o.opacity[1] : 0],
				macroInk,
				innerInk,
			});
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[macroInk, innerInk] = meshColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
