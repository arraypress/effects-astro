/**
 * @module @arraypress/effects-astro/ink-field
 *
 * Ink in water, lit by a lamp: a small fluid sim (./ink-field/sim.js) that
 * six slow emitters keep moving across the whole field, drawn as ink
 * (./ink-field/shaders.js) whose thickness stands as a surface the lamp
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
 * ahead and one frame held. Without a float render target the canvas is
 * removed and the palette's colours stand in, as still pools of light.
 */

import { createStage } from './stage.js';
import { VERTEX } from './gl.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { watchColors } from './mount.js';
import { pointerIn, pressAt } from './pointer.js';
import { PALETTES, findPalette } from './palettes.js';
import { colorPools } from './pools.js';
import { createInkSim } from './ink-field/sim.js';
import { DISPLAY } from './ink-field/shaders.js';
import { audioSignal } from './audio.js';

/**
 * @typedef {object} InkFieldConfig
 * @property {string} [palette='Lumetri'] One of the shared palettes (PALETTES in palettes.js; any case).
 * @property {string[]} [colors] Three colours as CSS hex, in place of the palette's.
 * @property {string} [glint] A glint colour, in place of the palette's (unused by the ink look).
 * @property {boolean} [interactive=true] The pointer stirs the ink and the lamp follows it (devices that hover).
 * @property {boolean} [drops=false] A press drops ink that blooms open (not on links, buttons or fields). Off by default: on a page-wide field, stray clicks would splash.
 * @property {{ x?: number, y?: number }} [lamp] Where the lamp rests, 0–1 from the top left. Default `{ x: 0.14, y: 0.14 }`.
 * @property {boolean} [still=false] Hold one frame of settled ink and never animate, as with reduced motion.
 * @property {number} [scale=0.5] Share of the pixel ratio drawn at.
 * @property {string} [audio] Follow the sound playing: `'page'` for whatever plays, or a CSS selector for an `<audio>`/`<video>` or a player's container (a WaveformPlayer). Kicks stir the ink and it brightens with the beat; while nothing plays it keeps its own motion.
 */


/** The palette when none is named, or the name is not one. */
const DEFAULT_PALETTE = 'Lumetri';
/** The water's colour where there is no ink: the display adds it to every pixel. */
const GROUND = '#08080a';
/** Where the lamp rests without a pointer, 0–1 from the top left. */
const LAMP_REST = { x: 0.14, y: 0.14 };
/** Steps run ahead for the still frame, and the clock it is drawn at. */
export const STILL_FRAMES = 240;
export const STILL_TIME = 40;
/** Rebuilding the sim on every pixel of a window drag would thrash: wait this long, ms. */
export const RESIZE_WAIT = 150;
/** The longest step the sim takes, seconds: after a stall it resumes rather than jumps. */
const MAX_STEP = 0.033;
/** Share of the way to its target the pointer eases, and the lamp, per 1/60 s. */
const POINTER_EASE = 0.06;
const LAMP_EASE = 0.035;
/** The colours' easing time constant, seconds: about a second to new colours. */
const COLOR_EASE = 0.35;
/** How much brighter the ink gets on a kick, and with the sound's level. */
const KICK_GAIN = 0.4;
const LEVEL_GAIN = 0.15;


/**
 * Three colours from a list, looped where it has fewer.
 *
 * @param {string[]} colors At least one colour.
 * @returns {string[]} Three colours.
 */
export function three(colors) {
	return [0, 1, 2].map((i) => colors[i % colors.length]);
}

/**
 * The settings an ink field runs with: its colours (the named palette, or
 * the colours given over it) and every default filled in.
 *
 * @param {InkFieldConfig} [config] The config.
 * @returns {{ colors: string[], glint: string, lamp: { x: number, y: number }, interactive: boolean, drops: boolean, still: boolean, scale: number }}
 *   Three colours and a glint, the lamp's rest (0–1 from the top left), and the rest.
 */
export function inkFieldSettings(config = {}) {
	const palette = findPalette(config.palette) ?? PALETTES[DEFAULT_PALETTE];
	return {
		colors: config.colors?.length ? three(config.colors) : [...palette.colors],
		glint: config.glint ?? palette.glint,
		lamp: { x: config.lamp?.x ?? LAMP_REST.x, y: config.lamp?.y ?? LAMP_REST.y },
		interactive: config.interactive !== false,
		drops: config.drops === true,
		still: config.still === true,
		scale: config.scale ?? 0.5,
	};
}

