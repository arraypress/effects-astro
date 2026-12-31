/**
 * @module @arraypress/effects-astro/ink-field/sim.gpu
 *
 * The ink field's fluid on the GPU: a small stable-fluids sim (velocity,
 * pressure, dye) that six ambient emitters keep moving and the pointer
 * stirs (./motion.js). Adapted from Trirat's ink shader for LumiThemes
 * (smoke-sim.ts), itself ported from a reference stable-fluids sim; its
 * passes are his, unchanged.
 *
 * - Velocity and pressure live on a coarse grid; the dye on one DYE_SCALE
 *   times finer, for sharper edges.
 * - Forces and decay are scaled by the frame time, not the frame.
 * - The grid is a fixed size, whatever the device pixel ratio.
 * - A splat may come at any time (a press between two frames): it waits, and
 *   is laid in order at the start of the next `step`.
 */

import { createPass } from '../gpu-pass.js';
import { createGpuFeedback } from '../gpu-feedback.js';
import { inkMotion, DYE_SCALE, PRESSURE_ITERATIONS, CURL_STRENGTH, STRIPES } from './motion.js';
import { ADVECT, DIVERGENCE, PRESSURE, GRADIENT, CURL, VORTICITY, SPLAT } from './shaders.gpu.js';

/** What the velocity is kept in, the dye, and the fields of one number (pressure, divergence, curl). */
const VELOCITY_FORMAT = 'rg16float';
const DYE_FORMAT = 'rgba16float';
const SCALAR_FORMAT = 'r16float';

/**
 * @typedef {import('../gpu-feedback.js').GpuFeedback} GpuFeedback
 * @typedef {import('../gpu-pass.js').Pass} Pass
 * @typedef {import('./motion.js').InkMotion} InkMotion
 */

/**
 * The sim: its motion, of which `step` is recorded into a frame.
 *
 * @typedef {object} InkSim
 * @property {InkMotion['resize']} resize Fits the grid to a canvas's shape; rebuilds (and reseeds) the sim if the grid changed.
 * @property {InkMotion['stir']} stir Stirs the ink as the pointer moves.
 * @property {InkMotion['drop']} drop Drops a dollop of ink at a point.
 * @property {InkMotion['kick']} kick Stirs the whole field at once, as a beat would.
 * @property {(encoder: GPUCommandEncoder, dt: number) => void} step Lays the splats that are waiting,
 *   then moves the sim on by `dt` seconds, emitters included (0 only lays them).
 * @property {(frames: number) => void} warm Runs `frames` steps of 1/60 s at once; between frames only.
 * @property {() => GPUTextureView} dye The dye now, y up.
 * @property {() => void} destroy Frees its textures and buffers.
 */

/**
 * Builds the sim. Call its `resize` before stepping it.
 *
 * @param {import('../gpu.js').Gpu} gpu The device.
 * @returns {Promise<InkSim>} The sim, its shaders compiled.
 */
