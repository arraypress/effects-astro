/**
 * @module @arraypress/effects-astro/particle-logo.gpu
 *
 * A logo or a word in thousands of twinkling particles (./particle-logo.js),
 * drawn with WebGPU. The settings, the particles' homes and how the pointer
 * moves them are that file's; here are the shaders and what feeds them.
 *
 * The motion is worked out per particle on the GPU from where it lives and
 * a seed, so there is no simulation to step: 16,000 particles cost one
 * draw (three with the colour split).
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU its canvas is removed and the element's background shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { createGpuPoints, WGSL_PROJECT } from './points.gpu.js';
import { particleSettings, particleColors, particleShape, particleHomes, particleMotion } from './particle-logo.js';
import { canvasShape } from './shape.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** The ground and its two blooms. */
const GROUND = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = vec2f(pos.x, u.res.y - pos.y) / u.res;
	let aspect = vec2f(u.res.x / u.res.y, 1.0);
	let a = (uv - vec2f(0.08 + 0.04 * sin(u.time * 0.11), 0.7)) * aspect;
	let b = (uv - vec2f(0.92, 0.25 + 0.05 * cos(u.time * 0.09))) * aspect;
	let col = u.ground + u.bloomA * exp(-dot(a, a) * 2.2) * 0.6 + u.bloomB * exp(-dot(b, b) * 2.0) * 0.55;
	return vec4f(col, 1.0);
}
`;

/** Each particle: home (x, y), seed; breathing, the swarm, the tilt. */
const PARTICLE = `
${WGSL_PROJECT}
fn particle(p: vec4f) -> Particle {
	let aspect = u.res.x / u.res.y;
	let s = p.z;
	var v = vec3f((p.x * 2.0 - 1.0) * aspect, p.y * 2.0 - 1.0, (fract(s * 17.3) - 0.5) * 0.12);
	// Breathing in place.
	v += vec3f(0.006 * vec2f(sin(u.time * (0.6 + s) + s * 40.0), cos(u.time * (0.5 + s * 0.7) + s * 17.0)), 0.0);
	// Round the pointer: out, and swirling, half one way and half the other.
	let ptr = vec2f((u.ptr.x * 2.0 - 1.0) * aspect, u.ptr.y * 2.0 - 1.0);
	let d = v.xy - ptr;
	let dist = length(d) + 1e-3;
	let f = exp(-dist * dist / 0.07) * u.near * u.swarm;
	let out = d / dist;
	v += vec3f(out * f * 0.22 + vec2f(-out.y, out.x) * f * 0.2 * select(-1.0, 1.0, s > 0.5), f * (s - 0.3) * 0.8);
	// Towards the pointer, in perspective.
	v = rotateY(v, u.tilt.x * 0.35);
	v = rotateX(v, -u.tilt.y * 0.25);
	let pos = project(v, aspect);
	let twinkle = 0.55 + 0.45 * sin(u.time * (1.5 + s * 3.0) + s * 60.0);
	let size = u.size * u.ratio * (0.6 + 0.9 * fract(s * 7.13)) * (0.8 + 0.4 * twinkle) / pos.w;
	return Particle(pos, size, mix(u.dotA, u.dotB, fract(s * 3.7)), twinkle * 0.9);
}
`;

/**
 * Starts a particle logo on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./particle-logo.js').ParticleLogoConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function particleLogo(el, config) {
	const o = particleSettings(config);
	let colors = particleColors(o.colors);
	const start = frameNow();
	const motion = particleMotion(o.tilt);
	/** What draws the particles, made for each device. */
	/** @type {import('./points.gpu.js').GpuPoints} */
	let points;
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;

	const { stage, stop } = createGpuStage(el, {
		shader: GROUND,
		uniforms: { time: 'f32', ground: 'vec3f', bloomA: 'vec3f', bloomB: 'vec3f' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			points = keep(
				await createGpuPoints(gpu, {
					code: PARTICLE,
					uniforms: { time: 'f32', ratio: 'f32', ptr: 'vec2f', tilt: 'vec2f', near: 'f32', size: 'f32', swarm: 'f32', dotA: 'vec3f', dotB: 'vec3f' },
				}),
			);
			points.set({ size: o.size, swarm: o.swarm });
			return () => void generation++;
		},
		resize({ canvas, ratio }) {
			points.set({ res: [canvas.width, canvas.height], ratio });
			const mine = ++generation;
			canvasShape(particleShape(config), canvas)
				.then((mask) => {
					if (mine !== generation) return;
					points.upload(particleHomes(mask, o.count));
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		frame({ set }, now) {
			set({ time: (now - start) / 1000, bloomA: colors.bloomA, bloomB: colors.bloomB });
		},
		after({ ratio }, now, dt, render) {
			const time = (now - start) / 1000;
			if (dt > 0 && points.count()) motion.step(time, canHover() ? pointerIn(el) : null);
			points.set({ time, ptr: motion.ptr, near: motion.active, tilt: motion.tilt, dotA: colors.dotA, dotB: colors.dotB });
			points.draw(render, o.aberration * ratio);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = particleColors(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
