/**
 * @module @arraypress/effects-astro/image-ripple
 *
 * A photo under a skin of water. The pointer drags a wake through it and a
 * click drops a ring; the waves bend the photo as they pass, part its
 * colours a little at their fronts, and catch the light on their crests.
 * Then they die away, and the photo is left exactly as it was: still and
 * sharp.
 *
 * - The water is a height field on the GPU (height-field.js): a damped
 *   wave equation over a grid of square cells, soaked up at the edges.
 * - The photo is drawn through it (image.js), fitted like `object-fit`:
 *   each colour bent by the water's slope by its own amount, with a glint
 *   where a slope faces the light.
 *
 * Nothing runs while the water is calm: the photo is drawn once, and the
 * page's loop is joined only from the first stir to the moment the last
 * ripple has faded. With prefers-reduced-motion, without `interactive`,
 * without WebGPU or float render targets, or when the photo cannot be read,
 * it removes its canvas and the plain photo under it shows.
 */

import { createStage } from './stage.js';
import { gpuImage } from './texture.js';
import { animate, frameNow } from './loop.js';
import { prefersReducedMotion, isMobileGpu } from './device.js';
import { pointerIn, pressAt, trail } from './pointer.js';
import { loadImage, coverScale } from './image.js';
import { WGSL_COVER } from './wgsl.js';
import { createHeightField, WGSL_HEIGHT_FIELD, stepClock, MAX_PUSHES } from './height-field.js';
import { WGSL_FINE } from './fine.js';

/**
 * @typedef {object} ImageRippleConfig
 * @property {string} src The photo's URL (same origin, or served with CORS).
 * @property {number} [strength=1] How far the ripples bend the photo, 0–3.
 * @property {number} [size=1] How wide the ripples the pointer makes are, 0.3–3.
 * @property {number} [viscosity=1] How thick the water is: more settles sooner, with smaller ripples, 0.25–4.
 * @property {number} [fringe=1] How far the colours part at the wave fronts, 0–3; 0 for none.
 * @property {boolean} [interactive=true] Whether the pointer ripples it; false leaves the plain photo.
 * @property {'cover' | 'contain'} [fit='cover'] How the photo fills the element, as CSS `object-fit`.
 */

/** Simulation cells along the longer side (fewer on phones). */
const CELLS = 256;
const CELLS_MOBILE = 160;
/** How far apart the points of a stroke are, element heights. */
const SPACING = 0.006;
/** Simulation steps a second, and the most in one frame. */
const RATE = 150;
const MAX_STEPS = 4;
/** The pointer's reach, element heights. */
const REACH = 0.022;
/** A stroke's push, per element height travelled. */
const STROKE = 30;
/** A dropped ring: how hard it pushes (a second), how fast it bobs and dies (s), and how long it lasts (s). */
const DROP = 36;
const DROP_PERIOD = 0.1;
const DROP_DECAY = 0.07;
const DROP_TIME = 0.32;
/** The most rings dropping at once. */
const MAX_DROPS = 6;
/** How far the slope bends the photo, element heights per unit of slope. */
const BEND = 0.0013;

/**
 * The texture-coordinate scale that fits a picture to a box the way CSS
 * `object-fit` does, for `coverUv`: `cover` crops it to fill the box,
 * `contain` shows all of it, with room to spare.
 *
 * @param {'cover' | 'contain' | string | undefined} fit How it fits; anything else is `cover`.
 * @param {number} imageAspect The picture's width over its height.
 * @param {number} boxAspect The box's width over its height.
 * @returns {[number, number]} The scale for x and y.
 */
export function fitScale(fit, imageAspect, boxAspect) {
	if (fit !== 'contain') return coverScale(imageAspect, boxAspect);
	return boxAspect > imageAspect ? [boxAspect / imageAspect, 1] : [1, imageAspect / boxAspect];
}

/**
 * How hard a dropped ring pushes the water at an age: the surface bobs
 * down and up a few times, each smaller than the last, so the drop sends
 * out a train of rings rather than one swell.
 *
 * @param {number} age Seconds since the drop.
 * @returns {number} The push, a second (negative lifts); 0 once it is spent.
 */
export function dropForce(age) {
	if (age < 0 || age >= DROP_TIME) return 0;
	return DROP * Math.sin((2 * Math.PI * age) / DROP_PERIOD) * Math.exp(-age / DROP_DECAY);
}

/**
 * How the water moves for a viscosity, and how long its waves take to fade
 * from a strong ring to far below a pixel's worth of bend.
 *
 * @param {number} viscosity How thick the water is (1 is the default).
 * @returns {{ motion: import('./height-field.js').WaveMotion, settle: number }} The motion per step, and the time to settle, ms.
 */
export function waterMotion(viscosity) {
	const thick = Math.max(0.1, viscosity);
	const keep = 1 - 0.006 * thick;
	return {
		motion: { speed: 0.3, spring: 0, keep, viscosity: Math.min(0.1, 0.02 * thick) },
		settle: Math.min(9000, (Math.log(0.002) / (RATE * Math.log(keep))) * 1000),
	};
}