export async function createInkSim(gpu) {
	const splatting = { code: SPLAT, uniforms: { at: 'vec2f', value: 'vec3f', stripe: 'vec2f', radius: 'f32', aspect: 'f32' }, textures: /** @type {const} */ ({ field: 'linear' }) };
	const advecting = { code: ADVECT, uniforms: { dt: 'f32', keep: 'f32' }, textures: /** @type {const} */ ({ velocity: 'linear', field: 'linear' }) };
	const [fields, passes] = await Promise.all([
		Promise.all(/** @type {GPUTextureFormat[]} */ ([VELOCITY_FORMAT, DYE_FORMAT, SCALAR_FORMAT, SCALAR_FORMAT, SCALAR_FORMAT]).map((format) => createGpuFeedback(gpu, { format }))),
		Promise.all([
			createPass(gpu, { ...splatting, format: VELOCITY_FORMAT }),
			createPass(gpu, { ...splatting, format: DYE_FORMAT }),
			createPass(gpu, { ...advecting, format: VELOCITY_FORMAT }),
			createPass(gpu, { ...advecting, format: DYE_FORMAT }),
			createPass(gpu, { code: CURL, textures: { velocity: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: VORTICITY, uniforms: { strength: 'f32', dt: 'f32' }, textures: { velocity: 'linear', curl: 'linear' }, format: VELOCITY_FORMAT }),
			createPass(gpu, { code: DIVERGENCE, textures: { velocity: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: PRESSURE, textures: { pressure: 'linear', divergence: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: GRADIENT, textures: { pressure: 'linear', velocity: 'linear' }, format: VELOCITY_FORMAT }),
		]),
	]);
	const [velocity, dye, pressure, divergence, spin] = fields;
	const [pushing, inking, flowing, carrying, turning, swirling, diverging, solving, easing] = passes;
	swirling.set({ strength: CURL_STRENGTH });

	/** Each field that is moved along and splatted, with the passes that do it. */
	const moved = { velocity: { field: velocity, splat: pushing, advect: flowing }, dye: { field: dye, splat: inking, advect: carrying } };
	/** The grid's width over its height, which keeps splats round. */
	let aspect = 1;
	/** The frame being recorded; null between frames. */
	/** @type {GPUCommandEncoder | null} */
	let encoder = null;
	/** Splats waiting for a frame to be laid in, in order. */
	/** @type {(() => void)[]} */
	const waiting = [];

	/**
	 * Runs one pass over a whole field, in the frame being recorded.
	 *
	 * @param {Pass} pass The pass.
	 * @param {GpuFeedback} into The field it draws: what it held stays readable until the pass is done.
	 * @param {Record<string, GpuFeedback>} from The fields it reads.
	 */
	const run = (pass, into, from) => {
		pass.bind(Object.fromEntries(Object.entries(from).map(([name, field]) => [name, field.view()])));
		into.draw(/** @type {GPUCommandEncoder} */ (encoder), 0, (render) => pass.draw(render));
	};

	const motion = inkMotion({
		build(width, height) {
			aspect = width / height;
			for (const field of [velocity, pressure, divergence, spin]) field.resize(width, height);
			dye.resize(width * DYE_SCALE, height * DYE_SCALE);
			waiting.length = 0;
		},
		advect(name, keep, dt) {
			const { field, advect } = moved[name];
			advect.set({ keep, dt });
			run(advect, field, { velocity, field });
		},
		vorticity(dt) {
			run(turning, spin, { velocity });
			swirling.set({ dt });
			run(swirling, velocity, { velocity, curl: spin });
		},
		project() {
			run(diverging, divergence, { velocity });
			// each solve starts from no pressure at all
			pressure.draw(/** @type {GPUCommandEncoder} */ (encoder), 0, () => {});
			for (let i = 0; i < PRESSURE_ITERATIONS; i++) run(solving, pressure, { pressure, divergence });
			run(easing, velocity, { pressure, velocity });
		},
		splat(name, { at, value, radius, angle }) {
			const { field, splat } = moved[name];
			const lay = () => {
				splat.set({ at, value, stripe: [angle, STRIPES], radius, aspect });
				run(splat, field, { field });
			};
			if (encoder) lay();
			else waiting.push(lay);
		},
	});

	/**
	 * Lays what is waiting and moves the sim on.
	 *
	 * @param {GPUCommandEncoder} into The frame's encoder.
	 * @param {number} dt The step, seconds.
	 */
	const step = (into, dt) => {
		encoder = into;
		for (const lay of waiting.splice(0)) lay();
		if (dt > 0) motion.step(dt);
		encoder = null;
	};

	return {
		resize: motion.resize,
		stir: motion.stir,
		drop: motion.drop,
		kick: motion.kick,
		step,
		warm(frames) {
			for (let i = 0; i < frames; i++) gpu.run((into) => step(into, 1 / 60));
		},
		dye: () => dye.view(),
		destroy() {
			for (const made of [...fields, ...passes]) made.destroy();
		},
	};
}
