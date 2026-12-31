/**
 * @module @arraypress/effects-astro/image-ripple.gpu
 *
 * A photo under a skin of water. The pointer drags a wake through it and a
 * click drops a ring; the waves bend the photo as they pass, part its
 * colours a little at their fronts, and catch the light on their crests.
 * Then they die away, and the photo is left exactly as it was: still and
 * sharp.
 *
 * - The water is a height field on the GPU (./height-field.gpu.js): a damped
 *   wave equation over a grid of square cells, soaked up at the edges.
 * - The photo is drawn through it, fitted like `object-fit`: each colour bent
 *   by the water's slope by its own amount, with a glint where a slope faces
 *   the light.
 *
 * Nothing runs while the water is calm: the photo is drawn once, and the
 * page's loop is joined only from the first stir to the moment the last
 * ripple has faded. With prefers-reduced-motion, without `interactive`,
 * without WebGPU, or when the photo cannot be read, it removes its canvas
 * and the plain photo under it shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuImage } from './gpu-texture.js';
import { animate } from './loop.js';
import { prefersReducedMotion } from './device.js';
import { pointerIn, pressAt } from './pointer.js';
import { loadImage } from './image.js';
import { WGSL_COVER } from './wgsl.js';
import { createHeightField, WGSL_HEIGHT_FIELD } from './height-field.gpu.js';
import { WGSL_FINE } from './fine.gpu.js';
import { rippleSource, fitScale, waterCells, BEND } from './image-ripple.js';

export { fitScale, waterMotion } from './image-ripple.js';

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
 * @param {import('./image-ripple.js').ImageRippleConfig} config The settings.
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
	/** @type {import('./height-field.gpu.js').HeightField} */
	let water;
	/** What the next frame does to the water; null for one only drawn again. */
	/** @type {import('./image-ripple.js').WaterFrame | null} */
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

	const { stage, stop } = createGpuStage(el, {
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
