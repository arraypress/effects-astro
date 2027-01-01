/**
 * @module @arraypress/effects-astro/layered-waves
 *
 * Waves cut from coloured paper: sheets laid one over the next from the back
 * to the front, each with a long rolling edge and stripes that follow it, as
 * in a screen print of the sea. Here and there a sun of rings stands behind a
 * sheet. Every sheet slides along at its own pace, and lifts and settles a
 * little, so they pass each other like slow water. A dry speckle of the next
 * colour gathers under some edges, the whole has paper's tooth, and a sheet
 * can throw a soft shadow on the one behind (`shadow`).
 *
 * All flat colour, worked out at each pixel: an edge is as sharp as the
 * screen at any size. Sheets in front are tried first and the first that
 * covers a pixel is the one drawn, so most pixels cost a sheet or two.
 *
 * It repeats exactly every `loop` seconds. The edges are here in plain
 * JavaScript too (`edgeAt`), which is how the still is drawn. Opaque. Without
 * WebGPU nothing is drawn; with prefers-reduced-motion it is one still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { withDefaults } from './settings.js';
import { parseColor, toOklab, toHex } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} LayeredWavesConfig
 * @property {string[]} [colors] Two to six CSS hex colours, dealt along the stripes in turn. Default a print's navy, blue, teal, mint and cream.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [accent] The suns' warm colour. Default coral.
 * @property {number} [sheets=6] Sheets from the top of the canvas to the bottom, 2–12.
 * @property {number} [stripes=3] Stripes on each, 1–5.
 * @property {number} [angle=14] Which way the sheets run, in degrees: 0 level, 14 falling to the right.
 * @property {number} [swell=1] How high the waves roll: 0 straight, 2 steep.
 * @property {number} [length=1] How long the waves are: 2 twice as long.
 * @property {number} [suns=1] Suns behind the sheets, 0–3.
 * @property {number} [speckle=0.6] How much dry speckle gathers under the edges, 0–1.
 * @property {number} [grain=0.03] The paper's tooth over all of it; 0 for none.
 * @property {number} [shadow=0.25] How dark the shadow a sheet throws on the one behind is, 0–1.
 * @property {number} [loop=30] Seconds until it repeats exactly.
 * @property {number} [seed=0] Which waves, and where the suns stand, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The settings' defaults. */
export const LAYER_DEFAULTS = {
	accent: '#f58a76',
	sheets: 6,
	stripes: 3,
	angle: 14,
	swell: 1,
	length: 1,
	suns: 1,
	speckle: 0.6,
	grain: 0.03,
	shadow: 0.25,
	loop: 30,
	seed: 0,
	speed: 1,
};

/** The default colours: navy, blue, teal, mint and cream. */
const PRINT = ['#14205c', '#1f4a95', '#79b9b3', '#bfdcc0', '#f6e6c8'];
/** Most colours the stripes take. */
export const MAX_INKS = 6;
/** Most suns. */
const MAX_SUNS = 3;
/** Most sheets drawn, the spare ones a tilted canvas's corners need among them. */
const MAX_DRAWN = 40;
/** A sheet's edge: waves of these lengths (to a height), this tall (heights), and this many of them gone by in a loop. */
const WAVES = [
	{ count: 0.85, tall: 0.06, runs: 1 },
	{ count: 1.75, tall: 0.032, runs: 1 },
	{ count: 3.3, tall: 0.01, runs: 2 },
];
/** How far an edge can be from its sheet's level, at a swell of 1: every wave at its height, and the lift. */
const REACH = WAVES.reduce((sum, w) => sum + w.tall, 0) + 0.012;

/**
 * A number 0–1 that is always the same for the same place in the same list.
 *
 * @param {number} n Which one.
 * @param {number} seed The list.
 * @returns {number} 0–1.
 */
function deal(n, seed) {
	const x = Math.sin(n * 127.1 + seed * 74.7 + 11.3) * 43758.5453;
	return x - Math.floor(x);
}

/**
 * The settings, filled with the defaults and kept in range.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @returns {typeof LAYER_DEFAULTS & LayeredWavesConfig & { turn: number, step: number }} The settings; `turn` is the angle in
 *   radians and `step` how far one sheet is under the last, in heights.
 */
function layerSettings(config) {
	const o = withDefaults(LAYER_DEFAULTS, config);
	const sheets = Math.round(Math.min(12, Math.max(2, o.sheets)));
	return {
		...o,
		sheets,
		stripes: Math.round(Math.min(5, Math.max(1, o.stripes))),
		suns: Math.round(Math.min(MAX_SUNS, Math.max(0, o.suns))),
		length: Math.max(0.2, o.length),
		swell: Math.max(0, o.swell),
		turn: (o.angle * Math.PI) / 180,
		step: 1 / sheets,
	};
}

