/**
 * @module @arraypress/effects-astro/neon-swarm
 *
 * A logo or a word held by a swarm of glowing particles. Each has a home
 * on the shape and a spring to it, and drifts on a curl-noise flow, so the
 * mark shimmers and breathes; now and then two neighbours trade homes
 * and streak past each other. They leave short neon trails and glow where they crowd, in
 * bands of the palette across the mark. The pointer scatters them: they
 * flee it, swirling, and stream back behind it. On arrival they gather
 * from a loose cloud.
 *
 * The flock is stepped on the CPU (src/runtime/swarm.js) and drawn as
 * points into a fading feedback buffer (src/runtime/feedback.js), which
 * the final pass tone-maps over the ground with a little bloom.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { createFeedback } from './feedback.js';
import { createPoints } from './points.js';
import { canvasShape, samplePoints, edgePoints } from './shape.js';
import { WGSL_PALETTE, paletteList, paletteUniform } from './wgsl.js';
import { parseColor } from './color.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { createSwarm, disperse, setHomes, settle, stepSwarm } from './swarm.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} NeonSwarmConfig
 * @property {string} [text] A word to gather the swarm into.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to gather it into instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the shape sits, each 0–1 from the top left (default: the right half).
 * @property {string[]} [colors] The palette across the swarm, three colours (default neon cyan, lime, magenta).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#030406'] The ground.
 * @property {number} [count=6000] How many particles (half on phones).
 * @property {number} [size=2.4] A particle's glowing core, CSS px.
 * @property {number} [trail=0.82] How long the trails are, 0 (none) to 0.95.
 * @property {number} [flow=1] How far the swarm drifts and breathes round the shape; 0 holds it still.
 * @property {number} [scatter=1] How hard the pointer scatters them; 0 for not at all.
 */

/** The default colours: neon cyan, lime and magenta. */
const COLORS = ['#00e5ff', '#b4ff1f', '#ff2bd1'];
/** Where the shape sits by default: the right half, so copy can sit on the left. */
const AREA = { x: 0.46, y: 0.08, width: 0.5, height: 0.84 };
/** How many times each particle is drawn along its path a frame. */
const STAMPS = 3;
/** The share of particles homed on the edge rather than the fill: the outline reads bright and crisp. */
const EDGE = 0.3;

/**
 * The settings, filled with the defaults.
 *
 * @param {NeonSwarmConfig} config The settings given.
 * @returns {{ colors: string[], background: string, area: { x: number, y: number, width: number, height: number }, count: number, size: number, trail: number, flow: number, scatter: number }}
 *   All of them but the shape's own; `count` halved on phones.
 */
function swarmSettings(config) {
	return {
		colors: pickColors(config, COLORS),
		background: config.background ?? '#030406',
		area: config.area ?? AREA,
		count: Math.round((config.count ?? 6000) * (isMobileGpu() ? 0.5 : 1)),
		size: config.size ?? 2.4,
		trail: Math.min(0.95, Math.max(0, config.trail ?? 0.82)),
		flow: config.flow ?? 1,
		scatter: config.scatter ?? 1,
	};
}

/**
 * The shape the swarm gathers into.
 *
 * @param {NeonSwarmConfig} config The settings.
 * @returns {import('./shape.js').ShapeSource} What to draw.
 */
const swarmShape = (config) => ({ text: config.text, font: config.font, src: config.src, area: config.area ?? AREA, padding: 0.06 });

/**
 * The faint wash behind the shape.
 *
 * @param {{ x: number, y: number, width: number, height: number }} area Where the shape sits.
 * @param {number} aspect The canvas's width over its height.
 * @returns {[number, number, number]} Its middle (0–1, y up) and its reach, in heights.
 */
const swarmWash = (area, aspect) => [area.x + area.width / 2, 1 - area.y - area.height / 2, Math.min(area.width * aspect, area.height) * 0.6];

/**
 * @typedef {object} NeonFlock
 * @property {boolean} homed Whether it has a shape to hold yet.
 * @property {(mask: import('./shape.js').Mask, aspect: number, still: boolean) => void} gather Gives it a shape: settled on it at once for a still
 *   frame; otherwise it streams there, the first time from a loose cloud.
 * @property {(dt: number, aspect: number, p: { x: number, y: number, inside: boolean } | null) => void} step Moves it on by `dt` seconds, away
 *   from the pointer over the element (or null).
 * @property {(dt: number) => Float32Array} stamps What to draw: each particle `STAMPS` times along the way it came in the last `dt` seconds, so
 *   a fast one draws a line, not dots. Four numbers each: where it is (in heights, y up), a seed and its speed.
 */

/**
 * The flock: its particles, their homes on the shape, and where they are now.
 *
 * @param {ReturnType<typeof swarmSettings>} o The settings.
 * @returns {NeonFlock} It, with no shape yet.
 */
function neonFlock({ count, area, flow, scatter }) {
	const swarm = createSwarm(count);
	const data = new Float32Array(count * STAMPS * 4);
	for (let i = 0; i < count * STAMPS; i++) data[i * 4 + 2] = (Math.floor(i / STAMPS) * 0.618034) % 1;
	/** @type {NeonFlock} */
	const flock = {
		homed: false,
		gather(mask, aspect, still) {
			const edge = Math.round(count * EDGE);
			const homes = new Float32Array(count * 2);
			homes.set(samplePoints(mask, count - edge));
			homes.set(edgePoints(mask, edge), (count - edge) * 2);
			// In heights of the canvas, so the flow's swirls are round.
			for (let i = 0; i < count * 2; i += 2) homes[i] *= aspect;
			setHomes(swarm, homes);
			if (still) settle(swarm);
			else if (!flock.homed) disperse(swarm, (area.x + area.width / 2) * aspect, 1 - area.y - area.height / 2, 0.45);
			flock.homed = true;
		},
		step(dt, aspect, p) {
			stepSwarm(swarm, dt, {
				flow: 0.5 * flow,
				wander: 0.05 * Math.min(1, flow),
				pointer: p?.inside ? { x: p.x * aspect, y: p.y, radius: 0.15, force: 70 * scatter } : null,
			});
		},
		stamps(dt) {
			const step = dt / STAMPS;
			for (let i = 0; i < count; i++) {
				const vx = swarm.vel[i * 2];
				const vy = swarm.vel[i * 2 + 1];
				const speed = Math.hypot(vx, vy);
				for (let k = 0; k < STAMPS; k++) {
					const at = (i * STAMPS + k) * 4;
					data[at] = swarm.pos[i * 2] - vx * step * k;
					data[at + 1] = swarm.pos[i * 2 + 1] - vy * step * k;
					data[at + 3] = speed;
				}
			}
			return data;
		},
	};
	return flock;
}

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
 * @param {NeonSwarmConfig} config The settings.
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
	/** @type {import('./points.js').Points} */
	let points;
	/** What they leave behind them, made for each device. */
	/** @type {import('./feedback.js').Feedback} */
	let trails;
	/** Whether nothing has been drawn into the trails at this size. */
	let blank = true;

	const { stage, stop } = createStage(el, {
		shader: LIGHT,
		uniforms: { time: 'f32', ratio: 'f32', ground: 'vec3f', wash: 'vec3f', pal: 'array<vec3f, 3>' },
		textures: { trails: 'linear' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			trails = keep(await createFeedback(gpu));
			points = keep(
				await createPoints(gpu, {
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
