/**
 * @module @arraypress/effects-astro/pixel-horizon
 *
 * A flat colour filling one side of the element and breaking up into
 * square blocks toward the other: solid near its `side`, then a band where
 * blocks show with a falling chance, then nothing. The frontier sways
 * slowly and wanders along its length, and each block in the band rolls
 * its chance again on its own clock, so blocks wink on and off a few at a
 * time. The blocks deepen from the `edge` colour at the frontier to the
 * `fill` colour on the solid side, blended in Oklab.
 *
 * Each block is one pixel of a small canvas, scaled up with square
 * pixels, so the work is done once a block. Every clock is in seconds and
 * nothing is kept between frames; the same blocks are worked out in plain
 * JavaScript (`horizonBlocks`), block for block.
 *
 * Clear where there are no blocks (or the `background` colour), so it lays
 * over any ground. A `quiet` area clears the blocks behind copy. Without
 * WebGPU nothing is drawn; with prefers-reduced-motion it is one still frame.
 */

import { createStage } from './stage.js';
import { dotCanvas } from './dot-canvas.js';
import { WGSL_GRADIENT_NOISE, WGSL_HASH33, WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, toOklab, toHex } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { gnoise, hash33 } from './hash-noise.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {'bottom' | 'left' | 'top' | 'right'} HorizonSide
 *
 * @typedef {object} PixelHorizonConfig
 * @property {string[]} [colors] Two CSS hex colours: the solid `fill` and the `edge` colour the blocks fade to at the frontier (one colour for both). Default an acid green.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`: its last and first colours.
 * @property {string} [background] A CSS hex colour to fill behind the blocks; none leaves the canvas clear there.
 * @property {HorizonSide} [side='bottom'] Which side the colour fills from.
 * @property {number} [block=14] A block's side, in CSS px (rounded to whole screen pixels).
 * @property {number} [level=0.3] Where the frontier's middle sits, a share of the way from the `side` across.
 * @property {number} [spread=0.3] How deep the broken band is, a share of the way across.
 * @property {number} [sway=0.06] How far the frontier swings, a share of the way across.
 * @property {number} [wander=0.08] How far the frontier wanders along its length, a share of the way across.
 * @property {number} [rate=0.6] How often a block in the band rolls again, times a second.
 * @property {number} [seed=0] Which random blocks, so two cards differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area kept empty: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The sides, in the order the shader numbers them. */
export const HORIZON_SIDES = /** @type {const} */ (['bottom', 'left', 'top', 'right']);

/** The settings' defaults, shared by the shader and `horizonBlocks`. */
export const HORIZON_DEFAULTS = {
	side: /** @type {HorizonSide} */ ('bottom'),
	block: 14,
	level: 0.3,
	spread: 0.3,
	sway: 0.06,
	wander: 0.08,
	rate: 0.6,
	seed: 0,
};

/** The default colours: an acid green. */
const ACID = ['#1aff00', '#1aff00'];

/**
 * The settings, filled with the defaults, with the side's number.
 *
 * @param {PixelHorizonConfig} config The settings.
 * @returns {typeof HORIZON_DEFAULTS & { sideIndex: number }} The settings.
 */
function horizonSettings(config) {
	const o = { ...HORIZON_DEFAULTS, ...config };
	return { ...o, sideIndex: Math.max(0, HORIZON_SIDES.indexOf(o.side)) };
}

/**
 * One frame block for block, as the shader draws it on a target exactly
 * `cols` by `rows` blocks: each block's chance (0 beyond the band, 1 on
 * the solid side) and whether it shows.
 *
 * @param {PixelHorizonConfig} config The settings (the same as the shader's).
 * @param {number} cols Blocks across.
 * @param {number} rows Blocks down.
 * @param {number} [time=0] Seconds, as the shader's clock (already at its speed).
 * @returns {{ chance: number, lit: boolean }[][]} Each row's blocks.
 */
export function horizonBlocks(config, cols, rows, time = 0) {
	const o = horizonSettings(config);
	const [qx, qy, radius, depth] = quietUniform(config.quiet, cols / rows);
	const smooth = (/** @type {number} */ e0, /** @type {number} */ e1, /** @type {number} */ x) => {
		const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
		return t * t * (3 - 2 * t);
	};
	return Array.from({ length: rows }, (_, r) =>
		Array.from({ length: cols }, (_, k) => {
			const fx = (k + 0.5) / cols;
			const fy = (r + 0.5) / rows;
			const s = o.sideIndex;
			const across = s === 0 ? 1 - fy : s === 1 ? fx : s === 2 ? fy : 1 - fx;
			const along = s === 0 || s === 2 ? fx : fy;
			const front = o.level + o.sway * Math.sin(2 * Math.PI * time * 0.05 + o.seed) + o.wander * (gnoise(along * 2.5 + o.seed, time * 0.08) - 0.5) * 2;
			const chance = Math.min(1, Math.max(0, (front + 0.5 * o.spread - across) / Math.max(o.spread, 0.001)));
			const h = hash33(k, r, o.seed);
			const tick = Math.floor(time * o.rate * (0.6 + 0.8 * h[0]) + h[1] * 11);
			const roll = hash33(k + tick * 0.618, r + tick * 0.618, o.seed + 2)[0];
			let lit = chance >= roll && chance >= 0.001;
			if (radius > 0) {
				const qd = Math.hypot((fx - 0.5) * (cols / rows) - qx, 0.5 - fy - qy);
				if (1 - depth + depth * smooth(radius * 0.06, radius, qd) < 0.5) lit = false;
			}
			return { chance, lit };
		}),
	);
}

/**
 * The two colours as the shader takes them.
 *
 * @param {PixelHorizonConfig} config The settings.
 * @returns {[string, string]} The fill colour and the edge's.
 */
export function horizonColors(config) {
	if (config.colors?.length) return [config.colors[0], config.colors[1] ?? config.colors[0]];
	const colors = pickColors(config, ACID);
	return [colors[colors.length - 1], colors[0]];
}

/**
 * A CSS `background` that stands in for the horizon before the shader
 * starts and without WebGPU: the solid colour up to the frontier, a
 * two-block checker along it, and the quiet area left to the ground.
 *
 * @param {PixelHorizonConfig} config The settings (`colors`/`palette`, `background`, `side`, `block`, `level`, `spread`, `quiet`).
 * @returns {string} The CSS background.
 */
export function horizonStill(config) {
	const o = horizonSettings(config);
	const [fill] = horizonColors(config).map((c) => toHex(parseColor(c)));
	const ground = config.background ?? '#000000';
	const b = Math.max(2, o.block);
	const solid = Math.round(Math.max(0, o.level - 0.25 * o.spread) * 100);
	const side = ['top', 'right', 'bottom', 'left'][o.sideIndex];
	// Where the checker row sits: the frontier, measured the way background-position runs.
	const at = o.sideIndex === 0 || o.sideIndex === 1 ? 100 - solid : solid;
	const pos = o.sideIndex % 2 === 0 ? `0 ${at}%` : `${at}% 0`;
	const size = `${b * 2}px ${b * 2}px`;
	const repeat = o.sideIndex % 2 === 0 ? 'repeat-x' : 'repeat-y';
	const pc = (/** @type {number} */ n) => `${Math.round(n * 100)}%`;
	const quiet = config.quiet;
	const r = pc((quiet?.radius ?? 0.8) * 0.55);
	return [
		quiet ? `radial-gradient(${r} ${r} at ${pc(quiet.x ?? 0.5)} ${pc(quiet.y ?? 0.5)}, ${ground} 55%, transparent 100%)` : '',
		`repeating-conic-gradient(${fill} 0 25%, transparent 0 50%) ${pos} / ${size} ${repeat}`,
		`linear-gradient(to ${side}, ${fill} ${solid}%, transparent ${solid}%)`,
		ground,
	]
		.filter(Boolean)
		.join(', ');
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	/** The element in blocks, which may end part of the way through one. */
	size: 'vec2f',
	/** Seconds, at the effect's speed. */
	time: 'f32',
	/** Which side the colour fills from, its place in HORIZON_SIDES. */
	side: 'f32',
	/** Where the frontier's middle sits, a share of the way across. */
	level: 'f32',
	/** How deep the broken band is, a share of the way across. */
	spread: 'f32',
	/** How far the frontier swings, a share of the way across. */
	sway: 'f32',
	/** How far it wanders along its length, a share of the way across. */
	wander: 'f32',
	/** How often a block in the band rolls again, times a second. */
	rate: 'f32',
	/** Which random blocks. */
	seed: 'f32',
	/** The solid colour, Oklab. */
	fill: 'vec3f',
	/** The colour the blocks fade to at the frontier, Oklab. */
	edge: 'vec3f',
	/** The ground behind the blocks, sRGB and its opacity; all 0 for none. */
	bg: 'vec4f',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader, run once a block: its chance by where it is, and its roll. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_GRADIENT_NOISE}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// One pixel a block, counted from the top left.
	let cell = floor(pos.xy);
	let f = (cell + 0.5) / u.size;
	// across: 0 at the side the colour fills from, 1 at the far one; along: 0–1 down the frontier.
	let across = select(select(select(1.0 - f.x, f.y, u.side < 2.5), f.x, u.side < 1.5), 1.0 - f.y, u.side < 0.5);
	let along = select(f.y, f.x, u.side < 0.5 || (u.side > 1.5 && u.side < 2.5));
	let t = u.time;
	let front = u.level + u.sway * sin(6.2831853 * t * 0.05 + u.seed) + u.wander * (gnoise(vec2f(along * 2.5 + u.seed, t * 0.08)) - 0.5) * 2.0;
	let chance = clamp((front + 0.5 * u.spread - across) / max(u.spread, 0.001), 0.0, 1.0);

	let h = hash33(vec3f(cell, u.seed));
	let tick = floor(t * u.rate * (0.6 + 0.8 * h.x) + h.y * 11.0);
	let roll = hash33(vec3f(cell + tick * 0.618, u.seed + 2.0)).x;
	var lit = step(roll, chance) * step(0.001, chance);

	let q = vec2f(f.x - 0.5, 0.5 - f.y) * vec2f(u.size.x / u.size.y, 1.0);
	lit *= step(0.5, mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet)));

	let col = fromOklab(mix(u.edge, u.fill, smoothstep(0.0, 1.0, chance)));
	return vec4f(col * lit + u.bg.rgb * u.bg.a * (1.0 - lit), lit + u.bg.a * (1.0 - lit));
}
`;

