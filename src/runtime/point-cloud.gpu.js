/**
 * @module @arraypress/effects-astro/point-cloud.gpu
 *
 * A machine-vision scene (./point-cloud.js), drawn with WebGPU. The
 * settings, the points, how the scene turns and the tracker boxes are that
 * file's; here are the shaders and what feeds them.
 *
 * Positions are worked out on the GPU from each point's place on its sheet
 * and a seed; tens of thousands of points cost one draw.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU its canvas is removed and the element's background shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { createGpuPoints, WGSL_PROJECT } from './points.gpu.js';
import { cloudSettings, cloudColors, cloudShape, cloudSheets, cloudPoints, cloudTurn, wordTrackers, wordDotSize } from './point-cloud.js';
import { canvasShape, gridPoints } from './shape.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** The ground: near-black, a little lighter in the middle. */
const GROUND = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = vec2f(pos.x, u.res.y - pos.y) / u.res;
	let d = (uv - 0.5) * vec2f(u.res.x / u.res.y, 1.0);
	return vec4f(u.ground + u.glow * exp(-dot(d, d) * 3.0) * 0.08, 1.0);
}
`;

/** Each point: a dot of the word (`p.z` < 0), or a point on sheet `p.z`. */
const POINT = `
${WGSL_PROJECT}
fn hash1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn particle(p: vec4f) -> Particle {
	let aspect = u.res.x / u.res.y;
	var v: vec3f;
	var colour: vec3f;
	var alpha: f32;
	var size: f32;
	if (p.z < 0.0) {
		// A dot of the word, trembling very slightly.
		v = vec3f((p.x * 2.0 - 1.0) * aspect, p.y * 2.0 - 1.0, 0.0);
		v += vec3f(0.002 * vec2f(sin(u.time * 2.0 + p.w * 50.0), cos(u.time * 1.7 + p.w * 31.0)), 0.0);
		colour = u.word;
		alpha = 1.0;
		size = u.wordSize;
	} else {
		// A point on a sheet: the sheet's place, size and facing come from its index.
		let k = p.z + 1.0;
		var centre = vec3f((hash1(k * 1.3) - 0.5) * 2.2 * aspect, (hash1(k * 2.7) - 0.5) * 1.5, (hash1(k * 5.1) - 0.5) * 1.0);
		centre += vec3f(vec2f(sin(u.time * 0.05 + k), cos(u.time * 0.04 + k * 2.0)) * 0.12, 0.0);
		let wave = sin(p.x * 6.0 + u.time * 0.35 + k) * cos(p.y * 5.0 - u.time * 0.27 + k * 2.0) * 0.22
			+ sin((p.x + p.y) * 11.0 + k * 3.0 + u.time * 0.2) * 0.06;
		var local = vec3f((p.x - 0.5) * (1.4 + hash1(k * 7.7) * 1.4), (p.y - 0.5) * (0.6 + hash1(k * 9.1) * 0.8), wave);
		local = rotateX(local, hash1(k * 3.3) * 2.4 - 1.2);
		local = rotateY(local, hash1(k * 4.4) * 3.0 - 1.5);
		v = centre + local;
		colour = mix(u.low, u.high, clamp(wave * 2.2 + 0.5, 0.0, 1.0));
		// Thinning out towards the sheet's edges, so it has no hard border.
		alpha = 0.95 * smoothstep(0.0, 0.18, p.x) * (1.0 - smoothstep(0.82, 1.0, p.x)) * smoothstep(0.0, 0.25, p.y) * (1.0 - smoothstep(0.75, 1.0, p.y));
		size = u.pointSize * (0.75 + hash1(p.w * 91.0) * 0.5);
	}
	v = rotateY(v, u.turn.x);
	v = rotateX(v, u.turn.y);
	let pos = project(v, aspect);
	return Particle(pos, size * u.ratio / pos.w, colour, alpha * clamp(1.25 - pos.w * 0.35, 0.25, 1.0));
}
`;

/** What `POINT` reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ratio: 'f32',
	turn: 'vec2f',
	word: 'vec3f',
	low: 'vec3f',
	high: 'vec3f',
	wordSize: 'f32',
	pointSize: 'f32',
};

/**
 * Starts a point cloud on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./point-cloud.js').PointCloudConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function pointCloud(el, config) {
	const o = cloudSettings(config);
	let colors = cloudColors(o.colors);
	const start = frameNow();
	const turn = cloudTurn(o.tilt);
	const sheets = cloudSheets(o.sheets);
	const trackers = o.trackers ? wordTrackers(el, o.trackers) : null;
	/** What draws the points, made for each device. */
	/** @type {import('./points.gpu.js').GpuPoints} */
	let points;
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;

	const { stage, stop } = createGpuStage(el, {
		shader: GROUND,
		uniforms: { ground: 'vec3f', glow: 'vec3f' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			points = keep(await createGpuPoints(gpu, { code: POINT, uniforms: UNIFORMS }));
			points.set({ pointSize: o.pointSize });
			return () => void generation++;
		},
		resize({ canvas, ratio }) {
			points.set({ res: [canvas.width, canvas.height], ratio, wordSize: wordDotSize(o.dot, o.grid, canvas.width / ratio) });
			const mine = ++generation;
			canvasShape(cloudShape(config), canvas)
				.then((mask) => {
					if (mine !== generation) return;
					const dots = gridPoints(mask, Math.round(o.grid));
					points.upload(cloudPoints(sheets, dots));
					trackers?.watch(dots);
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		frame({ set }) {
			set({ glow: colors.high });
		},
		after({ canvas }, now, dt, render) {
			if (!points.count()) return;
			const time = (now - start) / 1000;
			if (dt > 0) turn.step(time, canHover() ? pointerIn(el) : null);
			points.set({ time, turn: [turn.y, turn.x], word: colors.word, low: colors.low, high: colors.high });
			points.draw(render);
			trackers?.place(time, turn, canvas.width / canvas.height);
		},
		giveUp: () => trackers?.destroy(),
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = cloudColors(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		trackers?.destroy();
	};
}
