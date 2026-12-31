/**
 * @module @arraypress/effects-astro/cascade-grid.gpu
 *
 * A grid of cells run like a scrolling spectrogram, drawn with WebGPU: the
 * shader and what feeds it. The settings, the lattice and the levels in plain
 * JavaScript and the still are in ./cascade-grid.js.
 *
 * After `hex_spectrogram_bg` and `circle_grid_bg`, Processing sketches
 * shared with the owner (2026-11-20); the noise's lattice hash is Dave
 * Hoskins' Hash without Sine (MIT, © 2014 David Hoskins).
 */

import { createGpuStage } from './gpu-stage.js';
import { DIRECTIONS, FILLS, cascadeColors, cascadeOptions, latticeOf } from './cascade-grid.js';
import { WGSL_GRADIENT_NOISE, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { cascadeStill } from './cascade-grid.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** A cell's width, canvas px. */
	pitch: 'f32',
	/** 1 for staggered hexagons, 0 for dots on a square grid. */
	hex: 'f32',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Seconds between one column and the next. */
	lag: 'f32',
	/** How fast the spectrum changes, noise units a second. */
	evolve: 'f32',
	/** Noise units a row. */
	scale: 'f32',
	/** The noise window stretched to 0–1. */
	range: 'vec2f',
	/** How much busier the low rows are. */
	tilt: 'f32',
	/** Where the noise starts: a band and a time shift. */
	offset: 'vec2f',
	/** The spectrum axis and the cascade axis, each as (column, row). */
	dir: 'vec4f',
	/** A cell's size, idle and reactive, a share of the cell. */
	size: 'vec2f',
	/** The outline's width, idle and reactive, a share of the cell. */
	stroke: 'vec2f',
	/** A cell's opacity, idle and reactive. */
	alpha: 'vec2f',
	/** How a cell is drawn, by its number in FILLS. */
	fill: 'f32',
	/** An idle cell's colour, Oklab. */
	lo: 'vec3f',
	/** A reactive one's, Oklab. */
	hi: 'vec3f',
	/** The ground behind the cells, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: the nearest cell, its band's level, and the cell drawn at that level. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_GRADIENT_NOISE}

// A band's level at a moment: two octaves of noise over (band, time), spread
// to about the sketches' Perlin noise (most of it 0.3-0.7), the window
// stretched to 0-1, and the tilt lifting the low end (h 0 to 0.5).
fn cascadeLevel(a: f32, b: f32, h: f32, t: f32) -> f32 {
	let s = (t - b * u.lag) * u.evolve + u.offset.y;
	let p = vec2f(a * u.scale + u.offset.x, s);
	let n = 0.5 + 2.2 * ((2.0 * gnoise(p) + gnoise(p * 2.03 + 17.0)) / 3.0 - 0.5);
	var v = clamp((n - u.range.x) / (u.range.y - u.range.x), 0.0, 1.0);
	let lift = u.tilt * max(0.0, 1.0 - 2.0 * h);
	if (lift > 0.0) { v += lift * gnoise(vec2f(a * 0.3 + 50.0 + u.offset.x, s * 1.7)); }
	return clamp(v, 0.0, 1.0);
}

// A pointy-top hexagon's distance, its apothem r (iq's, turned a quarter).
fn sdHex(point: vec2f, r: f32) -> f32 {
	let k = vec3f(-0.866025404, 0.5, 0.577350269);
	var p = abs(point.yx);
	p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
	p -= vec2f(clamp(p.x, -k.z * r, k.z * r), r);
	return length(p) * sign(p.y);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// x from the left edge, y down from the middle row.
	let px = vec2f(pos.x, pos.y - 0.5 * u.res.y);
	let rowH = u.pitch * mix(1.0, 0.866025404, u.hex);
	// The nearest cell centre, in the two rows either side of the point (one column in each).
	let r0 = floor(px.y / rowH);
	var best = 1e9;
	var cell = vec2f(0.0);
	var centre = vec2f(0.0);
	for (var i = 0; i < 2; i++) {
		let r = r0 + f32(i);
		// rows above the middle are negative: r - 2 floor(r / 2), as % would take their sign
		let shift = u.hex * 0.5 * (r - 2.0 * floor(r / 2.0));
		let c = floor(px.x / u.pitch - shift);
		let at = vec2f((c + 0.5 + shift) * u.pitch, r * rowH);
		let d = px - at;
		let dist = dot(d, d);
		if (dist < best) { best = dist; cell = vec2f(c, r); centre = at; }
	}

	let a = dot(u.dir.xy, cell);
	let b = dot(u.dir.zw, cell);
	// How far up the spectrum: from the bottom (rows), or from the left (columns).
	let h = select(0.5 - centre.y / u.res.y, centre.x / u.res.x, u.dir.x > 0.5);
	var v = cascadeLevel(a, b, h, u.time);
	let q = vec2f(centre.x - 0.5 * u.res.x, -centre.y) / u.res.y;
	v *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));

	let rad = 0.5 * u.pitch * mix(u.size.x, u.size.y, v);
	let d = px - centre;
	let sd = select(length(d) - rad, sdHex(d, rad), u.hex > 0.5);
	let w = 0.5 * u.pitch * mix(u.stroke.x, u.stroke.y, v);
	let op = mix(u.alpha.x, u.alpha.y, v);
	let col = fromOklab(mix(u.lo, u.hi, v));
	// Solid: the shape. Outline and core: a ring on its edge, at least a pixel wide.
	var alpha = op * select(clamp(0.5 - (abs(sd) - max(w, 0.5)), 0.0, 1.0), clamp(0.5 - sd, 0.0, 1.0), u.fill < 0.5);
	var ink = col * alpha;
	if (u.fill > 1.5) {
		// The solid core, grown with the level, over the outline.
		let cd = select(length(d) - rad * v, sdHex(d, rad * v), u.hex > 0.5);
		let core = clamp(0.5 - cd, 0.0, 1.0) * v * u.alpha.y;
		ink = fromOklab(u.hi) * core + ink * (1.0 - core);
		alpha = core + alpha * (1.0 - core);
	}
	return vec4f(ink + u.bg.rgb * u.bg.a * (1.0 - alpha), alpha + u.bg.a * (1.0 - alpha));
}
`;

/**
 * Starts the grid on an element: a canvas inside it (its first), filling it.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./cascade-grid.js').CascadeGridConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function cascadeGrid(el, config) {
	const o = cascadeOptions(config);
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [lo, hi] = cascadeColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		setup({ set }) {
			set({
				hex: o.cell === 'hex',
				lag: o.lag,
				evolve: o.evolve,
				scale: o.scale,
				range: [o.range[0], Math.max(o.range[1], o.range[0] + 1e-3)],
				tilt: o.tilt,
				offset: o.offset,
				dir: DIRECTIONS[o.direction],
				size: [o.idle, o.reactive],
				stroke: o.stroke,
				alpha: o.opacity,
				fill: FILLS[o.fill],
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, canvas, ratio }) {
			set({ pitch: latticeOf(config, canvas.width, ratio).pitch, quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), lo, hi });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[lo, hi] = cascadeColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