/**
 * The stripes' colours, from two to MAX_INKS.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @returns {string[]} The colours.
 */
export function layerColors(config) {
	const c = pickColors(config, PRINT).slice(0, MAX_INKS);
	return c.length > 1 ? c : [c[0], c[0]];
}

/**
 * @typedef {object} Sheet One sheet of the picture.
 * @property {number} n Its number from the top; 0 is the first that starts inside the canvas.
 * @property {number} level Where its edge runs, before the waves, in heights from the middle, down positive.
 * @property {number[]} counts Each of its waves', radians to a height.
 * @property {number[]} starts Where each starts, in radians.
 * @property {number} way Which way it slides: 1 or −1.
 * @property {number[]} ends How far under its edge each stripe but the last stops, in heights.
 * @property {number} ink Its first stripe's colour, by number, and the rest follow
 * @property {number} next by this much each: 1 or −1.
 */

/**
 * The sheets that cover a canvas, from the back to the front: those down its height, and those its tilted corners need. No
 * sheet starts with a colour the one behind it shows, when there are colours enough.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @returns {Sheet[]} The sheets.
 */
export function sheetsIn(config, aspect) {
	const o = layerSettings(config);
	const inks = layerColors(config).length;
	const spare = Math.ceil((Math.abs(Math.sin(o.turn)) * aspect * 0.5 + REACH * o.swell) / o.step);
	const count = Math.min(MAX_DRAWN, o.sheets + 2 * spare + 1);
	/** @type {number[]} */
	let shown = [];
	return Array.from({ length: count }, (_, i) => {
		const n = i - spare - 1;
		const free = Array.from({ length: inks }, (_, c) => c).filter((c) => !shown.includes(c));
		const open = free.length ? free : Array.from({ length: inks }, (_, c) => c).filter((c) => c !== shown.at(-1));
		const ink = open[Math.floor(deal(n + 71, o.seed) * open.length)];
		const next = deal(n + 83, o.seed) < 0.5 ? 1 : -1;
		shown = Array.from({ length: o.stripes }, (_, k) => (((ink + next * k) % inks) + inks) % inks);
		// stripes of uneven widths, as they would be cut by hand
		const widths = Array.from({ length: o.stripes }, (_, k) => 0.55 + 0.9 * deal(n * 5 + k + 101, o.seed));
		const whole = widths.reduce((a, b) => a + b, 0);
		let down = 0;
		return {
			n,
			level: -0.5 + (n + 0.5) * o.step,
			counts: WAVES.map((w, k) => (2 * Math.PI * w.count * (0.8 + 0.4 * deal(n + k * 31, o.seed))) / o.length),
			starts: WAVES.map((_, k) => 2 * Math.PI * deal(n + k * 57 + 9, o.seed)),
			way: n % 2 ? -1 : 1,
			ends: widths.slice(0, -1).map((w) => (down += (w / whole) * o.step * 1.15)),
			ink,
			next,
		};
	});
}

/**
 * Where a sheet's edge is at a place along it, and its slope there (the shader's `edge`).
 *
 * @param {LayeredWavesConfig} config The settings.
 * @param {Sheet} sheet The sheet (`sheetsIn`).
 * @param {number} x Along the sheets, in heights from the middle.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {{ y: number, slope: number }} In heights, down positive.
 */
export function edgeAt(config, sheet, x, time = 0) {
	const o = layerSettings(config);
	const beat = (2 * Math.PI * time) / Math.max(0.1, o.loop);
	let y = sheet.level + liftOf(sheet, beat, o.swell);
	let slope = 0;
	WAVES.forEach((w, i) => {
		const at = sheet.counts[i] * x + sheet.starts[i] + beat * w.runs * sheet.way;
		y -= o.swell * w.tall * Math.sin(at);
		slope -= o.swell * w.tall * sheet.counts[i] * Math.cos(at);
	});
	return { y, slope };
}

/**
 * How far a sheet has lifted or settled, in heights.
 *
 * @param {Sheet} sheet The sheet.
 * @param {number} beat The loop so far, in radians.
 * @param {number} swell The swell.
 * @returns {number} In heights, down positive.
 */
const liftOf = (sheet, beat, swell) => 0.012 * swell * Math.sin(beat + sheet.n * 1.9);

/**
 * The suns: where each stands, how big it is and the sheet it is behind. Each is part sunk behind its sheet and clear of the
 * middle, where the words go, and no two are of a size or at a height: two alike, side by side, would be a pair of eyes.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @returns {{ x: number, y: number, r: number, sheet: number }[]} In heights from the middle, along and across the sheets.
 */
