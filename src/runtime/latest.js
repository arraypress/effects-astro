/**
 * @module @arraypress/effects-astro/latest
 *
 * Slow work that is only wanted while nothing newer has been asked for: a
 * logo drawn at the canvas's size is out of date once the canvas has been
 * resized again, and has nowhere to go once the effect has stopped.
 */

/**
 * @typedef {object} Latest
 * @property {<T>(work: Promise<T>, use: (made: T) => void) => void} take Waits for the work and uses what it made, unless something newer has
 *   been taken, or it has been dropped, since. A failure is a warning.
 * @property {() => void} drop Forgets the work there is.
 */

/**
 * Keeps only the newest of the slow work it is given.
 *
 * @returns {Latest} What to give it to.
 */
export function latest() {
	/** Which piece of work is the newest. */
	let turn = 0;
	return {
		take(work, use) {
			const mine = ++turn;
			work.then((made) => mine === turn && use(made)).catch((error) => console.warn('[effects-astro]', error));
		},
		drop: () => void turn++,
	};
}
