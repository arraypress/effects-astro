/**
 * @module @arraypress/effects-astro/neon-swarm.gpu
 *
 * A logo or a word held by a swarm of glowing particles (./neon-swarm.js),
 * drawn with WebGPU. The settings and the flock are that file's; here are
 * the shaders and what feeds them.
 *
 * The flock is stepped on the CPU (./swarm.js) and drawn as points into a
 * picture that fades (./gpu-feedback.js), which the effect's shader
 * tone-maps over the ground with a little bloom.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU its canvas is removed and the element's background shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { createGpuFeedback } from './gpu-feedback.js';
import { createGpuPoints } from './points.gpu.js';
import { STAMPS, swarmSettings, swarmShape, swarmWash, neonFlock } from './neon-swarm.js';
import { canvasShape } from './shape.js';
import { WGSL_PALETTE, paletteList } from './wgsl.js';
import { paletteUniform } from './glsl.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** The final pass: the trails, tone-mapped with a soft bloom, over the ground. */
const LIGHT = `
${WGSL_PALETTE}
// The trails' light at a place, y up.
fn trail(uv: vec2f) -> vec3f { return textureSampleLevel(trails, trailsSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).rgb; }
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let at = vec2f(pos.x, u.res.y - pos.y);
	let uv = at / u.res;
	let aspect = u.res.x / u.res.y;
	let light = trail(uv);
	// Bloom: two rings of taps round the pixel, so the swarm glows into the dark,
	// turned a different way at every pixel so the taps leave grain, not ghosts.
	let px = u.ratio / u.res;
	var bloom = vec3f(0.0);
	let spin = fract(sin(dot(at, vec2f(12.9898, 78.233))) * 43758.5453) * 6.2832;
	for (var i = 0; i < 6; i++) {
		let a = f32(i) * 1.0472 + spin;
		let o = vec2f(cos(a), sin(a)) * px;
		bloom += trail(uv + o * 7.0) + trail(uv - o.yx * 18.0) * 0.7;
	}
	bloom /= 6.0;
	// A faint wash of the palette behind the shape.
	let d = (uv - u.wash.xy) * vec2f(aspect, 1.0);
	var col = u.ground + pal(u.time * 0.02 + 0.3, u.pal) * exp(-dot(d, d) / (u.wash.z * u.wash.z)) * 0.045;
	col += 1.0 - exp(-(light * 1.5 + bloom * 0.7));
	return vec4f(col, 1.0);
}
`;

/** Each particle: where it is (in heights, y up), a seed, its speed. */
const PARTICLE = `
${WGSL_PALETTE}
fn particle(p: vec4f) -> Particle {
	let aspect = u.res.x / u.res.y;
	let pos = vec4f(p.x / aspect * 2.0 - 1.0, p.y * 2.0 - 1.0, 0.0, 1.0);
	let s = p.z;
	// Fast particles run hot: brighter, and whiter.
	let hot = clamp(p.w * 1.6, 0.0, 1.0);
	// Each particle is one of the palette's colours, never a blend (neon does not
	// come in muddy in-betweens): which one runs in bands across the mark, drifting
	// slowly, with the seed dithering the borders between them.
	let band = (p.x * 0.5 + p.y * 0.36) * 1.6 + u.time * 0.02;
	let c = pal(floor(band * 3.0 + fract(s * 5.31) * 0.9) / 3.0, u.pal);
	let twinkle = 0.65 + 0.35 * sin(u.time * (1.5 + s * 3.0) + s * 50.0);
	// The sprite is three times the core, for its halo.
	let size = u.size * u.ratio * 3.0 * (0.7 + 0.6 * fract(s * 7.13));
	return Particle(pos, size, mix(c, vec3f(1.0), hot * 0.5), u.gain * twinkle * (1.2 + hot * 1.8));
}
`;

/** A neon sprite: a hot core and a faint halo round it. */
const SPRITE = `
@fragment fn fs(sprite: Sprite) -> @location(0) vec4f {
	let d = sprite.at - 0.5;
	let r = dot(d, d) * 4.0;
	let a = (exp(-r * 16.0) + 0.16 * exp(-r * 4.0)) * (1.0 - r);
	return vec4f(sprite.colour * max(a, 0.0) * sprite.alpha, 0.0);
}
`;

/** The length taken for a frame no time has passed in (the first, and a still one), seconds. */
const FRAME = 1 / 60;

/**
 * Starts a neon swarm on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./neon-swarm.js').NeonSwarmConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function neonSwarm(el, config) {
	const o = swarmSettings(config);
	let palette = paletteList(paletteUniform(o.colors));
	const start = frameNow();
	const flock = neonFlock(o);
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;
	/** What draws the particles, made for each device. */
	/** @type {import('./points.gpu.js').GpuPoints} */
	let points;
	/** What they leave behind them, made for each device. */
	/** @type {import('./gpu-feedback.js').GpuFeedback} */
	let trails;
	/** Whether nothing has been drawn into the trails at this size. */
	let blank = true;

	const { stage, stop } = createGpuStage(el, {
		shader: LIGHT,
		uniforms: { time: 'f32', ratio: 'f32', ground: 'vec3f', wash: 'vec3f', pal: 'array<vec3f, 3>' },
		textures: { trails: 'linear' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			trails = keep(await createGpuFeedback(gpu));
			points = keep(
				await createGpuPoints(gpu, {
					code: PARTICLE,
					uniforms: { time: 'f32', ratio: 'f32', size: 'f32', gain: 'f32', pal: 'array<vec3f, 3>' },
					sprite: SPRITE,
					format: 'rgba16float',
				}),
			);
			points.set({ size: o.size });
			return () => void generation++;
		},
		resize({ canvas, ratio, still, set }) {
			const aspect = canvas.width / canvas.height;
			trails.resize(canvas.width, canvas.height);
			blank = true;
			points.set({ res: [canvas.width, canvas.height], ratio });
			set({ ratio, wash: swarmWash(o.area, aspect) });
			const mine = ++generation;
			canvasShape(swarmShape(config), canvas)
				.then((mask) => {
					if (mine !== generation) return;
					flock.gather(mask, aspect, still);
					if (still) stage?.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		update({ canvas, encoder, still }, now, dt) {
			// drawn again with no time passed, the trails are left as they are
			if (!flock.homed || !(dt > 0 || still || blank)) return;
			if (dt > 0) flock.step(dt, canvas.width / canvas.height, o.scatter > 0 && canHover() ? pointerIn(el) : null);
			points.upload(flock.stamps(dt || FRAME));
			// the fade a frame, kept the same whatever the frame rate; a still frame has no trail
			const fade = still ? 0 : o.trail ** ((dt || FRAME) * 60);
			points.set({ time: (now - start) / 1000, pal: palette, gain: (1 - fade) / STAMPS });
			trails.draw(encoder, fade, (render) => points.draw(render));
			blank = false;
		},
		frame({ set, bind }, now) {
			set({ time: (now - start) / 1000, pal: palette });
			bind({ trails: trails.view() });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		palette = paletteList(paletteUniform(next.colors));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