export function sunsIn(config, aspect) {
	const o = layerSettings(config);
	const sheets = sheetsIn(config, aspect);
	const first = Math.round(deal(1, o.seed));
	const second = Math.round(deal(2, o.seed));
	// the sheets that start in the upper part of the canvas, and in the lower
	const high = sheets.filter((s) => s.level > -0.42 && s.level < -0.2);
	const low = sheets.filter((s) => s.level > 0.2 && s.level < 0.46);
	return Array.from({ length: o.suns }, (_, i) => {
		// above the middle and then below it, one side and then the other
		const from = (i + second) % 2 ? high : low;
		const sheet = from[Math.floor(deal(i + 3, o.seed) * from.length)] ?? sheets[sheets.length >> 1];
		const r = [0.19, 0.1, 0.14][(i + first) % 3] * (0.9 + 0.2 * deal(i + 8, o.seed));
		const x = ((i + first) % 2 ? -1 : 1) * aspect * (0.2 + 0.2 * deal(i + 5, o.seed));
		return { x, y: edgeAt(config, sheet, x).y - r * (0.1 + 0.25 * deal(i + 13, o.seed)), r, sheet: sheet.n };
	});
}

/** A sun's rings, from the outside in: how far each reaches, a share of the sun. The heart of it is the accent: a dark one would be an eye. */
const RINGS = [1, 0.76, 0.5];

/** The curves a still draws an edge in, across the canvas: few, as a page may carry many stills. */
const CURVES = 9;

/**
 * A still of the waves as an SVG, laid under the canvas before the shader starts and where there is no WebGPU: the same
 * sheets, stripes and suns, flat.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @param {number} [aspect=0.8] The element's width over its height (a 4:5 card by default).
 * @returns {string} An `<svg>`, sliced to fill.
 */
export function wavesStillSvg(config, aspect = 0.8) {
	const o = layerSettings(config);
	const inks = layerColors(config).map((c) => toHex(parseColor(c)));
	const suns = sunsIn(o, aspect);
	const rings = [inks[1], inks[inks.length - 1], toHex(parseColor(o.accent))];
	const reach = Math.hypot(aspect, 1) * 0.5 + 0.05;
	const n = (/** @type {number} */ v) => Math.round(v * 400);
	const step = (2 * reach) / CURVES;
	let body = '';
	const along = Array.from({ length: CURVES + 1 }, (_, i) => -reach + step * i);
	const sheets = sheetsIn(config, aspect);
	// the last sheet whose edge is wholly over the top of the canvas hides the ones behind it
	const first = Math.max(0, sheets.findLastIndex((s) => along.every((x) => edgeAt(o, s, x).y < -reach)));
	for (const sheet of sheets.slice(first)) {
		for (const sun of suns.filter((s) => s.sheet === sheet.n)) {
			rings.forEach((c, k) => (body += `<circle cx="${n(sun.x)}" cy="${n(sun.y)}" r="${n(sun.r * RINGS[k])}" fill="${c}"/>`));
		}
		const edge = along.map((x) => ({ x, ...edgeAt(o, sheet, x) }));
		[0, ...sheet.ends].forEach((down, k) => {
			const at = edge.map((e) => ({ x: n(e.x), y: n(e.y + down * Math.hypot(1, e.slope)), dip: n((e.slope * step) / 3) }));
			if (at.every((e) => e.y > n(reach))) return; // below the canvas
			// each curve leaves and lands along the edge's own slope, from where the last one ended
			const line = at.slice(1).map((e, i) => `${e.x - at[i].x - n(step / 3)} ${e.y - at[i].y - e.dip} ${e.x - at[i].x} ${e.y - at[i].y}`);
			body += `<path d="M${at[0].x} ${at[0].y}c${n(step / 3)} ${at[0].dip} ${line.join('s')}V${n(reach)}H${n(-reach)}" fill="${inks[(((sheet.ink + sheet.next * k) % inks.length) + inks.length) % inks.length]}"/>`;
		});
	}
	const w = n(aspect);
	return `<svg viewBox="${-w / 2} -200 ${w} 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g transform="rotate(${o.angle})">${body}</g></svg>`;
}

/**
 * A CSS `background` that stands in where an SVG can't: the same colours as straight bands.
 *
 * @param {LayeredWavesConfig} config The settings.
 * @returns {string} The CSS background.
 */