/**
 * The stand-in without a float render target: the colours as still pools
 * of light on the water's colour.
 *
 * @param {string[]} colors The colours.
 * @returns {string} A CSS `background`.
 */
export function inkFallback(colors) {
	return colorPools(colors, GROUND);
}

/**
 * The settings of a config, saying so in the console when it names a palette there is not.
 *
 * @param {InkFieldConfig} config The config.
 * @returns {ReturnType<typeof inkFieldSettings>} Its settings.
 */
export function checkedSettings(config) {
	if (config.palette && !findPalette(config.palette)) {
		console.warn('[effects-astro]', `No palette "${config.palette}"; using ${DEFAULT_PALETTE}`);
	}
	return inkFieldSettings(config);
}

/**
 * What moves an ink field, frame by frame: the pointer, eased, pushing the
 * ink; the lamp trailing it; the sound's kicks; and the colours, easing to
 * new ones.
 *
 * @param {HTMLElement} el The element.
 * @param {InkFieldConfig} config The config (its `audio`).
 * @param {ReturnType<typeof inkFieldSettings>} settings The settings worked out from it.
 * @returns {{ state: { colours: Float32Array, lamp: { x: number, y: number }, clock: number, gain: number }, listen: () => () => void, frame: (sim: Pick<import('./ink-field/motion.js').InkMotion, 'stir' | 'kick'>, now: number, frameDt: number) => number, recolour: (colors: string[], atOnce: boolean) => void }}
 *   `state`, what the display draws now: three colours (nine channels, 0–1), the lamp (0–1, y up), the clock (seconds) and
 *   how much brighter the sound makes the ink. `listen` starts following the sound, if there is one to follow, and returns
 *   what stops it. `frame` moves it all on and pushes the ink; it returns the step the sim is to take, seconds. `recolour`
 *   heads for three new colours, or takes them at once.
 */
export function inkFieldMotion(el, config, settings) {
	/** Where the lamp rests, 0–1, y up as the shader has it. */
	const rest = { x: settings.lamp.x, y: 1 - settings.lamp.y };
	const state = { colours: new Float32Array(settings.colors.flatMap(parseColor)), lamp: { ...rest }, clock: 0, gain: 0 };
	/** The colours they are easing towards. */
	/** @type {Float32Array} */
	let target = state.colours.slice();
	/** The eased pointer, and where it is headed, 0–1, y up. */
	const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
	/** True while the pointer is over the element; false, nothing stirs. */
	let pointing = false;
	const hover = settings.interactive && canHover();
	/** @type {import('./audio.js').AudioSignal | null} */
	let sound = null;
	/** The kicks already answered. */
	let beats = 0;

	return {
		state,
		listen() {
			const signal = config.audio ? audioSignal(config.audio) : null;
			sound = signal;
			beats = 0;
			return () => signal?.stop();
		},
		frame(sim, now, frameDt) {
			const dt = Math.min(frameDt, MAX_STEP);
			state.clock += dt;

			// The sound: each kick stirs the field, and the ink brightens with it.
			const heard = sound?.read(now, frameDt) ?? null;
			state.gain = heard ? heard.on * (heard.kick * KICK_GAIN + heard.level * LEVEL_GAIN) : 0;
			if (heard && heard.beats !== beats) {
				beats = heard.beats;
				sim.kick(heard.kick * heard.on);
			}

			// The pointer eases, by the clock; its inertia is the ink's input.
			if (hover) {
				const p = pointerIn(el);
				if (p.inside) {
					mouse.tx = p.x;
					mouse.ty = p.y;
					// Arriving (or coming back), the pointer starts where it is:
					// no streak across the field from wherever it left.
					if (!pointing) {
						mouse.x = mouse.tx;
						mouse.y = mouse.ty;
					}
				}
				pointing = p.inside;
				const k = 1 - Math.pow(1 - POINTER_EASE, dt * 60);
				const px = mouse.x;
				const py = mouse.y;
				mouse.x += (mouse.tx - mouse.x) * k;
				mouse.y += (mouse.ty - mouse.y) * k;
				sim.stir(mouse.x, mouse.y, mouse.x - px, mouse.y - py, dt);
			}

			// The lamp trails the pointer a little slower than the pointer trails the hand.
			const { lamp, colours } = state;
			const goal = pointing ? { x: mouse.tx, y: mouse.ty } : rest;
			const lampEase = 1 - Math.pow(1 - LAMP_EASE, dt * 60);
			lamp.x += (goal.x - lamp.x) * lampEase;
			lamp.y += (goal.y - lamp.y) * lampEase;

			// About a second to the new colours however fast the screen draws.
			const ease = 1 - Math.exp(-dt / COLOR_EASE);
			for (let i = 0; i < colours.length; i++) colours[i] += (target[i] - colours[i]) * ease;
			return dt;
		},
		recolour(colors, atOnce) {
			target = new Float32Array(colors.flatMap(parseColor));
			if (atOnce) state.colours.set(target);
		},
	};
}

