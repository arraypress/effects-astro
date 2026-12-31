/**
 * @module @arraypress/effects-astro/stage
 *
 * The set-up every full-canvas effect shares. The effect's shader covers the
 * element's first canvas, which is kept the size of the element at a capped
 * pixel ratio; frames come from the page's one loop (or it is one still frame with
 * prefers-reduced-motion or `still`); and everything is torn down when the
 * effect stops. Every canvas is drawn straight into by the page's one device
 * (./gpu.js), so a wall of cards shares nothing else and copies nothing.
 *
 * Starting a device and compiling a shader take a moment, so a stage starts
 * by itself: `createStage` returns at once, with a `stop` that works at
 * any time, and until the first frame the canvas is clear and the element's
 * still shows through it. Without WebGPU, or when something the effect needs can't
 * be made, the canvas is removed and the still stays.
 *
 * Whatever belongs to the device is made in `setup`, which runs again on a
 * new one if the device is lost. `setup` may wait for things (a photo): the
 * still shows until it is done.
 *
 * Each frame: `update` (free to draw passes of its own first), `frame` sets
 * what the effect's shader reads, its shader is drawn, and `after` draws on top.
 */

import { getGpu, hasGpu } from './gpu.js';
import { createPass, onto, DEPTH } from './pass.js';
import { pixelRatio, prefersReducedMotion } from './device.js';
import { animate, frameNow, track } from './loop.js';
import { stageGate, adaptiveShare } from './pacing.js';
import { repaintWith } from './repaint.js';

export { SLOW_FPS } from './pacing.js';

/** Samples a pixel of an `antialias` stage (the one count every device has). */
const SAMPLES = 4;

/**
 * What an effect's callbacks are given: one start of the effect on one device.
 *
 * @typedef {object} Stage
 * @property {import('./gpu.js').Gpu} gpu The device.
 * @property {HTMLCanvasElement} canvas The canvas.
 * @property {GPUCommandEncoder} encoder This frame's commands (in `update`, `frame` and `after`).
 * @property {(values: Record<string, import('./uniforms.js').UniformValue>) => void} set Sets some of the shader's uniforms; they keep until changed.
 * @property {(textures: Record<string, GPUTextureView>) => void} bind Sets some of the shader's textures.
 * @property {<T extends { destroy: () => void }>(made: T) => T} keep Has something destroyed when the stage stops (at once, if it already has).
 * @property {boolean} still True with prefers-reduced-motion or the `still` option: one frame, redrawn on changes.
 * @property {number} ratio The pixel ratio the canvas is drawn at.
 *
 * What the caller holds, from before the device is there until after it has gone.
 *
 * @typedef {object} StageHandle
 * @property {HTMLCanvasElement} canvas The canvas.
 * @property {boolean} still True with prefers-reduced-motion or the `still` option.
 * @property {() => void} redraw Draws a frame now (for still stages after a change); nothing before the first.
 */

/**
 * @typedef {object} StageOptions
 * @property {string} [shader] The effect's WGSL: a fragment entry `fs` (./pass.js). `u.res`, the canvas size in pixels, is set for it. Left out
 *   by an effect that is all geometry, drawn in `after` on a clear canvas.
 * @property {Record<string, string>} [uniforms] What it reads as `u.name`, with their WGSL types (`res` is added).
 * @property {Record<string, import('./gpu.js').SamplerKind>} [textures] The pictures it reads, each with its sampler's kind.
 * @property {boolean} [alpha=true] A transparent canvas (premultiplied), or an opaque one.
 * @property {number} [scale=1] Share of the pixel ratio to draw at.
 * @property {number} [fps=0] Draw at most this many frames a second (0: every frame the page gives); a recording's held
 *   frames are always drawn.
 * @property {boolean} [adaptive=true] Lower the resolution while frames run slow, down to half; a step that does not help is taken back and adjusting stops.
 * @property {boolean} [antialias=false] Smooth the edges of geometry drawn into it: passes drawn in `after` then take `samples: 4`.
 * @property {boolean} [depth=false] Give the canvas a depth buffer, empty at the start of each frame: passes drawn in `after` then say what they
 *   do with it (`depth`, ./pass.js).
 * @property {boolean} [ownSize=false] The effect sizes the canvas itself, in `resize` (./dot-canvas.js): every resize of the element then reaches
 *   it, one too small to change the stage's own size too.
 * @property {boolean} [still=false] Draw one frame (again after each resize and redraw) and never join the loop, as with prefers-reduced-motion;
 *   an export can still hold it (loop.js `holdFrames`).
 * @property {(stage: Stage) => void | false | (() => void) | Promise<void | false | (() => void)>} [setup] Once a device: make what
 *   belongs to it. Returns a clean-up, or false when the effect cannot run here after all.
 * @property {(stage: Stage) => void} [resize] After the canvas is resized, and before the first frame.
 * @property {(stage: Stage, now: number, dt: number) => void} [update] Each frame, first: other passes.
 * @property {(stage: Stage, now: number, dt: number) => void} [frame] Each frame: set the uniforms and textures that change.
 * @property {(stage: Stage, now: number, dt: number, render: GPURenderPassEncoder) => void} [after] Each frame, after the effect's shader: draw on top of it.
 * @property {() => void} [giveUp] When the effect can't run here or can't go on (no WebGPU, something it needs can't be made) and the canvas has
 *   been removed: for an effect with more to put away, or more to show, than the still. It may be called before `createStage` returns.
 */