export function wavesStill(config) {
	const o = layerSettings(config);
	const inks = layerColors(config).map((c) => toHex(parseColor(c)));
	const stops = sheetsIn({ ...config, angle: 0, swell: 0 }, 1)
		.filter((s) => s.n >= -1 && s.n < o.sheets)
		.flatMap((s) => [0, ...s.ends].map((down, k) => ({ at: (s.level + 0.5 + down) * 100, c: inks[(((s.ink + s.next * k) % inks.length) + inks.length) % inks.length] })));
	// a sheet covers what is left of the one behind it
	const seen = stops.filter((s, i) => stops.slice(i + 1).every((t) => t.at > s.at));
	return `linear-gradient(${180 + o.angle}deg, ${seen.map((s, i) => `${s.c} ${Math.max(0, s.at).toFixed(1)}% ${(seen[i + 1]?.at ?? 100).toFixed(1)}%`).join(', ')})`;
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	ratio: 'f32', // the canvas's pixels to a CSS px: the speckle keeps its size
	dir: 'vec2f', // the way the sheets run
	count: 'f32', // how many sheets there are, the last in front
	counts: `array<vec4f, ${MAX_DRAWN}>`, // each sheet's: its waves, radians to a height, and its level, heights from the middle
	starts: `array<vec4f, ${MAX_DRAWN}>`, // where its waves are now, in radians, and its first stripe's colour
	ends: `array<vec4f, ${MAX_DRAWN}>`, // how far under its edge its stripes stop
	nexts: `array<vec4f, ${MAX_DRAWN}>`, // the step from a stripe's colour to the next, the sun behind it (−1 for none), and two numbers of its own, 0–1
	stripes: 'f32',
	swell: 'f32',
	speckle: 'f32',
	grain: 'f32',
	shadow: 'f32',
	inks: `array<vec3f, ${MAX_INKS}>`, // in Oklab
	n: 'f32', // how many of them
	accent: 'vec3f',
	suns: `array<vec4f, ${MAX_SUNS}>`, // along, across and radius
	quiet: 'vec4f',
};

const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}
const TALL = vec3f(${WAVES.map((w) => w.tall.toFixed(3)).join(', ')});

fn inkAt(i: f32) -> vec3f { return u.inks[i32(i - u.n * floor(i / u.n))]; }