/**
 * Starts an ink field on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {InkFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function inkField(el, config) {
	const settings = checkedSettings(config);
	const motion = inkFieldMotion(el, config, settings);
	let timer = 0;
	/** The canvas size the sim was last fitted to (0 before the first fit). */
	let fitted = { width: 0, height: 0 };
	/** @type {import('./ink-field/sim.js').InkSim | null} */
	let sim = null;

	const { stage, stop } = createStage(el, {
		fragment: DISPLAY,
		vertex: VERTEX,
		alpha: false,
		scale: settings.scale,
		still: settings.still,
		setup({ gl, still }) {
			const made = createInkSim(gl);
			if (!made) return false;
			sim = made;
			const deafen = still ? null : motion.listen();
			return () => {
				clearTimeout(timer);
				deafen?.();
				made.destroy();
			};
		},
		resize(s) {
			const current = sim;
			const { width, height } = s.canvas;
			// The observer's first report repeats the size the stage started at.
			if (!current || (width === fitted.width && height === fitted.height)) return;
			/** Fits the sim to the canvas's shape; a still field settles again. */
			const fit = () => {
				current.resize(width, height);
				if (s.still) current.warm(STILL_FRAMES);
			};
			// The first fit is now, before the first frame (the stage redraws a
			// still field straight after); later ones wait for the resizing to stop.
			const first = !fitted.width;
			fitted = { width, height };
			if (first) {
				fit();
				return;
			}
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				fit();
				if (s.still) s.redraw();
			}, RESIZE_WAIT);
		},
		update({ still }, now, frameDt) {
			if (still || !sim || !frameDt) return;
			sim.step(motion.frame(sim, now, frameDt));
		},
		uniforms({ gl, uniform, still }) {
			if (!sim) return;
			gl.uniform1i(uniform('uDye'), 0);
			const [tx, ty] = sim.bindDye(0);
			const { colours, lamp, clock, gain } = motion.state;
			gl.uniform1f(uniform('uTime'), still ? STILL_TIME : clock);
			gl.uniform3fv(uniform('uPal'), colours);
			gl.uniform2f(uniform('uDyeTxl'), tx, ty);
			gl.uniform2f(uniform('uLight'), lamp.x, lamp.y);
			gl.uniform1f(uniform('uGain'), gain);
		},
	});

	if (!stage) {
		// No WebGL, or no float render target: the colours, still.
		el.style.background = inkFallback(settings.colors);
		const unwatch = watchColors(el, (next) => {
			el.style.background = inkFallback(three(next.colors));
		});
		return () => {
			stop();
			unwatch();
		};
	}

	// New colours: the ink heads for them. Those set before it started are
	// its colours from the first frame; a still field takes them at once.
	let started = false;
	const unwatch = watchColors(el, (next) => {
		motion.recolour(three(next.colors), !started || stage.still);
		if (stage.still && started) stage.redraw();
	});
	started = true;
	if (stage.still) stage.redraw();

	/**
	 * Drops ink where the element is pressed.
	 *
	 * @param {PointerEvent} e The press.
	 */
	const press = (e) => {
		const at = pressAt(el, e);
		if (at) sim?.drop(at.x, at.y);
	};
	const drops = settings.drops && !stage.still;
	if (drops) document.addEventListener('pointerdown', press, { passive: true });

	return () => {
		stop();
		unwatch();
		if (drops) document.removeEventListener('pointerdown', press);
	};
}