/**
 * Starts a full-canvas WebGPU effect on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {StageOptions} options The effect.
 * @returns {{ stage: StageHandle | null, stop: () => void }} The stage (null in a browser without WebGPU, when the
 *   canvas is removed), and a function that stops it.
 */
export function createStage(el, options) {
	const { alpha = true, scale = 1, adaptive = true, antialias = false, depth = false, ownSize = false } = options;
	const canvas = el.querySelector('canvas');
	if (!canvas || !hasGpu()) {
		canvas?.remove();
		options.giveUp?.();
		return { stage: null, stop: () => {} };
	}
	const still = options.still === true || prefersReducedMotion();
	/** Passes frames over when capped (`fps`); null draws every frame. */
	const gate = stageGate(options.fps);
	/** The share of the pixel ratio drawn at, stepped down while frames run slow. */
	const quality = adaptiveShare();
	/** An export's hold (loop.js `holdFrames`): the pixel ratio it draws at while held (0: not held). */
	let exportRatio = 0;
	let stopped = false;
	/** The start on the device there is now; null before it is ready and after it has gone. */
	/** @type {{ draw: (now: number, dt: number) => void, size: () => void, end: () => void } | null} */
	let running = null;
	/** Ends whatever has been started so far. */
	let end = () => {};
	/** Whether the canvas still holds the last frame (only until the task that drew it is over). */
	let fresh = false;

	/** Ends for good and takes the canvas away: the still stays. */
	const giveUp = () => {
		stop();
		canvas.remove();
		options.giveUp?.();
	};

	/**
	 * Draws one frame.
	 *
	 * @param {number} now The time, ms.
	 * @param {number} dt Seconds since the last frame.
	 */
	const render = (now, dt) => {
		// capped (`fps`): a frame that comes too soon after the last drawn one is passed over, its time kept for the next;
		// a still redraw (dt 0) and a recording's held frames always draw
		const whole = gate && dt > 0 && !exportRatio ? gate(dt) : dt;
		if (gate && dt > 0 && !whole) return;
		running?.draw(now, whole);
		// it adapts to the page's own frame time: a capped effect's longer steps are not slow frames
		if (adaptive && dt > 0 && !exportRatio && quality.note(dt)) running?.size();
	};

	/** Draws the frame there is again, as it is: no time passes. */
	const redraw = () => running?.draw(frameNow(), 0);

	/** Starts on the page's device, and again on the next one if it is lost. */
	const start = async () => {
		const gpu = await getGpu();
		if (stopped) return;
		const context = /** @type {GPUCanvasContext | null} */ (gpu && canvas.getContext('webgpu'));
		if (!gpu || !context) return giveUp();

		/** What to destroy when this start ends; null once it has. */
		/** @type {{ destroy: () => void }[] | null} */
		let kept = [];
		/** @type {(() => void)[]} */
		const undo = [];
		end = () => {
			if (!kept) return;
			running = null;
			repaintWith(canvas, null);
			for (const step of undo.splice(0).reverse()) step();
			for (const made of kept.splice(0)) made.destroy();
			kept = null;
			// the canvas gives its memory back and is clear: the still shows through it
			context.unconfigure();
		};
		undo.push(
			gpu.onLost(() => {
				end();
				if (!stopped) begin();
			}),
		);

		/** @type {Stage} */
		const stage = {
			gpu,
			canvas,
			encoder: /** @type {any} */ (null),
			set: (values) => pass?.set(values),
			bind: (textures) => pass?.bind(textures),
			keep(made) {
				if (kept) kept.push(made);
				else made.destroy();
				return made;
			},
			still,
			ratio: pixelRatio(scale),
		};
		const samples = antialias ? SAMPLES : 1;
		const pass = options.shader
			? stage.keep(await createPass(gpu, { code: options.shader, uniforms: { res: 'vec2f', ...options.uniforms }, textures: options.textures, samples, depth: depth ? 'ignore' : undefined }))
			: null;
		if (!kept) return;
		const cleanup = await options.setup?.(stage);
		if (typeof cleanup === 'function') {
			if (kept) undo.push(cleanup);
			else cleanup();
		}
		if (!kept) return;
		if (cleanup === false) return giveUp();

		let configured = false;
		/** The multisampled picture an `antialias` stage draws into. */
		/** @type {GPUTexture | null} */
		let smooth = null;
		/** The depth buffer of a `depth` stage. */
		/** @type {GPUTexture | null} */
		let deep = null;
		undo.push(() => {
			smooth?.destroy();
			deep?.destroy();
		});

		/**
		 * Something to draw into, the size of the canvas.
		 *
		 * @param {GPUTextureFormat} format What it is kept in.
		 * @param {GPUTexture | null} last The one it takes the place of.
		 * @returns {GPUTexture} The new one.
		 */
		const target = (format, last) => {
			last?.destroy();
			return gpu.device.createTexture({ size: [canvas.width, canvas.height], format, sampleCount: samples, usage: GPUTextureUsage.RENDER_ATTACHMENT });
		};

		/** Sizes the canvas to the element, at the capped pixel ratio (lowered while frames run slow). */
		const size = () => {
			// an export lets go of its effects at the end, one that has given up meanwhile too
			if (!kept) return;
			// held for an export, it draws at the export's resolution (its share of it, for an effect drawn at a lower one)
			const ratio = exportRatio ? exportRatio * scale : pixelRatio(scale) * quality.share();
			const width = Math.max(1, Math.round(el.clientWidth * ratio));
			const height = Math.max(1, Math.round(el.clientHeight * ratio));
			if (running && !ownSize && ratio === stage.ratio && width === canvas.width && height === canvas.height) return;
			stage.ratio = ratio;
			canvas.width = width;
			canvas.height = height;
			stage.set({ res: [width, height] });
			if (antialias) smooth = target(gpu.format, smooth);
			if (depth) deep = target(DEPTH, deep);
			options.resize?.(stage);
			// a resized canvas is blank until it is drawn: put its frame back before the page is shown
			if (still || configured) redraw();
		};

		/**
		 * Draws the frame.
		 *
		 * @param {number} now The time, ms.
		 * @param {number} dt Seconds since the last drawn frame.
		 */
		const draw = (now, dt) => {
			// only now, with a frame to show: an opaque canvas would hide the still
			if (!configured) context.configure({ device: gpu.device, format: gpu.format, alphaMode: alpha ? 'premultiplied' : 'opaque' });
			configured = true;
			try {
				gpu.run((encoder) => {
					stage.encoder = encoder;
					options.update?.(stage, now, dt);
					options.frame?.(stage, now, dt);
					const shown = context.getCurrentTexture().createView();
					const into = onto(encoder, smooth?.createView() ?? shown, { resolve: smooth ? shown : undefined, depth: deep?.createView() });
					pass?.draw(into);
					options.after?.(stage, now, dt, into);
					into.end();
				});
			} catch (error) {
				// one effect that can't draw must not stop the loop for the others
				console.warn('[effects-astro]', error);
				return giveUp();
			}
			fresh = true;
			queueMicrotask(() => (fresh = false));
		};

		size();
		running = { draw, size, end };
		repaintWith(canvas, () => fresh || redraw());
		const resizer = new ResizeObserver(size);
		resizer.observe(el);
		undo.push(() => resizer.disconnect());
		if (still) redraw();
		// a picture set still has no frames of its own, but an export can hold it; prefers-reduced-motion keeps the rest out
		if (!still || options.still)
			undo.push(
				animate(el, render, {
					idle: still,
					hold(on, ratio) {
						exportRatio = on ? ratio : 0;
						size();
					},
				}),
			);
	};

	/** Starts, and gives way to the still if it can't. An export waits for it (`track`). */
	const begin = () => {
		track(
			start().catch((error) => {
				if (stopped) return;
				console.warn('[effects-astro]', error);
				giveUp();
			}),
		);
	};

	/** Stops the effect, whether or not it has started. */
	const stop = () => {
		stopped = true;
		end();
	};

	begin();
	return { stage: { canvas, still, redraw }, stop };
}
