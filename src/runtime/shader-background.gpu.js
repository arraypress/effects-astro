/**
 * @module @arraypress/effects-astro/shader-background.gpu
 *
 * Six animated backgrounds for a hero or a section (./shader-background.js),
 * drawn with WebGPU: the same settings, the same picture. The palette, the
 * settings, the lean towards the pointer and the stand-in are that file's; the
 * shaders are in ./shader-backgrounds, one a file, and here is what feeds them.
 */

import { createGpuStage } from './gpu-stage.js';
import { livePalette, backgroundPointer, shaderBackgroundFallback, shaderBackgroundSettings } from './shader-background.js';
import { prefersReducedMotion } from './device.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { WAVES } from './shader-backgrounds/waves.gpu.js';
import { GRID } from './shader-backgrounds/grid.gpu.js';
import { MESH_GRADIENT } from './shader-backgrounds/mesh-gradient.gpu.js';
import { GRAIN_GRADIENT } from './shader-backgrounds/grain-gradient.gpu.js';
import { BAND_LENS } from './shader-backgrounds/band-lens.gpu.js';
import { SILK } from './shader-backgrounds/silk.gpu.js';

/**
 * @typedef {object} BackgroundShader
 * @property {Record<string, string>} uniforms The settings it reads as `u.name`, with their WGSL types (./shader-backgrounds/common.gpu.js lists them).
 * @property {string} shader Its fragment shader, in WGSL.
 */

/**
 * Every shader background's shader and the settings it reads, by name.
 *
 * @type {Record<import('./shader-background.js').ShaderBackgroundName, BackgroundShader>}
 */
export const SHADER_BACKGROUNDS = {
	'mesh-gradient': MESH_GRADIENT,
	'grain-gradient': GRAIN_GRADIENT,
	silk: SILK,
	'band-lens': BAND_LENS,
	grid: GRID,
	waves: WAVES,
};

/**
 * Starts a shader background on an element: a canvas inside it, filling it.
 * Where it can't be drawn, soft gradients in the same colours stand in.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./shader-background.js').ShaderBackgroundConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function shaderBackground(el, config) {
	const background = SHADER_BACKGROUNDS[config.effect];
	if (!background) {
		console.warn('[effects-astro]', `No shader background "${config.effect}"`);
		return () => {};
	}
	const { shader, uniforms } = background;
	const { speed, intensity, frame: moment } = shaderBackgroundSettings(config);
	const reduced = prefersReducedMotion();
	let palette = livePalette(el, config);
	const start = frameNow();
	const leaning = backgroundPointer(el, config.interactive === true);
	/**
	 * The smoothed pointer: worked out on the first frame, then as time passes.
	 *
	 * @type {{ mouse: [number, number], pointer: number } | null}
	 */
	let lean = null;

	const { stage, stop } = createGpuStage(el, {
		shader,
		uniforms,
		still: config.static === true,
		frame({ set, still }, now, dt) {
			if (!lean || dt > 0) lean = leaning(still);
			const clock = (now - start) / 1000;
			/** @type {Record<string, import('./uniforms.js').UniformValue>} */
			const values = { time: reduced ? 0 : still ? moment : clock * speed, clock: still ? 0 : clock, colors: palette, intensity, ...lean };
			// each shader is given only the settings it reads
			set(Object.fromEntries(Object.keys(uniforms).map((name) => [name, values[name]])));
		},
		giveUp() {
			el.style.background = shaderBackgroundFallback(palette);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		palette = livePalette(el, { colors: next.colors });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