// A dry brush's speckle, 0 or 1 with a soft edge: on where smooth noise, a CSS px or so a grain, is under how much there is.
fn grains(p: vec2f, much: f32) -> f32 {
	let i = floor(p);
	let f = smoothstep(vec2f(0.0), vec2f(1.0), p - i);
	let a = mix(hash33(vec3f(i, 3.0)).x, hash33(vec3f(i + vec2f(1.0, 0.0), 3.0)).x, f.x);
	let b = mix(hash33(vec3f(i + vec2f(0.0, 1.0), 3.0)).x, hash33(vec3f(i + vec2f(1.0, 1.0), 3.0)).x, f.x);
	return 1.0 - smoothstep(much - 0.06, much + 0.06, mix(a, b, f.y));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let h = u.res.y;
	let at = pos.xy / h - vec2f(0.5 * u.res.x / h, 0.5);
	// along the sheets and across them
	let q = vec2f(dot(at, u.dir), dot(at, vec2f(-u.dir.y, u.dir.x)));
	let reach = u.swell * ${REACH.toFixed(4)};
	var lab = vec3f(0.0);
	var left = 1.0; // how much of the pixel nothing in front has covered
	var shade = 0.0; // the shadow of what is in front
	for (var s = i32(u.count) - 1; s >= 0 && left > 0.004; s--) {
		let level = u.counts[s].w;
		let sun = i32(u.nexts[s].y);
		// well above this sheet: only its sun could be here
		if (q.y > level - reach - 0.09 || sun >= 0) {
			let wave = u.counts[s].xyz * q.x + u.starts[s].xyz;
			let y = level - u.swell * dot(TALL, sin(wave));
			let slope = -u.swell * dot(TALL * u.counts[s].xyz, cos(wave));
			let under = (q.y - y) / sqrt(1.0 + slope * slope);
			let cover = clamp(under * h + 0.5, 0.0, 1.0) * left;
			if (cover > 0.0) {
				// its stripes, each from where the last one stops
				var ink = u.starts[s].w;
				var col = inkAt(ink);
				var top = 0.0;
				for (var k = 0; k < i32(u.stripes) - 1; k++) {
					let end = u.ends[s][k];
					ink += u.nexts[s].x;
					let over = clamp((under - end) * h + 0.5, 0.0, 1.0);
					// under some edges the colour above comes through the next one, in specks
					let rub = fract(u.nexts[s].z * 7.0 + f32(k) * 0.37);
					let much = u.speckle * step(0.45, rub) * 0.62 * (1.0 - smoothstep(0.0, 0.05, under - end));
					let speck = grains(vec2f(q.x, under) * h / u.ratio / 1.2 + u.nexts[s].w * 300.0, much) * step(0.001, much);
					col = mix(col, inkAt(ink), over * (1.0 - speck));
					top = mix(top, end, over);
				}
				lab += col * cover * vec3f(1.0 - shade, 1.0, 1.0);
				left -= cover;
			}
			shade = max(shade, u.shadow * 0.55 * (1.0 - smoothstep(0.0, 0.055, -under)) * step(0.0, -under));
		}
		if (sun >= 0) {
			let o = u.suns[sun];
			let d = length(q - o.xy);
			let cover = clamp((o.z - d) * h + 0.5, 0.0, 1.0) * left;
			if (cover > 0.0) {
				var col = inkAt(1.0);
				col = mix(col, inkAt(u.n - 1.0), clamp((o.z * ${RINGS[1]} - d) * h + 0.5, 0.0, 1.0));
				col = mix(col, u.accent, clamp((o.z * ${RINGS[2]} - d) * h + 0.5, 0.0, 1.0));
				lab += col * cover * vec3f(1.0 - shade, 1.0, 1.0);
				left -= cover;
			}
		}
	}
	// (the back sheet is the ground)
	lab += inkAt(u.starts[0].w) * left;
	// the paper: a tooth a pixel wide and a slower mottle, both still
	let tooth = hash33(vec3f(floor(pos.xy), 1.0)).x - 0.5;
	let mottle = hash33(vec3f(floor(pos.xy / u.ratio / 2.0), 2.0)).x - 0.5;
	lab.x = (lab.x + (tooth * 0.7 + mottle * 0.5) * u.grain) * mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(at.x, -at.y), u.quiet));
	return vec4f(clamp(fromOklab(lab), vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Lays the waves in an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {LayeredWavesConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function layeredWaves(el, config) {
	const o = layerSettings(config);
	const start = frameNow();
	const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));
	const lab = (/** @type {string} */ c) => toOklab(parseColor(c));
	/** @param {LayeredWavesConfig} from The settings with the colours. */
	const inksOf = (from) => {
		const c = layerColors(from).map(lab);
		return Array.from({ length: MAX_INKS }, (_, i) => c[i % c.length]);
	};
	let inks = inksOf(config);
	/** @type {Sheet[]} */
	let sheets = [];
	/** A list for every sheet there could be. @param {(s: Sheet) => number[]} of Its numbers, for one that is there. */
	const each = (of) => Array.from({ length: MAX_DRAWN }, (_, i) => (sheets[i] ? of(sheets[i]) : [0, 0, 0, 0]));

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow water: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				dir: [Math.cos(o.turn), Math.sin(o.turn)],
				stripes: o.stripes,
				swell: o.swell,
				speckle: clamp01(o.speckle),
				grain: o.grain,
				shadow: clamp01(o.shadow),
				n: layerColors(config).length,
				accent: lab(o.accent),
			});
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			const suns = sunsIn(o, aspect);
			sheets = sheetsIn(config, aspect);
			set({
				ratio: canvas.width / Math.max(1, el.clientWidth),
				count: sheets.length,
				ends: each((s) => Array.from({ length: 4 }, (_, k) => s.ends[k] ?? 9)),
				nexts: each((s) => [s.next, suns.findIndex((sun) => sun.sheet === s.n), deal(s.n + 5, o.seed), deal(s.n + 19, o.seed)]),
				suns: Array.from({ length: MAX_SUNS }, (_, i) => (suns[i] ? [suns[i].x, suns[i].y, suns[i].r, 0] : [0, 0, 0, 0])),
				quiet: quietUniform(config.quiet, aspect),
			});
		},
		frame({ set }, now) {
			const turns = (((now - start) / 1000) * o.speed) / Math.max(0.1, o.loop);
			const beat = 2 * Math.PI * (turns % 1);
			set({
				inks,
				counts: each((s) => [...s.counts, s.level + liftOf(s, beat, o.swell)]),
				starts: each((s) => [...s.starts.map((at, i) => at + beat * WAVES[i].runs * s.way), s.ink]),
			});
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!stage.still) el.dataset.effectCycle = String(Math.max(0.1, o.loop) / o.speed);

	const unwatch = watchColors(el, (next) => {
		// (as many colours as it was started with)
		inks = inksOf({ colors: layerColors(config).map((_, i) => next.colors[i % next.colors.length]) });
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		delete el.dataset.effectCycle;
	};
}
