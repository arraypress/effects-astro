/**
 * @module @arraypress/effects-astro/settings
 *
 * An effect's settings, with its defaults where none are given.
 */

/**
 * Fills settings in from an effect's defaults. One given as undefined or
 * null counts as not given.
 *
 * @template {object} D
 * @template {object} C
 * @param {D} defaults The defaults.
 * @param {C} config The settings given.
 * @returns {D & C} All of them.
 */
export function withDefaults(defaults, config) {
	const given = Object.entries(config).filter(([name, value]) => (value ?? null) !== null || !(name in defaults));
	return /** @type {D & C} */ ({ ...defaults, ...Object.fromEntries(given) });
}