/**
 * How fine the water is simulated here.
 *
 * @returns {number} Cells along the longer side: fewer on phones.
 */
const waterCells = () => (isMobileGpu() ? CELLS_MOBILE : CELLS);

/**
 * What one frame does to the water.
 *
 * @typedef {object} WaterFrame
 * @property {number} steps How many steps it takes.
 * @property {number} count How many pushes its first step takes, from the start of `pushes`.
 * @property {boolean} calm Whether the last ripple has faded: flatten the water, and let it sleep.
 */

/**
 * What the pointer does to the water: a stroke's wake, the rings presses
 * drop, how many steps each frame is due, and when it is calm again.
 *
 * @param {HTMLElement} el The element the photo fills.
 * @param {ImageRippleConfig} config The settings.
 * @returns {{ motion: import('./height-field.js').WaveMotion, pushes: Float32Array, stir: () => void, start: () => void, drop: (x: number, y: number) => void, frame: (now: number, dt: number, aspect: number) => WaterFrame }}
 *   How the water moves and the pushes a step takes; `stir` puts its sleep off, `start` begins again from calm, `drop`
 *   drops a ring at a point (0–1 across and up), and `frame` moves it all on by `dt` seconds.
 */
function rippleSource(el, config) {
	const { motion, settle } = waterMotion(config.viscosity ?? 1);
	const reach = REACH * Math.max(0.2, config.size ?? 1);
	const path = trail(el, { step: SPACING });
	const pushes = new Float32Array(MAX_PUSHES * 4);
	let count = 0;
	/** Rings dropping: where (0–1, y up) and how long since. */
	let drops = /** @type {{ x: number, y: number, age: number }[]} */ ([]);
	/** When the water was last pushed, ms. */
	let lastStir = 0;
	const clock = stepClock(RATE, MAX_STEPS);

	/**
	 * Queues a push for the next step.
	 *
	 * @param {number} x Across, element heights.
	 * @param {number} y Up, element heights.
	 * @param {number} force How hard.
	 */
	const push = (x, y, force) => {
		if (count >= MAX_PUSHES) return;
		pushes.set([x, y, reach, force], count * 4);
		count++;
	};

	return {
		motion,
		pushes,
		stir() {
			lastStir = frameNow();
		},
		start() {
			clock.reset();
			path.reset();
		},
		drop(x, y) {
			if (drops.length < MAX_DROPS) drops.push({ x, y, age: 0 });
		},
		frame(now, dt, aspect) {
			const time = dt || 1 / 60;
			const points = path.read(time);
			for (const p of points) {
				if (p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1) continue;
				const speed = Math.hypot(p.dx * aspect, p.dy);
				push(p.x * aspect, p.y, (STROKE * Math.min(speed, 3) * time) / points.length);
			}
			drops = drops.filter((d) => (d.age += time) < DROP_TIME);
			for (const d of drops) push(d.x * aspect, d.y, dropForce(d.age) * time);
			if (count) lastStir = now;
			const steps = clock.due(time);
			const due = { steps, count, calm: now - lastStir > settle };
			if (steps) count = 0;
			return due;
		},
	};
}

/**
 * The step: the wave equation, pushes, and a band round the edge that soaks
 * the waves up, so they run on as if the water went past the frame.
 */
const STEP = `
${WGSL_HEIGHT_FIELD}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / vec2f(textureDimensions(state));
	let s = waveState(vec2i(pos.xy));
	var v = s.y + waveForce(s) - wavePushes(uv);
	let edge = min(min(uv.x, 1.0 - uv.x) * u.aspect, min(uv.y, 1.0 - uv.y));
	v *= mix(0.86, u.motion.z, smoothstep(0.0, 0.06, edge));
	return wavePack(s.x + v, v);
}
`;

/**
 * The render: the photo, through the water while there are waves. Red,
 * green and blue are bent by the slope by slightly different amounts, so
 * the colours part only where the water tilts (the wave fronts), and a soft
 * glint and a little shade follow the slopes that face towards and away
 * from a light at the top left. Flat water draws the photo untouched.
 */