/**
 * Starts the horizon on an element: a canvas inside it (its first), one
 * pixel a block, scaled up to cover it with square pixels.
 *
 * @param {HTMLElement} el The element.
 * @param {PixelHorizonConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function pixelHorizon(el, config) {
	const o = horizonSettings(config);
	const speed = config.speed ?? 1;
	/** A CSS colour in Oklab. */
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	let [fill, edge] = horizonColors(config).map(lab);
	const blocks = dotCanvas(el, Math.max(1, o.block));
	const start = frameNow();
	const canvas = el.querySelector('canvas');

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		still: speed <= 0,
		// One pixel a block already: never lower it further.
		adaptive: false,
		scale: blocks.scale,
		ownSize: true,
		setup({ set }) {
			set({
				side: o.sideIndex,
				level: o.level,
				spread: o.spread,
				sway: o.sway,
				wander: o.wander,
				rate: o.rate,
				seed: o.seed,
				bg: config.background ? [...parseColor(config.background), 1] : [0, 0, 0, 0],
			});
		},
		resize({ canvas, set }) {
			const [w, h] = blocks.fit(canvas);
			set({ size: [w, h], quiet: quietUniform(config.quiet, w / h) });
		},
		frame({ set }, now) {
			set({ time: ((now - start) / 1000) * Math.max(0, speed), fill, edge });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		[fill, edge] = horizonColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		blocks.clear(canvas);
	};
}
