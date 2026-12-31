/**
 * @module @arraypress/effects-astro/height-field
 *
 * A surface of waves simulated on the GPU, cheaply: a grid of heights and
 * vertical speeds in a pair of textures taking turns (./feedback.js),
 * stepped by a damped wave equation. The cells are square, so waves run at
 * the same speed every way. Pushes from the pointer dent it; each effect
 * writes its own step shader round the shared pieces (WGSL_HEIGHT_FIELD),
 * so a liquid metal and a pond differ only in what holds the water.
 *
 * The grid has y up, as the pointer gives it: its first row is the bottom.
 * Whoever draws it reads a height and its speed with `fineAt(state, uv)`, y up too.
 *
 * Heights and speeds are fine numbers (./fine.js): rounded to half
 * floats, a wave's small changes would be lost, and a polished surface would
 * show it.
 *
 * @example
 * const STEP = `${WGSL_HEIGHT_FIELD}
 * @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
 * 	let s = waveState(vec2i(pos.xy));
 * 	let v = (s.y + waveForce(s) - wavePushes(pos.xy / vec2f(textureDimensions(state)))) * u.motion.z;
 * 	return wavePack(s.x + v, v);
 * }`;
 * const field = keep(await createHeightField(gpu, { code: STEP }));
 */

import { createPass } from './pass.js';
import { FINE_FORMAT, WGSL_FINE } from './fine.js';
import { createFeedback } from './feedback.js';

/** The most pushes one step takes. */
export const MAX_PUSHES = 20;

/**
 * How many steps a surface that runs at its own rate is due each frame,
 * keeping what is left over for the next. After a stall it takes the most a
 * frame may, and lets the rest go.
 *
 * @param {number} rate Steps a second.
 * @param {number} most The most in one frame.
 * @returns {{ due: (time: number) => number, reset: () => void }} `due`, the
 *   steps for a frame of `time` seconds; `reset` forgets what is left over.
 */
export function stepClock(rate, most) {
	let backlog = 0;
	return {
		due(time) {
			backlog += time;
			let steps = 0;
			while (backlog >= 1 / rate && steps < most) {
				backlog -= 1 / rate;
				steps++;
			}
			if (steps === most) backlog = 0;
			return steps;
		},
		reset() {
			backlog = 0;
		},
	};
}

/** What a step shader reads, as `u.name`. */
const UNIFORMS = {
	motion: 'vec4f', // the wave, the spring, the share of speed kept, the viscosity
	push: `array<vec4f, ${MAX_PUSHES}>`, // x, y and radius in box heights, and strength
	pushes: 'i32',
	aspect: 'f32',
};

/**
 * WGSL for a step shader: the state and its neighbours, the forces on a
 * cell, and the pushes. The grid is a texture called `state`; includes WGSL_FINE.
 *
 * - `waveState(cell: vec2i) -> vec4f`: height, speed, and the Laplacian of
 *   each (how far the cell sits below its neighbours).
 * - `waveForce(s: vec4f) -> f32`: the change in speed this step: the wave
 *   (`u.motion.x`, speed squared in cells a step, at most 0.5), a spring
 *   back to rest (`u.motion.y`) and viscosity evening out speeds
 *   (`u.motion.w`). `u.motion.z` is the share of speed kept each step, for
 *   the shader to apply as it likes.
 * - `wavePushes(uv: vec2f) -> f32`: how far the pushes press the cell down
 *   this step. Each is a dent ringed by a smaller swell (a difference of
 *   gaussians that adds no volume), at x, y in box heights.
 * - `wavePack(h: f32, v: f32) -> vec4f`: the new state, clamped.
 */
export const WGSL_HEIGHT_FIELD = `
${WGSL_FINE}
fn waveState(cell: vec2i) -> vec4f {
	let s = fineCell(state, cell);
	let l = fineCell(state, cell - vec2i(1, 0));
	let r = fineCell(state, cell + vec2i(1, 0));
	let t = fineCell(state, cell + vec2i(0, 1));
	let b = fineCell(state, cell - vec2i(0, 1));
	return vec4f(s, l + r + t + b - 4.0 * s);
}

fn waveForce(s: vec4f) -> f32 {
	return u.motion.x * s.z - u.motion.y * s.x + u.motion.w * s.w;
}

fn wavePushes(uv: vec2f) -> f32 {
	let p = uv * vec2f(u.aspect, 1.0);
	var dent = 0.0;
	for (var i = 0; i < u.pushes; i++) {
		let push = u.push[i];
		let d = p - push.xy;
		let k = dot(d, d) / (push.z * push.z);
		dent += push.w * (exp(-k) - 0.25 * exp(-k * 0.25));
	}
	return dent;
}

fn wavePack(h: f32, v: f32) -> vec4f {
	return finePack(clamp(vec2f(h, v), vec2f(-6.0, -3.0), vec2f(6.0, 3.0)));
}
`;

/**
 * @typedef {import('./height-field.js').WaveMotion} WaveMotion
 */

/**
 * @typedef {object} HeightField
 * @property {(values: Record<string, import('./uniforms.js').UniformValue>) => void} set Sets some of the step's own uniforms.
 * @property {(textures: Record<string, GPUTextureView>) => void} bind Sets some of the step's own textures.
 * @property {(longSide: number, aspect: number) => void} resize Sizes the
 *   grid: `longSide` cells along the box's longer side, square cells; flat.
 * @property {(encoder: GPUCommandEncoder, motion: WaveMotion, pushes: Float32Array, count: number) => void} step
 *   One step. `pushes` has room for MAX_PUSHES: x, y (box heights), radius and
 *   strength for each, of which the first `count` push.
 * @property {(encoder: GPUCommandEncoder) => void} clear Flattens the surface.
 * @property {() => GPUTextureView} view The surface now, for a shader's `state`.
 * @property {() => void} destroy Frees its textures and buffers.
 */

/**
 * Sets up a height field with a step shader built on WGSL_HEIGHT_FIELD.
 * Call its `resize` before stepping it.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {object} step The step.
 * @param {string} step.code Its shader: the grid is the texture `state`, and what it returns is `wavePack`'s.
 * @param {Record<string, string>} [step.uniforms] What it reads of its own as `u.name`, with their WGSL types.
 * @param {Record<string, import('./gpu.js').SamplerKind>} [step.textures] The textures it reads of its own.
 * @returns {Promise<HeightField>} The field, its shader compiled.
 */
export async function createHeightField(gpu, { code, uniforms = {}, textures = {} }) {
	const [state, pass] = await Promise.all([
		createFeedback(gpu, { format: FINE_FORMAT }),
		createPass(gpu, { code, uniforms: { ...UNIFORMS, ...uniforms }, textures: { state: 'linear', ...textures }, format: FINE_FORMAT }),
	]);
	return {
		set: pass.set,
		bind: pass.bind,
		resize(longSide, aspect) {
			const cols = aspect >= 1 ? longSide : Math.round(longSide * aspect);
			state.resize(Math.max(2, cols), Math.max(2, Math.round(cols / aspect)));
			pass.set({ aspect });
		},
		step(encoder, motion, pushes, count) {
			pass.set({ motion: [motion.speed, motion.spring, motion.keep, motion.viscosity], push: pushes, pushes: Math.min(count, MAX_PUSHES) });
			pass.bind({ state: state.view() });
			state.draw(encoder, 0, (render) => pass.draw(render));
		},
		clear: (encoder) => state.draw(encoder, 0, () => {}),
		view: () => state.view(),
		destroy() {
			state.destroy();
			pass.destroy();
		},
	};
}