const RENDER = `
${WGSL_COVER}
${WGSL_FINE}

// The photo at a point of the element (y up): transparent outside it, for 'contain'.
fn photoAt(uv: vec2f) -> vec4f {
	var t = coverUv(uv, u.scale);
	t.y = 1.0 - t.y;
	let inside = step(vec2f(0.0), t) * step(t, vec2f(1.0));
	return textureSample(photo, photoSampler, t) * inside.x * inside.y;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// y up, as the water has it
	let uv = vec2f(pos.x, u.res.y - pos.y) / u.res;
	if (u.waves < 0.5) { return photoAt(uv); }
	let s = 1.0 / vec2f(textureDimensions(state));
	let box = vec2f(u.res.x / u.res.y, 1.0);
	// The slope, per element height.
	let g = vec2f(
		fineAt(state, uv + vec2f(s.x, 0.0)).x - fineAt(state, uv - vec2f(s.x, 0.0)).x,
		fineAt(state, uv + vec2f(0.0, s.y)).x - fineAt(state, uv - vec2f(0.0, s.y)).x
	) / (2.0 * s * box);
	let d = g * u.bend / box;
	let f = 0.12 * u.fringe;
	let r = photoAt(uv - d * (1.0 - f));
	let c = photoAt(uv - d);
	let b = photoAt(uv - d * (1.0 + f));
	var col = vec3f(r.r, c.g, b.b);
	// Light from the top left: slopes facing it brighten, those turned away
	// darken a touch, and the steepest catch a glint. Flat water adds nothing.
	let light = normalize(vec2f(-0.6, 0.8));
	let facing = dot(g, light) * u.bend * 60.0;
	let glint = pow(clamp(facing, 0.0, 1.0), 3.0);
	col *= 1.0 + clamp(facing, -0.5, 0.5) * 0.25;
	col += vec3f(1.0, 0.98, 0.94) * glint * 0.22 * c.a;
	return vec4f(min(col, vec3f(1.0)), c.a);
}
`;

/**
 * Starts the ripples on an element: its first canvas is drawn into, over
 * the photo the component puts under it.
 *
 * @param {HTMLElement} el The element.
 * @param {ImageRippleConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function imageRipple(el, config) {
	if (!config.src || config.interactive === false || prefersReducedMotion()) {
		el.querySelector('canvas')?.remove();
		return () => {};
	}
	const source = rippleSource(el, config);
	/** Loaded once, whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let photo = null;
	/** The photo's width over its height, and the canvas's. */
	let imageAspect = 1;
	let aspect = 1;
	/** @type {import('./height-field.js').HeightField} */
	let water;
	/** What the next frame does to the water; null for one only drawn again. */
	/** @type {WaterFrame | null} */
	let due = null;
	/** Unregisters the frame callback; set while the water moves. */
	let stopLoop = /** @type {(() => void) | null} */ (null);

	/** Leaves the page's loop. */
	const sleep = () => {
		stopLoop?.();
		stopLoop = null;
	};

	/**
	 * One frame while the water moves: the pointer's wake and the steps due,
	 * a draw, and sleep once the last ripple has faded.
	 *
	 * @param {number} now The time, ms.
	 * @param {number} dt Seconds since the last frame.
	 */
	const frame = (now, dt) => {
		due = source.frame(now, dt, aspect);
		if (due.calm) sleep();
		stage?.redraw();
	};

	/** Joins the page's loop, if the water was asleep. */
	const wake = () => {
		source.stir();
		if (stopLoop) return;
		source.start();
		stopLoop = animate(el, frame);
	};

	/** A move over the photo wakes the water; the frames then follow the stroke. */
	const move = () => {
		if (!stopLoop && pointerIn(el).inside) wake();
	};

	/**
	 * A press drops a ring where it lands.
	 *
	 * @param {PointerEvent} e The press.
	 */
	const down = (e) => {
		const at = pressAt(el, e);
		if (!at) return;
		source.drop(at.x, at.y);
		wake();
	};

	const { stage, stop } = createStage(el, {
		shader: RENDER,
		uniforms: { scale: 'vec2f', waves: 'f32', bend: 'f32', fringe: 'f32' },
		textures: { photo: 'linear', state: 'linear' },
		alpha: true,
		// Drawn on demand: once at rest, and every frame only while the water moves.
		still: true,
		async setup({ gpu, set, bind, keep }) {
			set({ bend: BEND * (config.strength ?? 1), fringe: config.fringe ?? 1 });
			const [image, field] = await Promise.all([(photo ??= loadImage(config.src)), createHeightField(gpu, { code: STEP }).then(keep)]);
			water = field;
			imageAspect = image.naturalWidth / image.naturalHeight;
			bind({ photo: keep(await gpuImage(gpu, image, { mipmap: true })).view });
			document.addEventListener('pointermove', move, { passive: true });
			document.addEventListener('pointerdown', down, { passive: true });
			return () => {
				document.removeEventListener('pointermove', move);
				document.removeEventListener('pointerdown', down);
				sleep();
				due = null;
			};
		},
		resize({ set, canvas }) {
			aspect = canvas.width / canvas.height;
			set({ scale: fitScale(config.fit, imageAspect, aspect) });
			water.resize(waterCells(), aspect);
		},
		update({ encoder }) {
			if (!due) return;
			for (let i = 0; i < due.steps; i++) water.step(encoder, source.motion, source.pushes, i === 0 ? due.count : 0);
			// What is left is far below a pixel: flatten it.
			if (due.calm) water.clear(encoder);
			due = null;
		},
		frame({ set, bind }) {
			set({ waves: stopLoop !== null });
			bind({ state: water.view() });
		},
	});
	return stop;
}
