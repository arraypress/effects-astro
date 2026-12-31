/**
 * @module @arraypress/effects-astro/rain-on-glass.gpu
 *
 * Draws the rain on a window of ./rain-on-glass.js, over a photo. The
 * settings, the wiped glass, the fade and the clock are in that file
 * (`rainPane`), the photo's soft copy in ./rain-on-glass/backdrop.js and the
 * shader in ./rain-on-glass/shader.gpu.js; here is what feeds it.
 *
 * Clear until the photo is on the GPU, then fading in over the `<img>` under
 * it; `data-drawn` on the element says when the canvas covers it.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { photoCopy, rainPane, rainSettings, UNIT } from './rain-on-glass.js';
import { backdrop } from './rain-on-glass/backdrop.js';
import { SHADER, TEXTURES, UNIFORMS } from './rain-on-glass/shader.gpu.js';
import { parseColor } from './color.js';
import { coverScale, loadImage } from './image.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';

/** @typedef {import('./gpu-texture.js').Bytes} Bytes */

/**
 * Starts rain on glass on an element: a canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./rain-on-glass.js').RainOnGlassConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function rainOnGlass(el, config) {
	const c = rainSettings(config);
	const pane = rainPane(el, c);
	let colors = pickColors(config, []);
	/** The photo, loaded once whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let loading = null;
	let photoAspect = 1;
	/** Where the glass is wiped: the grid, and its picture on the device there is now. */
	let wipe = /** @type {import('./rain-on-glass/wipe.js').Wipe | null} */ (null);
	let wiped = /** @type {Bytes | null} */ (null);
	/** Makes the photo's soft copy again, in the colours there are now; null while there is no device. */
	let soften = /** @type {(() => void) | null} */ (null);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: TEXTURES,
		async setup({ gpu, set, bind, keep }) {
			set({ rain: c.rain, fog: c.fog, clearBias: 0.5 + c.blur * 1.5, tint: parseColor(c.tint) });
			const photo = await (loading ??= loadImage(c.src));
			photoAspect = photo.width / photo.height;
			const sharp = keep(await gpuImage(gpu, photoCopy(photo), { mipmap: true }));
			const soft = keep(gpuBytes(gpu));
			soften = () => {
				const { data, width, height } = backdrop(photo, { ...c, colors });
				soft.write(data, width, height);
			};
			soften();
			wiped = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ photo: sharp.view, softCopy: soft.view, wiped: wiped.view });
			return () => {
				soften = null;
				// the canvas is clear again: the photo under it shows
				delete el.dataset.drawn;
			};
		},
		resize({ set, bind, canvas, ratio }) {
			set({ unit: ratio * UNIT, cover: coverScale(photoAspect, canvas.width / canvas.height) });
			wipe = pane.refog(canvas);
			if (wiped?.write(wipe.bytes, wipe.width, wipe.height)) bind({ wiped: wiped.view });
		},
		frame({ set, still }, now, dt) {
			const show = pane.fade(dt, still);
			if (show === 1 && !('drawn' in el.dataset)) el.dataset.drawn = '';
			if (pane.step(dt, still) && wipe) wiped?.write(wipe.bytes, wipe.width, wipe.height);
			set({ time: pane.time(now, still), show });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		soften?.();
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
