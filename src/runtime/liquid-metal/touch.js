/**
 * @module @arraypress/effects-astro/liquid-metal/touch
 *
 * What touching the liquid metal does to it, worked out on the CPU: a
 * stroke's dents, the dimple under a resting pointer, a press's splash and
 * its droplets (./beads.js), how many steps of the wave each frame is due,
 * and when the surface has settled and may sleep.
 *
 * Everything is in the logo's box, in box heights (x 0 to the box's aspect,
 * y 0–1 up).
 */

import { canHover, isMobileGpu } from '../device.js';
import { pointerIn, trail, pressAt } from '../pointer.js';
import { MAX_PUSHES, stepClock } from '../height-field.js';
import { splash, stepBeads } from './beads.js';

/** The most droplets out at once. */
export const MAX_BEADS = 24;
/** Simulation steps a second, and the most in one frame. */
const RATE = 180;
const MAX_STEPS = 6;
/** How long the surface runs after the last touch before it sleeps, ms. */
const SETTLE = 7000;
/** The pointer's reach, box heights. */
const REACH = 0.035;
/** Pushes, per frame at 60 fps: a hovering pointer, a pressed one, a stroke (per box height travelled), a click, a landing droplet (per box height of its radius). */
const HOVER = 0.0035;
const PRESS = 0.016;
const STROKE = 4;
const CLICK = 0.42;
const LAND = 7;
/** Droplets a click throws (fewer on phones). */
const DROPLETS = 14;

/**
 * Where the logo's box is on the canvas.
 *
 * @typedef {object} MetalBox
 * @property {number} x Its left edge, a share of the canvas's width.
 * @property {number} y Its bottom edge, a share of the canvas's height, from the bottom.
 * @property {number} w Its width, a share of the canvas's.
 * @property {number} h Its height, a share of the canvas's.
 * @property {number} px Its height, canvas pixels.
 * @property {number} aspect Its width over its height.
 */

/**
 * What one frame does to the surface.
 *
 * @typedef {object} MetalFrame
 * @property {number} steps How many steps the wave takes.
 * @property {number} count How many pushes its first step takes, from the start of `pushes`.
 * @property {boolean} settled Whether it has just come to rest: flatten what is left.
 */

/**
 * The touch, on one element.
 *
 * @typedef {object} MetalTouch
 * @property {Float32Array} pushes The pushes a frame's first step takes: x, y, radius and strength for each.
 * @property {() => import('./beads.js').Bead[]} beads The droplets that are out.
 * @property {() => boolean} awake Whether the surface is moving.
 * @property {(box: MetalBox) => void} place Says where the box is now.
 * @property {() => void} rest Puts everything back to rest, with no shape to touch until the next `shape`.
 * @property {(sample: import('./beads.js').FieldSampler) => void} shape Gives it the shape: from then on it can be touched.
 * @property {() => () => void} listen Starts hearing presses; returns what stops it.
 * @property {(canvas: { width: number, height: number }, now: number, time: number) => MetalFrame} frame
 *   Moves it all on by `time` seconds, on a canvas of that many pixels.
 */

/**
 * Sets the touch up. It does nothing until it has a box and a shape.
 *
 * @param {HTMLElement} el The element the metal is on.
 * @param {number} ripple How hard the pointer pushes, 1 for as designed.
 * @returns {MetalTouch} The touch.
 */
