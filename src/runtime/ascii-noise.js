/**
 * @module @arraypress/effects-astro/ascii-noise
 *
 * A field of slow noise drawn as a grid of monospace characters: each cell
 * samples a five-octave gradient noise (quintic fade, a domain warp) at its
 * centre, the value is pushed hard toward empty or full (`contrast`) and
 * picks a character from a ramp, quietest first, so the field reads as
 * soft-edged blobs of type drifting and morphing across the frame. The
 * quiet cells take one colour and the loud ones another, blended in Oklab.
 *
 * Two clocks, both in seconds: the sample window pans (`drift`) and the
 * shapes morph (`evolve`); the warp drifts on its own, more slowly. The
 * same field is here in plain JavaScript (`noiseField`, `asciiCells`), so a
 * page can lay its first frame as text before the shader starts, and the
 * two agree.
 *
 * Clear where the cells are empty (or the `background` colour), so it lays
 * over any ground. A `quiet` area thins the type behind copy. Without
 * WebGPU nothing is drawn; with prefers-reduced-motion it is one still frame.
 *
 * After `ascii_noise_bg`, a Processing sketch shared with the owner
 * (2026-11-20): the noise, the warp, the tunings and the ramps are its;
 * here it runs on the GPU, by the second rather than by the frame, with
 * the width as its unit so a tall card and a wide hero sample alike, and
 * its lattice hash is Dave Hoskins' Hash without Sine (MIT, © 2014 David
 * Hoskins), which keeps the GPU and `asciiCells` in step.
 */

