/**
 * @module @arraypress/effects-astro/ocean.gpu
 *
 * Open sea to the horizon, as a hero background (./ocean.js), drawn with
 * WebGPU: the same settings, the same picture. The sea, the camera, the sky's
 * looks and the budgets are that file's and its folder's; the shader is
 * ./ocean/shader.gpu.js, and here is what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { oceanQuality, oceanSea, oceanCamera, cloudDrift, OCEAN_START } from './ocean.js';
import { parseColor } from './color.js';
import { canHover, pixelRatio } from './device.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { oceanLook } from './ocean/presets.js';
import { oceanShader, oceanUniforms } from './ocean/shader.gpu.js';
import { oceanView, sunDirection } from './ocean/view.js';
import { wavePhases } from './ocean/waves.js';

/**
 * Starts the ocean on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./ocean.js').OceanConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function ocean(el, config) {
	const quality = oceanQuality();
	const sea = oceanSea(config, quality);
	const { waves, horizon, height } = sea;
	const camera = oceanCamera(el, sea);
	const speed = config.speed ?? 1;
	const interactive = config.interactive !== false;
	let look = oceanLook(config);
	let aspect = 1;
	let time = OCEAN_START;

	/**
	 * The look's sun, sky and water as the shader takes them, for the frame's shape.
	 *
	 * @returns {Record<string, number | number[]>} The settings.
	 */
	const lookSettings = () => ({
		zenith: parseColor(look.zenith),
		horizon: parseColor(look.horizon),
		glow: parseColor(look.glow),
		light: parseColor(look.light),
		deep: parseColor(look.deep),
		scatter: parseColor(look.scatter),
		cloud: parseColor(look.cloud),
		power: look.power,
		size: look.size,
		haze: look.haze,
		exposure: look.exposure,
		stars: look.stars,
		sun: sunDirection(oceanView({ height, horizon, aspect }), horizon, look, config.sun),
	});
	let sky = lookSettings();

	const { stage, stop } = createGpuStage(el, {
		shader: oceanShader(quality),
		uniforms: oceanUniforms(quality),
		alpha: false,
		scale: Math.min(1, quality.ratio / pixelRatio()),
		setup({ set }) {
			set({ shape: waves.shape, crest: waves.crest, slope: waves.slope, clouds: sea.clouds, foam: sea.foam, wind: waves.wind });
		},
		resize({ set, canvas }) {
			aspect = canvas.width / canvas.height;
			sky = lookSettings();
			set({ quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set, still }, _now, dt) {
			if (!still) {
				time += dt * speed;
				if (interactive && canHover()) camera.follow(dt);
			}
			const view = camera.view(aspect);
			set({
				...sky,
				eye: view.eye,
				right: view.right,
				up: view.up,
				fwd: view.forward,
				lens: [view.focal, view.shift],
				motion: wavePhases(waves, time),
				time,
				drift: cloudDrift(sea, time),
			});
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		look = oceanLook({ ...config, colors: next.colors });
		sky = lookSettings();
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
