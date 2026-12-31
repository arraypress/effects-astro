/**
 * @module @arraypress/effects-astro/pacing
 *
 * When an effect draws and at what resolution, apart from what it draws
 * with, so the WebGL stage (./stage.js) and the WebGPU one (./gpu-stage.js)
 * keep the same time: a cap on the frames a second, and a resolution that
 * steps down while frames run slow.
 */

/** Frames between looks at the frame rate, the smoothed frame time counted slow (about 45 fps), each step down, and the lowest share of the pixel ratio a step may reach. */
const ADAPT_WINDOW = 60;
const ADAPT_SLOW = 1 / 45;
const ADAPT_STEP = 0.8;
const ADAPT_FLOOR = 0.5;
/** The frame rate a slow effect asks for (drifting light, slow water): half a 60 Hz screen's work, nothing to see for it. */
export const SLOW_FPS = 30;
/** A capped stage draws a frame that comes this share of a frame early (screens tick a little unevenly). */
const SLACK = 0.25;
/** How many capped stages have started: every other one starts half a gap ahead, so they take turns. */
let gates = 0;

/**
 * A frame-rate cap: tell it each frame's time and it says whether to draw, and how much time that drawn frame covers
 * (the passed-over frames' time with its own, so nothing is lost and the effect moves at its own speed). A frame that
 * comes up to a quarter of a frame early still draws (screens tick a little unevenly), so 30 on a 60 Hz screen is every
 * other frame, never every third; a screen slower than the cap draws every frame.
 *
 * @param {number} fps The most frames a second.
 * @param {number} [lead=0] Seconds it starts ahead by: half a gap for every other capped effect on a page, so they take
 *   turns on a 60 Hz screen (half draw on each frame) and the work is spread evenly.
 * @returns {(dt: number) => number} Given the seconds since the last frame: the seconds to draw, or 0 to pass it over.
 */
export function frameGate(fps, lead = 0) {
	const gap = 1 / fps;
	let owed = lead;
	return (dt) => {
		owed += dt;
		if (owed < gap - SLACK * Math.min(dt, gap)) return 0;
		const whole = owed;
		owed = 0;
		return whole;
	};
}

/**
 * A stage's own cap, taking its turn among the page's others: every other one starts half a gap ahead.
 *
 * @param {number | undefined} fps The most frames a second; 0 or none for no cap.
 * @returns {((dt: number) => number) | null} The gate (`frameGate`), or null to draw every frame.
 */
export function stageGate(fps) {
	return fps && fps > 0 ? frameGate(fps, (gates++ % 2) * (0.5 / fps)) : null;
}

/**
 * @typedef {object} AdaptiveShare
 * @property {() => number} share The share of the pixel ratio to draw at now, 0.5–1.
 * @property {(dt: number) => boolean} note Hears a frame's time in seconds; true when the share has changed.
 */

/**
 * Lowers the resolution while frames run slow, a step at a time. A step
 * that buys nothing means the slowness is not this canvas's (a 30 Hz
 * screen, a busy page): it is taken back, and adjusting stops.
 *
 * @returns {AdaptiveShare} The share, and how to tell it of a frame.
 */
export function adaptiveShare() {
	/**
	 * How the frame rate is going: the share of the pixel ratio drawn at
	 * now, the smoothed frame time, frames since the last look, the frame
	 * time before the last step down (0 when there was none), and whether
	 * it has stopped adjusting.
	 */
	const quality = { share: 1, ema: 0, frames: 0, before: 0, settled: false };
	return {
		share: () => quality.share,
		note(dt) {
			quality.ema = quality.ema ? quality.ema * 0.9 + dt * 0.1 : dt;
			if (quality.settled || ++quality.frames < ADAPT_WINDOW) return false;
			quality.frames = 0;
			if (quality.before) {
				const helped = quality.ema < quality.before * 0.9;
				quality.before = 0;
				if (!helped) {
					quality.share = Math.min(1, quality.share / ADAPT_STEP);
					quality.settled = true;
					return true;
				}
			}
			if (quality.ema > ADAPT_SLOW && quality.share > ADAPT_FLOOR) {
				quality.before = quality.ema;
				quality.share = Math.max(ADAPT_FLOOR, quality.share * ADAPT_STEP);
				return true;
			}
			return false;
		},
	};
}
