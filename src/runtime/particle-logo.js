/**
 * @module @arraypress/effects-astro/particle-logo
 *
 * A logo or a word drawn in thousands of twinkling particles. They breathe
 * in place; near the pointer they scatter outward and swirl round it, then
 * drift home as it passes, and the whole mark tilts towards the pointer in
 * a gentle perspective. Each dot is drawn with its red and blue a little
 * apart, and two slow blooms of colour glow behind.
 *
 * The motion is worked out per particle on the GPU from where it lives and
 * a seed, so there is no simulation to step: 16,000 particles cost one
 * draw (three with the colour split).
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { createPoints, WGSL_PROJECT } from './points.js';
import { canvasShape, samplePoints } from './shape.js';
import { parseColor } from './color.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} ParticleLogoConfig
 * @property {string} [text] A word to draw in particles.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to draw in particles instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the shape sits, each 0–1 from the top left (default: the middle).
 * @property {string[]} [colors] The dots' two colours, then the two blooms' (default white and ice blue, deep teal and midnight blue).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`. White dots, then its three colours.
 * @property {string} [background='#030305'] The ground.
 * @property {number} [count=16000] How many particles (half on phones).
 * @property {number} [size=2.2] A particle's size, CSS px.
 * @property {number} [swarm=1] How strongly they scatter round the pointer; 0 for not at all.
 * @property {number} [tilt=1] How far the mark tilts towards the pointer.
 * @property {number} [aberration=1.5] How far red and blue part, CSS px; 0 for none.
 */

/** The defaults: white and ice-blue dots, a deep teal and a midnight-blue bloom. */
const COLORS = ['#ffffff', '#a5c8ff', '#0f4c5c', '#0b1f3a'];

/**
 * The settings, filled with the defaults.
 *
 * @param {ParticleLogoConfig} config The settings given.
 * @returns {{ colors: string[], background: string, count: number, size: number, swarm: number, tilt: number, aberration: number }}
 *   All of them but the shape's own, `count` halved on phones.
 */
function particleSettings(config) {
	return {
		colors: pickColors(config, COLORS, (p) => ['#ffffff', ...p.colors]),
		background: config.background ?? '#030305',
		count: Math.round((config.count ?? 16000) * (isMobileGpu() ? 0.5 : 1)),
		size: config.size ?? 2.2,
		swarm: config.swarm ?? 1,
		tilt: config.tilt ?? 1,
		aberration: config.aberration ?? 1.5,
	};
}

/**
 * The colours as the shaders take them, those not given filled in.
 *
 * @param {string[]} colors The dots' two, then the blooms' two.
 * @returns {{ dotA: import('./color.js').Rgb, dotB: import('./color.js').Rgb, bloomA: import('./color.js').Rgb, bloomB: import('./color.js').Rgb }} Their channels.
 */
function particleColors(colors) {
	return {
		dotA: parseColor(colors[0]),
		dotB: parseColor(colors[1] ?? colors[0]),
		bloomA: parseColor(colors[2] ?? COLORS[2]),
		bloomB: parseColor(colors[3] ?? colors[2] ?? COLORS[3]),
	};
}

/**
 * The shape the particles form.
 *
 * @param {ParticleLogoConfig} config The settings.
 * @returns {import('./shape.js').ShapeSource} What to draw.
 */
const particleShape = (config) => ({ text: config.text, font: config.font, src: config.src, area: config.area, padding: 0.12 });

/**
 * Scatters the particles over the shape: each one's home, and a seed of its own.
 *
 * @param {import('./shape.js').Mask} mask The shape, drawn.
 * @param {number} count How many.
 * @returns {Float32Array} Four numbers a particle: x and y (0–1, y up), the seed, and 0.
 */
function particleHomes(mask, count) {
	const homes = samplePoints(mask, count);
	const data = new Float32Array(count * 4);
	for (let i = 0; i < count; i++) data.set([homes[i * 2], homes[i * 2 + 1], Math.random(), 0], i * 4);
	return data;
}

/**
 * How the pointer moves the mark: where the swarm follows it, and how far the mark leans, each easing towards it frame by frame.
 *
 * @param {number} amount How far it leans: 1 as designed, 0 not at all.
 * @returns {{ ptr: [number, number], active: number, tilt: [number, number], step: (t: number, p: { x: number, y: number, inside: boolean } | null) => void }}
 *   Where the swarm is (0–1, y up), how strong it is (0–1), the lean, and `step`, which moves them on a frame: `t` seconds in, with the pointer over the element (or null).
 */
function particleMotion(amount) {
	/** @type {ReturnType<typeof particleMotion>} */
	const motion = {
		ptr: [0.5, 0.5],
		active: 0,
		tilt: [0, 0],
		step(t, p) {
			const { ptr, tilt } = motion;
			if (p?.inside) {
				ptr[0] += (p.x - ptr[0]) * 0.12;
				ptr[1] += (p.y - ptr[1]) * 0.12;
			}
			motion.active += ((p?.inside ? 1 : 0) - motion.active) * 0.06;
			// Towards the pointer, or a slow sway without one.
			const lean = p?.inside ? [(p.x - 0.5) * 2, (p.y - 0.5) * 2] : [Math.sin(t * 0.3) * 0.3, Math.sin(t * 0.23) * 0.2];
			tilt[0] += (lean[0] * amount - tilt[0]) * 0.05;
			tilt[1] += (lean[1] * amount - tilt[1]) * 0.05;
		},
	};
	return motion;
}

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
 * @param {ParticleLogoConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function particleLogo(el, config) {
	const o = particleSettings(config);
	let colors = particleColors(o.colors);
	const start = frameNow();
	const motion = particleMotion(o.tilt);
	/** What draws the particles, made for each device. */
	/** @type {import('./points.js').Points} */
	let points;
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;

	const { stage, stop } = createStage(el, {
		shader: GROUND,
		uniforms: { time: 'f32', ground: 'vec3f', bloomA: 'vec3f', bloomB: 'vec3f' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			points = keep(
				await createPoints(gpu, {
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
