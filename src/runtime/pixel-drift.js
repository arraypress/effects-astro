/**
 * @module @arraypress/effects-astro/pixel-drift
 *
 * A photo that won't stay resolved: patches of it break into square blocks,
 * big ones splitting into smaller and smaller ones until the picture is
 * sharp again, and the patches drift across it. In two colours by default,
 * the photo's dark and its light, or in its own.
 *
 * The blocks are a grid that halves, and halves again: each block asks how
 * broken the picture is where it stands and either holds, in one colour, or
 * splits into four. So they meet edge to edge, whatever their sizes, as they
 * do when a picture is still loading. Broken blocks slide a little and show
 * the wrong part of the picture, and each flickers in its own time.
 *
 * One cycle (`loop` seconds) repeats exactly. Transparent until the photo has
 * loaded (the element's own still shows), then opaque; with
 * prefers-reduced-motion (or `speed: 0`) one still frame. Without WebGPU
 * nothing is drawn.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { gpuImage } from './texture.js';
import { WGSL_COVER, WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

/**
 * @typedef {object} PixelDriftConfig
 * @property {string} src The photo (same origin, or served for CORS).
 * @property {[string, string] | null} [colors=['#03080b', '#58c2d6']] The two colours: what its black becomes, and its white. Null for
 *   the photo's own colours.
 * @property {number} [blocks=8] The biggest blocks across the width, 2–40.
 * @property {number} [splits=3] How many times a block can split before the picture is sharp, 1–6.
 * @property {number} [amount=0.45] How much of the picture is broken at once, 0–1.
 * @property {number} [slide=0.05] How far a broken block slides, a share of the width; 0 for none.
 * @property {number} [flicker=0.3] How much the blocks flicker, 0–1.
 * @property {number} [loop=16] Seconds until it repeats.
 * @property {number} [seed=0] Which patches break, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults. */
export const DRIFT_DEFAULTS = {
	colors: /** @type {[string, string] | null} */ (['#03080b', '#58c2d6']),
	blocks: 8,
	splits: 3,
	amount: 0.45,
	slide: 0.05,
	flicker: 0.3,
	loop: 16,
	seed: 0,
	speed: 1,
};

/** The most times a block can split. */
const MOST = 6;

/**
 * The sizes of the blocks, biggest first, each half the one before.
 *
 * @param {Partial<PixelDriftConfig>} [config] The settings.
 * @returns {number[]} Each as a share of the canvas's width.
 */
export function blockSizes(config = {}) {
	const o = { ...DRIFT_DEFAULTS, ...config };
	const across = Math.min(40, Math.max(2, o.blocks));
	const splits = Math.min(MOST, Math.max(1, Math.round(o.splits)));
	return Array.from({ length: splits }, (_, i) => 1 / (across * 2 ** i));
}

/**
 * How broken the picture is at a place and a time, before each block's own chance: three slow waves crossing it, each
 * going round a whole number of times in a cycle.
 *
 * @param {Partial<PixelDriftConfig>} config The settings.
 * @param {number} x The place, in widths from the left.
 * @param {number} y The place, in widths from the top.
 * @param {number} t Seconds (already at its speed).
 * @returns {number} 0 where it is sharp, 1 where it is in the biggest blocks.
 */
export function brokenAt(config, x, y, t) {
	const o = { ...DRIFT_DEFAULTS, ...config };
	const turn = (t / Math.max(0.5, o.loop)) * Math.PI * 2;
	const s = o.seed * 1.7;
	const waves = Math.sin(x * 4.1 + y * 2.3 + turn + s) + Math.sin(x * -2.7 + y * 4.9 - turn + s * 2.3) + Math.sin(x * 6.3 - y * 3.1 + 2 * turn + s * 3.1);
	return Math.min(1, Math.max(0, Math.min(1, Math.max(0, o.amount)) * 1.5 - 0.35 + waves * 0.27));
}

/** What the shader reads, as `u.name`. Those named after a setting are that setting. */
const UNIFORMS = {
	scale: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	texels: 'f32', // the photo's pixels across the canvas's width
	block: 'f32', // the biggest block, a share of the width
	splits: 'i32',
	amount: 'f32',
	slide: 'f32',
	flicker: 'f32',
	turn: 'f32', // the moment of the cycle, radians
	seed: 'f32',
	duo: 'f32', // 1 in two colours
	dark: 'vec3f', // the two, Oklab
	light: 'vec3f',
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: from the biggest block a pixel is in to the smallest, until one holds. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_HASH33}
${WGSL_QUIET}
${WGSL_COVER}

