/**
 * @module @arraypress/effects-astro/ink-field.gpu
 *
 * Ink in water, lit by a lamp: a small fluid sim (./ink-field/sim.gpu.js)
 * that six slow emitters keep moving across the whole field, drawn as ink
 * (./ink-field/shaders.gpu.js) whose thickness stands as a surface the lamp
 * lights. The lamp follows the pointer and rests at the upper left; moving
 * the pointer pushes the ink aside and leaves a small, faint trail of its
 * own, and a still pointer does nothing. The field dims itself in the
 * middle, behind the copy. Following sound (`audio`, ./audio.js), each
 * kick in its low end stirs the whole field and the ink brightens with it.
 *
 * Adapted from Trirat's ink shader for LumiThemes (smoke-sim.ts and its
 * LumiField driver), with his twelve palettes. The sim, the display and
 * the driver's easing are his, unchanged.
 *
 * The colours change by setting the element's `data-colors` attribute to
 * JSON `{ "colors": [three hex], "glint": "hex" }` (see `setColors` in the
 * package index); the ink, already on screen, eases to them in about a
 * second, as the palette is applied when it is drawn.
 *
 * Drawn at half the pixel ratio by default and scaled up: the field is
 * soft. With prefers-reduced-motion (or `still`), the sim is run 240 steps
 * ahead and one frame held. Without WebGPU the canvas is removed and the
 * palette's colours stand in, as still pools of light.
 */

import { createGpuStage } from './gpu-stage.js';
import { paletteList } from './wgsl.js';
import { watchColors } from './mount.js';
import { pressAt } from './pointer.js';
import { checkedSettings, inkFallback, inkFieldMotion, three, STILL_FRAMES, STILL_TIME, RESIZE_WAIT } from './ink-field.js';
import { createInkSim } from './ink-field/sim.gpu.js';
import { DISPLAY } from './ink-field/shaders.gpu.js';

export { inkFieldSettings, inkFallback } from './ink-field.js';

/**
 * Starts an ink field on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./ink-field.js').InkFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function inkField(el, config) {
	const settings = checkedSettings(config);
	const motion = inkFieldMotion(el, config, settings);
	/** The last three colours asked for, as hex, for the stand-in. */
	let colors = settings.colors;
	/** Whether the colours stand in, still, for a field that cannot run here. */
	let standing = false;
	let timer = 0;
	/** The canvas size the sim was last fitted to (0 before the first fit). */
	let fitted = { width: 0, height: 0 };
	/** The sim on the device there is now. */
	/** @type {import('./ink-field/sim.gpu.js').InkSim | null} */
	let sim = null;

	/** Shows the colours as still pools of light, in place of the field. */
	const standIn = () => {
		standing = true;
		el.style.background = inkFallback(colors);
	};

	const { stage, stop } = createGpuStage(el, {
		shader: DISPLAY,
		uniforms: { time: 'f32', pal: 'array<vec3f, 3>', light: 'vec2f', gain: 'f32' },
		textures: { dye: 'linear' },
		alpha: false,
		scale: settings.scale,
		still: settings.still,
		async setup({ gpu, keep, still }) {
			sim = keep(await createInkSim(gpu));
			fitted = { width: 0, height: 0 };
			const deafen = still ? null : motion.listen();
			return () => {
				clearTimeout(timer);
				deafen?.();
				sim = null;
			};
		},
		resize({ canvas, still }) {
			const { width, height } = canvas;
			// The observer's first report repeats the size the stage started at.
			if (width === fitted.width && height === fitted.height) return;
			/** Fits the sim to the canvas's shape; a still field settles again. */
			const fit = () => {
				sim?.resize(width, height);
				if (still) sim?.warm(STILL_FRAMES);
			};
			// The first fit is now, before the first frame; later ones wait for the resizing to stop.
			const first = !fitted.width;
			fitted = { width, height };
			if (first) return fit();
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				fit();
				if (still) stage?.redraw();
			}, RESIZE_WAIT);
		},
		update({ encoder, bind, still }, now, frameDt) {
			if (!sim) return;
			sim.step(encoder, still || !frameDt ? 0 : motion.frame(sim, now, frameDt));
			bind({ dye: sim.dye() });
		},
		frame({ set, still }) {
			const { colours, lamp, clock, gain } = motion.state;
			set({ time: still ? STILL_TIME : clock, pal: paletteList(colours), light: [lamp.x, lamp.y], gain });
		},
		giveUp: standIn,
	});

	// New colours: the ink heads for them. Those set before it started are
	// its colours from the first frame; a still field takes them at once.
	let started = false;
	const unwatch = watchColors(el, (next) => {
		colors = three(next.colors);
		if (standing) return standIn();
		motion.recolour(colors, !started || stage?.still === true);
		if (stage?.still && started) stage.redraw();
	});
	started = true;

	/**
	 * Drops ink where the element is pressed.
	 *
	 * @param {PointerEvent} e The press.
	 */
	const press = (e) => {
		const at = pressAt(el, e);
		if (at) sim?.drop(at.x, at.y);
	};
	const drops = settings.drops && stage && !stage.still;
	if (drops) document.addEventListener('pointerdown', press, { passive: true });

	return () => {
		stop();
		unwatch();
		if (drops) document.removeEventListener('pointerdown', press);
	};
}