import { createStage } from './stage.js';
import { WGSL_GLYPHS, gpuGlyphs, GLYPH_SETS } from './glyphs.js';
import { WGSL_GRADIENT_NOISE, WGSL_NOISE_FIELD, WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { noiseField } from './hash-noise.js';
import { pickColors } from './palettes.js';

/** The warped field (./hash-noise.js), as 0.10.0 exported it from here. */
export { noiseField };

/**
 * @typedef {object} AsciiNoiseConfig
 * @property {string[]} [colors] Two CSS hex colours: the quietest cells' and the loudest's. Default a dim grey and white.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`: its first and last colours.
 * @property {string} [background] A CSS hex colour to fill behind the type; none leaves the canvas clear there.
 * @property {string} [glyphs='ascii'] A ramp (`ascii`, `shade`, `digits`, `rise`, `quads`, `bars`, `arrows`,
 *   `letters`, `dense`; or a set of GLYPH_SETS) or the characters themselves, quietest first.
 * @property {number} [cell=14] A character cell's height in CSS px.
 * @property {number} [cols] Cells across instead, whatever the width (overrides `cell`).
 * @property {number} [aspect=0.6] A cell's width over its height.
 * @property {number} [scale=2.45] How many noise features span the width (higher is busier).
 * @property {number} [contrast=6] How hard the edges are: higher pushes cells to empty or full.
 * @property {number} [brightness=-0.1] Shifts the whole field; lower leaves more cells empty.
 * @property {[number, number]} [drift=[0.036, 0.012]] How fast the sample window pans, widths a second, x and y.
 * @property {number} [evolve=0.24] How fast the shapes morph.
 * @property {[number, number]} [offset=[0, 0]] Where the sample window starts, so two cards differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area kept quiet: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 * @property {string} [font] The font family the glyphs are drawn in (a monospace stack by default); it is loaded first.
 */

/** The ramps, each quietest first. A ramp starting with a space leaves quiet cells empty. */
export const NOISE_RAMPS = {
	/** Punctuation building to `@`. */
	ascii: ' `^",:;!+*#%@',
	/** Shade blocks, never empty: the whole frame is type. */
	shade: '░▒▓█',
	/** Numerals, 1 to 9. */
	digits: ' 123456789',
	/** Blocks rising from the baseline. */
	rise: ' ▁▂▃▄▅▆▇█',
	/** Quadrant blocks, from one corner to all four. */
	quads: ' ▖▗▘▝▚▞▛▙▜▟█',
	/** Bars filling from the left. */
	bars: ' ▏▎▍▌▋▊▉█',
	/** Arrows (the font must have them). */
	arrows: ' ↑↗→↘↓↙←↖↕',
	/** Letters, light to heavy. */
	letters: ' iljtfrvxzcknyuUHPAOEGQDBMWR',
	/** The long classic ramp. */
	dense: " .'`^,:;I}{1)(|OZbkhao*#MW&8%B@$",
};

/** The settings' defaults, shared by the shader and `asciiCells`. */
export const NOISE_DEFAULTS = {
	glyphs: 'ascii',
	scale: 2.45,
	contrast: 6,
	brightness: -0.1,
	drift: /** @type {[number, number]} */ ([0.036, 0.012]),
	evolve: 0.24,
	aspect: 0.6,
};

/** The default colours: a dim grey for the quiet cells, white for the loud. */
const GREY = ['#3a3a3a', '#ffffff'];

/**
 * A ramp's characters.
 *
 * @param {string} [glyphs] A ramp's name (NOISE_RAMPS, then GLYPH_SETS) or the characters.
 * @returns {string[]} The characters, quietest first (at least two).
 */
export function rampOf(glyphs = NOISE_DEFAULTS.glyphs) {
	const chars = [
		...(NOISE_RAMPS[/** @type {keyof typeof NOISE_RAMPS} */ (glyphs)] ??
			GLYPH_SETS[/** @type {keyof typeof GLYPH_SETS} */ (glyphs)] ??
			glyphs),
	];
	return chars.length > 1 ? chars : [...NOISE_RAMPS.ascii];
}

/**
 * One frame as ramp indices: what the shader draws, cell for cell, on a
 * target exactly `cols` by `rows` cells.
 *
 * @param {AsciiNoiseConfig} config The settings (the same as the shader's).
 * @param {number} cols Cells across.
 * @param {number} rows Cells down.
 * @param {number} [time=0] Seconds, as the shader's clock (already at its speed).
 * @returns {number[][]} Each row's indices into `rampOf(config.glyphs)`.
 */
export function asciiCells(config, cols, rows, time = 0) {
	const { scale, contrast, brightness, drift, evolve, aspect } = { ...NOISE_DEFAULTS, ...config };
	const n = rampOf(config.glyphs).length;
	const [ox, oy] = config.offset ?? [0, 0];
	// a cell is 1 wide and 1 / aspect tall; the quiet area is measured as the shader measures it
	const height = rows / aspect;
	const [qx, qy, radius, depth] = quietUniform(config.quiet, cols / height);
	const smooth = (/** @type {number} */ e0, /** @type {number} */ e1, /** @type {number} */ x) => {
		const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
		return t * t * (3 - 2 * t);
	};
	return Array.from({ length: rows }, (_, r) =>
		Array.from({ length: cols }, (_, c) => {
			const cx = c + 0.5;
			const cy = (r + 0.5) / aspect;
			let v = noiseField((cx / cols) * scale + ox + drift[0] * time, (cy / cols) * scale + oy + drift[1] * time, evolve * time, time);
			v = Math.min(1, Math.max(0, (v - 0.5) * contrast + 0.5 + brightness));
			if (radius > 0) {
				const d = Math.hypot((cx - cols / 2) / height - qx, (height / 2 - cy) / height - qy);
				v *= 1 - depth + depth * smooth(radius * 0.06, radius, d);
			}
			return Math.min(Math.floor(v * n), n - 1);
		}),
	);
}

/**
 * The two colours as the shader takes them.
 *
 * @param {AsciiNoiseConfig} config The settings.
 * @returns {[string, string]} The quietest cells' colour and the loudest's.
 */
export function noiseColors(config) {
	const colors = pickColors(config, GREY);
	return [colors[0], colors[colors.length - 1]];
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** A character cell, canvas px. */
	cell: 'vec2f',
	/** How many glyphs the ramp holds. */
	count: 'f32',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Noise features across the width. */
	scale: 'f32',
	/** How hard the edges are. */
	contrast: 'f32',
	/** Shifts the whole field. */
	brightness: 'f32',
	/** How fast the sample window pans, widths a second. */
	drift: 'vec2f',
	/** How fast the shapes morph. */
	evolve: 'f32',
	/** Where the sample window starts. */
	offset: 'vec2f',
	/** The quietest cells' colour, Oklab. */
	lo: 'vec3f',
	/** The loudest's, Oklab. */
	hi: 'vec3f',
	/** The ground behind the type, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: the field at the middle of a pixel's cell, and the character that stands for it. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_GLYPHS}
${WGSL_GRADIENT_NOISE}
${WGSL_NOISE_FIELD}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Cells counted from the top left, as the text still lays them.
	let px = pos.xy;
	let cell = floor(px / u.cell);
	let centre = (cell + 0.5) * u.cell;
	// The field in widths, so its features keep their size whatever the shape.
	let p = (centre / u.res.x) * u.scale + u.offset + u.drift * u.time;
	var v = noiseField(p, u.evolve * u.time, u.time);
	v = clamp((v - 0.5) * u.contrast + 0.5 + u.brightness, 0.0, 1.0);
	let q = vec2f(centre.x - 0.5 * u.res.x, 0.5 * u.res.y - centre.y) / u.res.y;
	v *= mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	let last = u.count - 1.0;
	let index = min(floor(v * u.count), last);
	let k = index / last;
	let a = glyph(fract(px / u.cell), k, u.count);
	let col = fromOklab(mix(u.lo, u.hi, k));
	return vec4f(col * a + u.bg.rgb * u.bg.a * (1.0 - a), a + u.bg.a * (1.0 - a));
}
`;

/**
 * Starts the noise on an element: a canvas inside it (its first), filling
 * it. With a `font`, the font is loaded before the glyphs are drawn.
 *
 * @param {HTMLElement} el The element.
 * @param {AsciiNoiseConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function asciiNoise(el, config) {
	const o = { ...NOISE_DEFAULTS, ...config };
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [lo, hi] = noiseColors(config).map(lab);
	const start = frameNow();

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { glyphs: 'linear' },
		still: speed <= 0,
		async setup({ gpu, set, bind, keep }) {
			const strip = keep(await gpuGlyphs(gpu, rampOf(config.glyphs).join(''), { font: config.font, aspect: o.aspect }));
			bind({ glyphs: strip.view });
			set({
				count: strip.count,
				scale: o.scale,
				contrast: o.contrast,
				brightness: o.brightness,
				drift: o.drift,
				evolve: o.evolve,
				offset: config.offset ?? [0, 0],
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ set, canvas, ratio }) {
			const w = config.cols ? canvas.width / config.cols : (config.cell ?? 14) * ratio * o.aspect;
			set({ cell: [w, w / o.aspect], quiet: quietUniform(config.quiet, canvas.width / canvas.height) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), lo, hi });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[lo, hi] = noiseColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
