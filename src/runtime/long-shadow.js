/**
 * @module @arraypress/effects-astro/long-shadow
 *
 * A flat shape and the long flat shadow it throws, swinging slowly from one
 * side to the other as the sun goes over: a logo on a plain ground, the way
 * flat design drew them, with the day passing. The shadow is one colour with
 * a clean edge, and runs off the canvas.
 *
 * It is found at each pixel by looking back towards the sun through the
 * shape's distance field: if the shape is in the way, the pixel is in shadow.
 * The steps are as long as the field says is safe, so a long shadow costs no
 * more than a short one and its edges are true at any angle.
 *
 * One cycle (`loop` seconds, repeating exactly) is there and back, and it
 * starts at `angle`, so a still of that angle can stand in for it and nothing
 * jumps when it starts. The angle is here in plain JavaScript too
 * (`shadowAngleAt`).
 *
 * The shape can be drawn by the effect (`color`), or already be on the page
 * over the canvas (`color: null`), crisp, with `box` naming the element whose
 * square it fills. Opaque. With prefers-reduced-motion (or `speed: 0`) one
 * still frame. Without WebGPU nothing is drawn.
 */

import { createStage } from './stage.js';
import { gpuBytes } from './texture.js';
import { drawShape, distanceField } from './shape.js';
import { parseColor } from './color.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

/**
 * @typedef {object} LongShadowConfig
 * @property {string} mark The shape: an image (an SVG logo, a PNG), solid where it is opaque.
 * @property {string} [background='#1f6f3b'] The ground's colour.
 * @property {string} [shadow='#185a2f'] The shadow's.
 * @property {string | null} [color='#ffffff'] The shape's; null when the shape is on the page already, over the canvas.
 * @property {number} [size=0.6] The shape's square, a share of the canvas's shorter side.
 * @property {string} [box] An element inside (a CSS selector) whose box is the shape's square, instead of `size`.
 * @property {number} [angle=45] Where the shadow points when it starts, in degrees: 0 right, 90 straight down.
 * @property {[number, number]} [swing=[20, 160]] How far it goes each way, in degrees.
 * @property {number} [length=0] How long the shadow is, in squares of the shape; 0 for off the canvas.
 * @property {string} [readout] An element inside (a CSS selector) that is told the angle as it changes ("45°").
 * @property {number} [loop=18] Seconds there and back.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 */

/** The settings' defaults. */
export const SHADOW_DEFAULTS = {
	background: '#1f6f3b',
	shadow: '#185a2f',
	color: /** @type {string | null} */ ('#ffffff'),
	size: 0.6,
	angle: 45,
	swing: /** @type {[number, number]} */ ([20, 160]),
	length: 0,
	loop: 18,
	speed: 1,
};

/** The field's texture, pixels a side: the shape's square with `PAD` round it. */
const FIELD = 1024;
/** Room round the shape in the field, a share of the texture on each side. */
const PAD = 0.06;
/** How far from an edge the field still tells distance, in its pixels. */
const SPREAD = 40;
/** Longer than any canvas is across, in squares of the shape. */
const FOREVER = 40;

/**
 * Where the shadow points at a time.
 *
 * @param {Partial<LongShadowConfig>} config The settings.
 * @param {number} t Seconds (already at its speed).
 * @returns {number} Degrees: 0 right, 90 straight down.
 */
export function shadowAngleAt(config, t) {
	const o = { ...SHADOW_DEFAULTS, ...config };
	const [lo, hi] = o.swing[0] <= o.swing[1] ? o.swing : [o.swing[1], o.swing[0]];
	const middle = (lo + hi) / 2;
	const reach = (hi - lo) / 2;
	if (reach === 0) return middle;
	// it slows at each end, and starts where `angle` is, on the way up
	const start = -Math.acos(Math.min(1, Math.max(-1, (o.angle - middle) / reach)));
	return middle + reach * Math.cos((t / Math.max(0.5, o.loop)) * Math.PI * 2 + start);
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	square: 'vec4f', // the shape's square: its top left corner and its size, pixels
	sun: 'vec2f', // towards the sun, a unit vector, y down
	reach: 'f32', // how long the shadow is, pixels
	shape: 'vec4f', // the shape's colour; `w` 0 when it isn't drawn here
	ground: 'vec3f',
	shade: 'vec3f',
};

