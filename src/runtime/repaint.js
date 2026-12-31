/**
 * @module @arraypress/effects-astro/repaint
 *
 * A WebGPU canvas holds its picture only for the task it was drawn in: read
 * a moment later (`drawImage`, `toDataURL`) it is blank, though the screen
 * still shows it. A canvas that has to be read by someone else, for a
 * picture or a video of a card, is drawn again first: the stage says how, and the
 * reader asks, straight before it reads.
 *
 * Harmless on any other canvas: nothing is known about it, and nothing happens.
 */

/** @type {WeakMap<HTMLCanvasElement, () => void>} */
const painters = new WeakMap();

/**
 * Says how a canvas's picture is put back.
 *
 * @param {HTMLCanvasElement} canvas The canvas.
 * @param {(() => void) | null} paint Draws its frame again, now, unless it is still there; null when it no longer can.
 */
export function repaintWith(canvas, paint) {
	if (paint) painters.set(canvas, paint);
	else painters.delete(canvas);
}

/**
 * Makes sure a canvas holds its picture for the rest of this task: call it, then read the canvas, with no `await` between.
 *
 * @param {HTMLCanvasElement} canvas The canvas.
 */
export const repaint = (canvas) => painters.get(canvas)?.();