/** brokenAt */
fn broken(p: vec2f) -> f32 {
	let s = u.seed * 1.7;
	let waves = sin(p.x * 4.1 + p.y * 2.3 + u.turn + s) + sin(p.x * -2.7 + p.y * 4.9 - u.turn + s * 2.3) + sin(p.x * 6.3 - p.y * 3.1 + 2.0 * u.turn + s * 3.1);
	return clamp(u.amount * 1.5 - 0.35 + waves * 0.27, 0.0, 1.0);
}

/** The picture's tone, lifted so a dark portrait reads, in the two colours or its own. */
fn inked(c: vec3f) -> vec3f {
	let grey = pow(clamp(dot(c, vec3f(0.2126, 0.7152, 0.0722)) * 1.25, 0.0, 1.0), 0.72);
	return select(toOklab(c), mix(u.dark, u.light, grey), u.duo > 0.5);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let aspect = u.res.x / u.res.y;
	let p = pos.xy / u.res.x; // in widths
	var col = inked(textureSample(photo, photoSampler, coverUv(pos.xy / u.res, u.scale)).rgb);
	// from the smallest blocks up to the biggest, each laid over what is under it as far as it holds
	for (var i = u.splits - 1; i >= 0; i--) {
		let size = u.block / exp2(f32(i));
		let cell = floor(p / size);
		let centre = (cell + 0.5) * size;
		let h = hash33(vec3f(cell + 7.0, f32(i) * 13.0 + u.seed + 1.0));
		// how broken it must be for a block of this size to hold: the bigger, the more
		let needs = 1.0 - (f32(i) + 1.0) / (f32(u.splits) + 1.0);
		let holds = smoothstep(needs - 0.03, needs + 0.03, broken(centre) + (h.x - 0.5) * 0.34);
		// it slides along, there and back once a cycle, and shows what is there
		let at = vec2f(centre.x + (h.y - 0.5) * 2.0 * u.slide * sin(u.turn + h.z * 6.2832), centre.y * aspect);
		let uv = clamp(coverUv(at, u.scale), vec2f(0.0), vec2f(1.0));
		var face = inked(textureSampleLevel(photo, photoSampler, uv, max(0.0, log2(size * u.texels) - 0.5)).rgb);
		face.x *= 1.0 + u.flicker * 0.3 * sin(u.turn * (2.0 + floor(h.y * 4.0)) + h.x * 6.2832);
		col = mix(col, face, holds);
	}
	let open = quietOpen(vec2f((p.x - 0.5) * aspect, 0.5 - pos.y / u.res.y), u.quiet);
	let out = fromOklab(vec3f(col.x * mix(1.0 - u.quiet.w, 1.0, open), col.yz));
	return vec4f(clamp(out, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * A CSS `background` that stands in before it starts and without WebGPU: the photo.
 *
 * @param {Pick<PixelDriftConfig, 'src'>} config The settings.
 * @returns {string} The CSS background.
 */
export const driftStill = (config) => `center / cover no-repeat url(${JSON.stringify(config.src)})`;

/**
 * Starts the drift on an element: a canvas inside it (its first), the photo loaded.
 *
 * @param {HTMLElement} el The element.
 * @param {PixelDriftConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function pixelDrift(el, config) {
	const o = { ...DRIFT_DEFAULTS, ...config };
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	const sizes = blockSizes(o);
	const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x));
	/** The photo: loaded once, whatever happens to the device. */
	/** @type {Promise<HTMLImageElement> | null} */
	let photo = null;
	let image = { width: 1, height: 1 };

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { photo: 'linear' },
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // blocks that change a few at a time: every other frame is enough
		async setup({ gpu, set, bind, keep }) {
			const [dark, light] = o.colors ?? ['#000000', '#ffffff'];
			set({
				block: sizes[0],
				splits: sizes.length,
				amount: clamp01(o.amount),
				slide: Math.max(0, o.slide),
				flicker: clamp01(o.flicker),
				seed: o.seed % 97,
				duo: o.colors ? 1 : 0,
				dark: toOklab(parseColor(dark)),
				light: toOklab(parseColor(light)),
			});
			const img = await (photo ??= loadImage(o.src));
			image = { width: img.naturalWidth, height: img.naturalHeight };
			bind({ photo: keep(await gpuImage(gpu, img, { mipmap: true })).view });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			const scale = coverScale(image.width / image.height, aspect);
			set({ scale, texels: image.width * scale[0], quiet: quietUniform(o.quiet ?? null, aspect) });
		},
		frame({ set }, now) {
			const t = frozen ? 0 : ((now - start) / 1000) * Math.max(0, o.speed);
			set({ turn: ((t / Math.max(0.5, o.loop)) % 1) * Math.PI * 2 });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(Math.max(0.5, o.loop) / o.speed);
	return () => {
		delete el.dataset.effectCycle;
		stop();
	};
}
