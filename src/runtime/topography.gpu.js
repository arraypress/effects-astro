/**
 * @module @arraypress/effects-astro/topography.gpu
 *
 * Draws the survey map of ./topography.js. The land, its clock, the mound
 * under the pointer and the numbers' places are in that file (`survey`);
 * here are the shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes } from './gpu-texture.js';
import { WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { RAMP, WGSL_RAMP } from './ramp.gpu.js';
import { COLORS, HIGH, LATTICE, LOW, MAJOR_WIDTH, MAX_LABELS, OCTAVES, TOPOGRAPHY_DEFAULTS, digitStrip, survey } from './topography.js';
import { gradientUniform, MAX_COLORS } from './dot-surface.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { withDefaults } from './settings.js';

/**
 * What the shader reads, as `u.name`. Those named after a setting are that setting; colours are in Oklab, and `uv` runs
 * up from the middle of the screen, its height 1.
 */
const UNIFORMS = {
	ratio: 'f32', // device px a CSS px
	zoom: 'f32', // lattice cells a uv unit, the largest octave
	drift: `array<vec4f, ${OCTAVES.length / 2}>`, // how far each octave has drifted, two to a vector (`driftAt`)
	levels: 'f32', // lines a unit of height
	major: 'f32',
	width: 'f32', // `thickness`, device px
	ground: 'vec3f', // `background`
	pointer: 'vec4f', // the pointer's mound: where it is (uv), how strong and how wide
	rise: 'f32', // how high the mound is, units of height
	glow: 'f32',
	places: `array<vec4f, ${MAX_LABELS}>`, // each number's middle (device px, y up) and the way its type runs
	digits: `array<vec4f, ${MAX_LABELS}>`, // its digits (`digitsOf`)
	shown: `array<vec4f, ${MAX_LABELS}>`, // how far it has faded in, and how many digits it has
	labels: 'f32', // how many numbers there are
	cell: 'vec2f', // a digit's cell in the strip, device px
	ramp: RAMP, // `colors` (`gradientUniform`)
	ramps: 'f32', // how many of them
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: the land's height, the lines through it, the numbers, then the colours by height. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_RAMP}
${WGSL_QUIET}

// Value noise and its gradient: one read gives the cell's four corners.
fn noised(p: vec2f) -> vec3f {
	let i = floor(p);
	let f = p - i;
	let v = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	let dv = 30.0 * f * f * (f * (f - 2.0) + 1.0);
	// the lattice repeats: ${LATTICE} is a power of two, so the low bits of a cell are its place in it, left of 0 too
	let c = textureLoad(lattice, vec2i(i) & vec2i(${LATTICE - 1}), 0);
	let k = c.x - c.y - c.z + c.w;
	return vec3f(c.x + (c.y - c.x) * v.x + (c.z - c.x) * v.y + k * v.x * v.y, dv * vec2f(c.y - c.x + k * v.y, c.z - c.x + k * v.x));
}

// The land: height and its slope, a uv unit.
fn field(uv: vec2f) -> vec3f {
	let p = uv * u.zoom;
	var h = vec3f(0.0);
	var n: vec3f;
${OCTAVES.map(({ amp, rows: [a, b, c, d] }, k) => {
	const r0 = `vec2f(${a.toFixed(6)}, ${b.toFixed(6)})`;
	const r1 = `vec2f(${c.toFixed(6)}, ${d.toFixed(6)})`;
	return `	n = noised(vec2f(dot(p, ${r0}), dot(p, ${r1})) + u.drift[${k >> 1}].${k % 2 ? 'zw' : 'xy'});
	h += ${amp.toFixed(4)} * vec3f(n.x, n.y * ${r0} + n.z * ${r1});`;
}).join('\n')}
	return vec3f(h.x, h.yz * u.zoom);
}

// Coverage of a line d px from its middle, w px wide, anti-aliased over a pixel.
fn line(d: f32, w: f32) -> f32 {
	return clamp(max(w, 1.0) * 0.5 + 0.5 - d, 0.0, 1.0) * min(w, 1.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = (frag - 0.5 * u.res) / u.res.y;
	var h = field(uv);

	// The pointer: a low mound under it, and a glow a little wider.
	let toP = uv - u.pointer.xy;
	let r2 = dot(toP, toP) / (u.pointer.w * u.pointer.w);
	let mound = exp(-r2) * u.pointer.z * u.rise;
	h += vec3f(mound, toP * (-2.0 / (u.pointer.w * u.pointer.w)) * mound);
	let glow = exp(-r2 * 0.55) * u.pointer.z * u.glow;

	// Distance to the nearest line and the nearest index line, in px.
	let slope = max(length(h.yz) / u.res.y * u.levels, 1e-6);
	let spacing = 1.0 / slope;
	let x = h.x * u.levels;
	let d = abs(x - floor(x + 0.5)) * spacing;
	let w = u.width * (1.0 + 0.45 * min(glow, 1.0));
	var fine = line(d, w) * mix(0.42, 0.75, min(glow, 1.0));
	// Fine lines fade where they crowd closer than a few px.
	fine *= smoothstep(w + 1.0, w + 4.0 * u.ratio, spacing);
	var index = 0.0;
	if (u.major > 0.5) {
		let xm = x / u.major;
		let dm = abs(xm - floor(xm + 0.5)) * spacing * u.major;
		let wm = w * ${MAJOR_WIDTH.toFixed(1)};
		index = line(dm, wm) * mix(0.8, 1.0, min(glow, 1.0)) * smoothstep(wm + 1.0, wm + 4.0 * u.ratio, spacing * u.major);
	}
	// A soft halo round the lines where they glow.
	let halo = glow * 0.22 * exp(-d / (2.5 * u.ratio)) * smoothstep(2.0, 8.0 * u.ratio, spacing);

	// Breaks in the lines for the numbers, and the numbers.
	var gap = 0.0;
	var text = 0.0;
	for (var i = 0; i < ${MAX_LABELS}; i++) {
		if (f32(i) >= u.labels) { break; }
		let l = u.places[i];
		let shown = u.shown[i].xy;
		let o = frag - l.xy;
		let q = vec2f(dot(o, l.zw), dot(o, vec2f(-l.w, l.z)));
		let hw = shown.y * u.cell.x * 0.5;
		let box = abs(q) - vec2f(hw + u.cell.y * 0.4, u.cell.y * 0.42);
		gap = max(gap, (1.0 - smoothstep(-u.ratio, u.ratio, max(box.x, box.y))) * shown.x);
		if (abs(q.x) < hw && abs(q.y) < u.cell.y * 0.5) {
			let cx = (q.x + hw) / u.cell.x;
			let digit = u.digits[i][min(u32(cx), 3u)];
			text = max(text, textureSampleLevel(atlas, atlasSampler, vec2f((digit + fract(cx)) / 10.0, 0.5 - q.y / u.cell.y), 0.0).r * shown.x);
		}
	}

	let t = (h.x - ${LOW.toFixed(3)}) / ${(HIGH - LOW).toFixed(3)};
	var ink = ramp(t, u.ramp, u.ramps);
	// Lit lines move away from the ground: lighter on a dark map, deeper on paper.
	let away = select(-1.0, 1.0, ink.x > u.ground.x);
	ink.x += away * 0.1 * min(glow, 1.0);
	// The ground shades a touch with height, and warms under the glow.
	var ground = u.ground;
	ground.x += (clamp(t, 0.0, 1.0) - 0.5) * 0.03 * away;
	ground = mix(ground, ink, 0.06 * min(glow, 1.0));

	let calm = mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet));
	let inked = clamp(max(fine, index) * (1.0 - gap) + halo, 0.0, 1.0) * calm;
	var col = mix(ground, ink, inked);
	col = mix(col, ink, text * 0.9 * calm);
	return vec4f(fromOklab(col), 1.0);
}
`;

/**
 * Starts the topography on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./topography.js').TopographyConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function topography(el, config) {
	const c = withDefaults(TOPOGRAPHY_DEFAULTS, config);
	const land = survey(el, config);
	let colors = pickColors(config, COLORS);
	let cell = /** @type {[number, number]} */ ([1, 1]);
	/** The digits on the device there is now. */
	let atlas = /** @type {import('./gpu-texture.js').Bytes | null} */ (null);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { lattice: 'nearest', atlas: 'linear' },
		alpha: false,
		still: land.still,
		setup({ gpu, set, bind, keep }) {
			const lattice = keep(gpuBytes(gpu));
			lattice.write(land.lattice, LATTICE, LATTICE);
			atlas = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ lattice: lattice.view, atlas: atlas.view });
			set({
				zoom: land.zoom,
				levels: land.levels,
				major: land.major,
				rise: land.rise,
				glow: c.interactive ? c.glow : 0,
				ground: toOklab(parseColor(c.background)),
			});
		},
		resize({ set, bind, ratio }) {
			if (c.labels) {
				const strip = digitStrip(ratio);
				cell = strip.cell;
				if (atlas?.write(strip.ink, strip.width, strip.height)) bind({ atlas: atlas.view });
			}
			set({ ratio, width: c.thickness * ratio, cell });
		},
		frame({ set, canvas, still }, _now, dt) {
			const aspect = canvas.width / canvas.height;
			if (!still) land.step(aspect, dt);
			const labels = c.labels ? land.place(aspect, canvas.height, cell, still ? 0 : dt) : [];
			/** Four numbers a label, zeros for those there are not. */
			const four = (/** @type {(label: import('./topography.js').Elevation) => number[]} */ of) => Array.from({ length: MAX_LABELS }, (_, i) => (labels[i] ? of(labels[i]) : [0, 0, 0, 0]));
			set({
				drift: land.drift(),
				pointer: land.pointer(),
				quiet: quietUniform(config.quiet, aspect),
				ramp: gradientUniform(colors),
				ramps: Math.min(MAX_COLORS, colors.length),
				labels: labels.length,
				places: four(({ at }) => at),
				digits: four(({ digits }) => digits),
				shown: four(({ alpha, count }) => [alpha, count, 0, 0]),
			});
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
