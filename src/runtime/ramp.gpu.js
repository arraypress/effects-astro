/**
 * @module @arraypress/effects-astro/ramp.gpu
 *
 * A gradient for shaders: up to MAX_COLORS colours in Oklab (from
 * `gradientUniform`), read at any point from the first to the last. Each
 * stretch between two colours is blended in Oklab, so a ramp from navy to
 * sand never passes through grey.
 */

import { MAX_COLORS } from './dot-surface.js';

/** The gradient's type as a uniform, for what `gradientUniform` gives. */
export const RAMP = `array<vec3f, ${MAX_COLORS}>`;

/**
 * WGSL: `ramp(t: f32, colours: array<vec3f, MAX_COLORS>, count: f32) ->
 * vec3f`, the gradient at t (0 the first colour, 1 the last) of `count`
 * colours, in Oklab.
 */
export const WGSL_RAMP = `
fn ramp(t: f32, colours: ${RAMP}, count: f32) -> vec3f {
	let x = clamp(t, 0.0, 1.0) * (count - 1.0);
	let i = min(floor(x), max(count - 2.0, 0.0));
	return mix(colours[u32(i)], colours[u32(min(i + 1.0, count - 1.0))], x - i);
}
`;
