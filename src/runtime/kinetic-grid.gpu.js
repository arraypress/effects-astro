/**
 * @module @arraypress/effects-astro/kinetic-grid.gpu
 *
 * A wireframe grid that ripples where drops land, drawn with WebGPU: the
 * shader and what feeds it. The settings' defaults, the drops, pulses and waves
 * in plain JavaScript and the still are in ./kinetic-grid.js.
 *
 * After `grid_bg`, a Processing sketch shared with the owner (2026-11-20).
 */

import { createGpuStage } from './gpu-stage.js';
import { FULL_STRAIN, KINETIC_DEFAULTS, MAX_DROPS, MAX_PULSES, PULSE_BAND, WAVE, gridColors, gridRipples } from './kinetic-grid.js';
import { WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { gridStill } from './kinetic-grid.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** Grid cells across. */
	cols: 'f32',
	/** A wire's width, canvas px. */
	width: 'f32',
	/** Canvas px a CSS px. */
	ratio: 'f32',
	/** How bright a wire at rest is. */
	rest: 'f32',
	/** How far a fresh drop pushes the wires, widths. */
	height: 'f32',
	/** The ripples' speed (widths a second), waves (radians a width), half-width at landing and how fast it widens. */
	wave: 'vec4f',
	/** The calm core at a drop's centre, widths. */
	core: 'f32',
	/** Each drop: its place in widths, its age and its envelope (0 for an empty slot). */
	drops: `array<vec4f, ${MAX_DROPS}>`,
	/** Each pulse: its centre and radius in cells, and its brightness (0 for an empty slot). */
	pulses: `array<vec4f, ${MAX_PULSES}>`,
	/** The wires' colour, Oklab. */
	line: 'vec3f',
	/** The pulses' colour, Oklab. */
	pulse: 'vec3f',
	/** The ground, Oklab and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: every drop's push and stretch at a pixel, and the wires nearest the grid's rest place under it. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}

// Coverage of a line (or dot) of width w device px at a distance d px from its middle, anti-aliased.
fn cover(d: f32, w: f32) -> f32 {
	return clamp(0.5 * max(w, 1.0) + 0.5 - d, 0.0, 1.0) * min(w, 1.0);
}

// A pulse ring's light on a wire segment whose middle is m (cells).
fn pulseOn(m: vec2f) -> f32 {
	var p = 0.0;
	for (var i = 0; i < ${MAX_PULSES}; i++) {
		let q = u.pulses[i];
		if (q.w <= 0.0) { continue; }
		let b = max(0.0, 1.0 - abs(length(m - q.xy) - q.z) / ${PULSE_BAND.toFixed(3)});
		p = max(p, b * q.w);
	}
	return p;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// widths from the top left
	let px = pos.xy;
	let q = px / u.res.x;
	let quv = vec2f(px.x - 0.5 * u.res.x, 0.5 * u.res.y - px.y) / u.res.y;
	let calm = mix(1.0 - u.quiet.w, 1.0, quietOpen(quv, u.quiet));

	// every drop's ripple: the displacement D and its Jacobian J (xx, xy, yy; it is symmetric)
	var D = vec2f(0.0);
	var J = vec3f(0.0);
	for (var i = 0; i < ${MAX_DROPS}; i++) {
		let d = u.drops[i];
		if (d.w <= 0.0) { continue; }
		let v = q - d.xy;
		let r = max(length(v), 1e-5);
		let front = u.wave.x * d.z;
		let sig = u.wave.z + u.wave.w * d.z;
		let s = r - front;
		if (abs(s) > 3.2 * sig) { continue; }
		let g = exp(-(s * s) / (sig * sig));
		let e = exp(-(r * r) / (u.core * u.core));
		let h = 1.0 - e;
		let sn = sin(u.wave.y * s);
		let a = d.w * u.height;
		let f = a * sn * g * h;
		let df = a * (g * h * (u.wave.y * cos(u.wave.y * s) - 2.0 * s / (sig * sig) * sn) + sn * g * 2.0 * r / (u.core * u.core) * e);
		let dir = v / r;
		let fr = f / r;
		D += dir * f;
		J += vec3f(df * dir.x * dir.x + fr * (1.0 - dir.x * dir.x), (df - fr) * dir.x * dir.y, df * dir.y * dir.y + fr * (1.0 - dir.y * dir.y));
	}
	D *= calm;
	J *= calm;

	// the grid's rest place under this pixel, in cells, the rows centred down the height
	let rows = u.res.y / u.res.x * u.cols;
	let X = (q - D) * u.cols - vec2f(0.0, 0.5 * fract(rows));
	let n = floor(X + 0.5);
	let f = X - n;
	let cell = u.res.x / u.cols;
	// distance to the nearest vertical and horizontal wire, device px, through the stretch
	let dV = abs(f.x) * cell / length(vec2f(1.0 - J.x, J.y));
	let dH = abs(f.y) * cell / length(vec2f(J.y, 1.0 - J.z));
	let cV = cover(dV, u.width);
	let cH = cover(dH, u.width);
	// a wire brightens where it is stretched or squeezed along its length
	var tV = clamp((abs(J.z) + 0.5 * abs(J.y)) / ${FULL_STRAIN.toFixed(3)}, 0.0, 1.0);
	var tH = clamp((abs(J.x) + 0.5 * abs(J.y)) / ${FULL_STRAIN.toFixed(3)}, 0.0, 1.0);
	// and where it is carried off its place, so the ring reads all the way round
	let moved = clamp(length(D) * u.cols / 0.3, 0.0, 1.0);
	tV = max(tV, 0.7 * moved);
	tH = max(tH, 0.7 * moved);
	let lV = cV * mix(u.rest, 1.0, tV);
	let lH = cH * mix(u.rest, 1.0, tH);
	let glowW = 3.0 * u.ratio;
	let glow = 0.28 * (exp(-dV * dV / (glowW * glowW)) * tV + exp(-dH * dH / (glowW * glowW)) * tH);
	// the knots light while they move
	let knot = cover(length(vec2f(dV, dH)), 2.4 * u.width) * moved;
	var line = 1.0 - (1.0 - lV) * (1.0 - lH);
	line = clamp(line + glow + 0.6 * knot, 0.0, 1.0) * calm;

	// ring pulses light whole segments: each wire's segment is judged by its middle
	let pV = pulseOn(vec2f(n.x, floor(X.y) + 0.5));
	let pH = pulseOn(vec2f(floor(X.x) + 0.5, n.y));
	let pulse = clamp(1.4 * (cV * pV + cH * pH) + knot * max(pV, pH), 0.0, 1.0) * calm;

	let lab = mix(u.line, u.pulse, pulse);
	let alpha = max(line, pulse);
	if (u.bg.a > 0.0) { return vec4f(fromOklab(mix(u.bg.rgb, lab, alpha)), 1.0); }
	return vec4f(fromOklab(lab) * alpha, alpha);
}
`;

/**
 * Starts the grid on an element: a canvas inside it (its first), filling it.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./kinetic-grid.js').KineticGridConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function kineticGrid(el, config) {
	const o = { ...KINETIC_DEFAULTS, ...config };
	const speed = Math.max(0, o.speed);
	const size = Math.max(0.25, o.size);
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [line, pulse] = gridColors(config).map(lab);
	const start = frameNow();
	/** The canvas's height over its width. */
	let aspect = 1;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		setup({ set }) {
			set({
				cols: Math.max(1, o.cols),
				rest: o.rest,
				height: WAVE.amp * size * Math.min(1.6, Math.max(0, o.strength)),
				wave: [WAVE.speed * size, (2 * Math.PI) / (WAVE.wavelength * size), WAVE.sigma * size, WAVE.spread * size],
				core: WAVE.core * size,
				bg: o.background && o.background !== 'transparent' ? [...lab(o.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, canvas, ratio }) {
			aspect = canvas.height / canvas.width;
			set({ width: o.width * ratio, ratio, quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set }, now) {
			set({ ...gridRipples(((now - start) / 1000) * speed, { ...o, size }, aspect), line, pulse });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[line, pulse] = gridColors({ colors: next.glint ? [next.colors[0], next.glint] : next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