export function metalTouch(el, ripple) {
	const path = trail(el, { step: 0.008 });
	const clock = stepClock(RATE, MAX_STEPS);
	const pushes = new Float32Array(MAX_PUSHES * 4);
	let count = 0;
	/** @type {MetalBox} */
	let box = { x: 0, y: 0, w: 1, h: 1, px: 1, aspect: 1 };
	/** @type {import('./beads.js').FieldSampler | null} */
	let sample = null;
	/** @type {import('./beads.js').Bead[]} */
	let beads = [];
	let pressed = false;
	let awake = false;
	/** When it was last touched, ms. */
	let lastStir = 0;

	/**
	 * Queues a push for the next step.
	 *
	 * @param {number} x Across, box heights.
	 * @param {number} y Up, box heights.
	 * @param {number} radius Its reach, box heights.
	 * @param {number} strength How hard.
	 */
	const push = (x, y, radius, strength) => {
		if (count >= MAX_PUSHES) return;
		pushes.set([x, y, radius, strength], count * 4);
		count++;
	};

	/**
	 * A point on the element in box heights.
	 *
	 * @param {number} x Across the element, 0–1.
	 * @param {number} y Up the element, 0–1.
	 * @returns {{ x: number, y: number } | null} The point, or null outside the box.
	 */
	const toBox = (x, y) => {
		const u = (x - box.x) / box.w;
		const v = (y - box.y) / box.h;
		return u < 0 || v < 0 || u > 1 || v > 1 ? null : { x: u * box.aspect, y: v };
	};

	/**
	 * A press: a splash where it lands on the metal, and the metal held
	 * down while the button is.
	 *
	 * @param {PointerEvent} e The press.
	 */
	const down = (e) => {
		const at = pressAt(el, e);
		const point = at && toBox(at.x, at.y);
		if (!point || !sample || sample(point.x, point.y).d < -0.02) return;
		pressed = true;
		push(point.x, point.y, REACH * 1.7, CLICK * ripple);
		const room = MAX_BEADS - beads.length;
		beads.push(...splash(point.x, point.y, Math.min(room, isMobileGpu() ? DROPLETS / 2 : DROPLETS), Math.min(1.5, ripple)));
	};
	/** The button let go. */
	const up = () => {
		pressed = false;
	};

	return {
		pushes,
		beads: () => beads,
		awake: () => awake,
		place(next) {
			box = next;
		},
		rest() {
			awake = false;
			beads = [];
			sample = null;
		},
		shape(next) {
			sample = next;
		},
		listen() {
			document.addEventListener('pointerdown', down, { passive: true });
			document.addEventListener('pointerup', up, { passive: true });
			document.addEventListener('pointercancel', up, { passive: true });
			return () => {
				document.removeEventListener('pointerdown', down);
				document.removeEventListener('pointerup', up);
				document.removeEventListener('pointercancel', up);
			};
		},
		frame(canvas, now, time) {
			if (!sample) return { steps: 0, count: 0, settled: false };
			const shape = sample;
			// Strokes: dents along the path, by how far and how fast the pointer went.
			const points = path.read(time);
			for (const p of points) {
				const at = toBox(p.x, p.y);
				if (!at) continue;
				const speed = Math.hypot(p.dx * canvas.width, p.dy * canvas.height) / box.px;
				push(at.x, at.y, REACH, (ripple * STROKE * Math.min(speed, 4) * time) / points.length);
			}
			// The pointer resting on it presses a dimple; held down, a deep one.
			const p = pointerIn(el);
			const at = p.inside && (pressed || canHover()) ? toBox(p.x, p.y) : null;
			if (at && shape(at.x, at.y).d > -REACH) push(at.x, at.y, REACH * (pressed ? 1.2 : 1), ripple * (pressed ? PRESS : HOVER) * time * 60);
			// Droplets in the air or crawling home; each one landing ripples where it lands.
			beads = stepBeads(beads, time, shape, box.aspect, (x, y, size) => push(x, y, size * 2.4, ripple * LAND * size));

			let settled = false;
			if (count || beads.length) {
				awake = true;
				lastStir = now;
			} else if (awake && now - lastStir > SETTLE) {
				// Settled: what is left is far below a pixel, and the simulation may sleep.
				awake = false;
				settled = true;
			}
			if (!awake) {
				clock.reset();
				return { steps: 0, count: 0, settled };
			}
			const due = { steps: clock.due(time), count, settled };
			if (due.steps) count = 0;
			return due;
		},
	};
}