/** The fragment shader: a walk from the pixel towards the sun through the shape's distance field. */
const SHADER = `
const PAD = ${PAD};
const SPREAD = ${(SPREAD / FIELD).toFixed(6)}; // of the field's side

/** How far a point is from the shape, in pixels (inside is negative). Off the field: at least as far as its edge. */
fn away(p: vec2f) -> f32 {
	let side = u.square.zw / (1.0 - 2.0 * PAD);
	let at = (p - u.square.xy) / side + PAD;
	let held = clamp(at, vec2f(0.0), vec2f(1.0));
	let d = (0.5 - textureSampleLevel(field, fieldSampler, held, 0.0).r) * 2.0 * SPREAD;
	return (d + length(at - held)) * side.x;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let p = pos.xy;
	let here = away(p);
	var near = here;
	var gone = 0.0;
	for (var i = 0; i < 96; i++) {
		if (near < -0.5 || gone > u.reach) { break; }
		let d = away(p + u.sun * gone);
		near = min(near, d);
		gone += max(d, 0.75);
	}
	// half a pixel either side of the edge is its smoothing
	var col = mix(u.ground, u.shade, clamp(0.5 - near, 0.0, 1.0));
	col = mix(col, u.shape.rgb, clamp(0.5 - here, 0.0, 1.0) * u.shape.w);
	return vec4f(col, 1.0);
}
`;

/**
 * A CSS `background` that stands in before it starts and without WebGPU: the ground.
 *
 * @param {Partial<LongShadowConfig>} [config] The settings.
 * @returns {string} The CSS background.
 */
export const shadowStill = (config = {}) => config.background ?? SHADOW_DEFAULTS.background;

/**
 * Starts the shadow on an element: a canvas inside it (its first), the shape loaded.
 *
 * @param {HTMLElement} el The element.
 * @param {LongShadowConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function longShadow(el, config) {
	const o = { ...SHADOW_DEFAULTS, ...config };
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	const readout = /** @type {HTMLElement | null} */ (o.readout ? el.querySelector(o.readout) : null);
	const said = readout?.textContent ?? '';
	/** The shape's distance field: made once, whatever happens to the device. */
	/** @type {Promise<Uint8Array> | null} */
	let field = null;

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { field: 'linear' },
		alpha: true,
		still: frozen,
		async setup({ gpu, set, bind, keep }) {
			set({ ground: parseColor(o.background), shade: parseColor(o.shadow), shape: [...parseColor(o.color ?? '#000000'), o.color === null ? 0 : 1] });
			const bytes = await (field ??= drawShape({ src: o.mark, padding: PAD }, FIELD, FIELD).then((mask) => distanceField(mask, SPREAD)));
			const texture = keep(gpuBytes(gpu, { channels: 1 }));
			texture.write(bytes, FIELD, FIELD);
			bind({ field: texture.view });
		},
		resize({ set, canvas }) {
			const square = squareOf(el, canvas, o);
			set({ square, reach: (o.length > 0 ? o.length : FOREVER) * square[2] });
		},
		frame({ set }, now) {
			const degrees = shadowAngleAt(o, frozen ? 0 : ((now - start) / 1000) * Math.max(0, o.speed));
			const a = (degrees * Math.PI) / 180;
			set({ sun: [-Math.cos(a), -Math.sin(a)] });
			const text = `${Math.round(degrees)}°`;
			if (readout && readout.textContent !== text) readout.textContent = text;
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (readout) readout.dataset.effectText = said; // and reads its angle again each frame; a plain SVG takes the still's
	if (!frozen) el.dataset.effectCycle = String(Math.max(0.5, o.loop) / o.speed);
	return () => {
		delete el.dataset.effectCycle;
		if (readout) {
			readout.textContent = said;
			delete readout.dataset.effectText;
		}
		stop();
	};
}

/**
 * Where the shape's square is on the canvas: where the `box` element is, or in the middle at `size`.
 *
 * @param {HTMLElement} el The effect's element.
 * @param {HTMLCanvasElement} canvas Its canvas.
 * @param {{ size: number, box?: string }} o The settings.
 * @returns {[number, number, number, number]} Its left, top, width and height, in the canvas's pixels.
 */
function squareOf(el, canvas, o) {
	const box = o.box ? el.querySelector(o.box)?.getBoundingClientRect() : undefined;
	if (!box?.width) {
		const side = Math.min(canvas.width, canvas.height) * o.size;
		return [(canvas.width - side) / 2, (canvas.height - side) / 2, side, side];
	}
	// both as they are on the screen, so a card that is scaled or lifted still lines up
	const all = canvas.getBoundingClientRect();
	const k = canvas.width / all.width;
	return [(box.left - all.left) * k, (box.top - all.top) * k, box.width * k, box.height * k];
}
