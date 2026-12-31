/**
 * @module @arraypress/effects-astro/ink.gpu
 *
 * Ink in water, over whatever is behind it: the fluid of ./fluid.gpu.js
 * drawn on a transparent canvas. The pointer stirs it and trails ink, a
 * click drops a bloom that bursts open and curls; where there is no ink the
 * canvas is clear, so it lays over a hero, a card or an image.
 *
 * The colours change by setting the element's `data-colors` attribute to
 * JSON `{ "colors": [hex, …] }` (see `setColors` in the package index).
 *
 * Needs WebGPU; without it (and with prefers-reduced-motion) the canvas
 * is removed and nothing is drawn.
 */

import { createGpuStage } from './gpu-stage.js';
import { createFluid } from './fluid.gpu.js';
import { stir } from './fluid.js';
import { inkSettings, inkDyes, idleDrops } from './ink.js';
import { prefersReducedMotion } from './device.js';
import { watchColors } from './mount.js';

/** Shows the ink: its colour at full strength, as opaque as there is ink. */
const SHOW = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// the fluid's y runs up
	let laid = textureSampleLevel(dye, dyeSampler, vec2f(pos.x, u.res.y - pos.y) / u.res, 0.0).rgb;
	let ink = max(laid.r, max(laid.g, laid.b));
	let cover = (1.0 - exp(-ink * 2.5)) * u.opacity;
	var colour = laid / max(ink, 1e-4);
	// dark ink: the dye was laid as the colour's opposite; turn it back
	colour = mix(colour, 1.0 - colour, u.dark);
	// Premultiplied, as the canvas composites.
	return vec4f(colour * cover, cover);
}
`;

/**
 * Starts ink on an element: a transparent canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./ink.js').InkConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ink(el, config) {
	// Ink is motion or nothing: with reduced motion there is nothing to show.
	if (prefersReducedMotion()) {
		el.querySelector('canvas')?.remove();
		return () => {};
	}
	const o = inkSettings(config);
	/** @type {import('./fluid.gpu.js').Fluid} */
	let fluid;
	/** @type {ReturnType<typeof stir> | null} */
	let stirrer = null;
	const drip = idleDrops(o.idle, (x, y) => stirrer?.bloom(x, y));

	const { stage, stop } = createGpuStage(el, {
		shader: SHOW,
		uniforms: { opacity: 'f32', dark: 'f32' },
		textures: { dye: 'linear' },
		scale: 0.5,
		async setup({ gpu, set, keep }) {
			set({ opacity: o.opacity, dark: o.dark });
			fluid = keep(await createFluid(gpu, o.fluid));
			const pointer = (stirrer = stir(fluid, el, o.stir));
			return () => pointer.destroy();
		},
		resize({ canvas }) {
			fluid.resize(canvas.width / canvas.height);
		},
		update({ encoder, bind }, _now, dt) {
			if (dt > 0) stirrer?.update(dt);
			drip(dt);
			fluid.step(encoder, dt);
			bind({ dye: fluid.dye() });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		// kept, for a fluid made again on a new device
		o.stir.colors = inkDyes(next.colors, o.dark);
		stirrer?.setColors(o.stir.colors);
	});
	return () => {
		stop();
		unwatch();
	};
}
