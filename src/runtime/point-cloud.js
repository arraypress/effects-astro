/**
 * @module @arraypress/effects-astro/point-cloud
 *
 * A machine-vision scene: a word drawn as a matrix of bright dots, floating
 * among sheets of point cloud, each sheet a rippling surface scanned in
 * rows of fine dots, coloured by height. The scene sways and tilts towards
 * the pointer in perspective. Optionally (`trackers`), boxes lock onto
 * parts of the word with confidence labels, like a detector's debug view.
 *
 * Positions are worked out on the GPU from each point's place on its sheet
 * and a seed; tens of thousands of points cost one draw.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { createPoints, WGSL_PROJECT, projectPoint } from './points.js';
import { canvasShape, gridPoints } from './shape.js';
import { parseColor } from './color.js';
import { canHover, isMobileGpu } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { createTrackers } from './trackers.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} PointCloudConfig
 * @property {string} [text] The word drawn in dots.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to draw in dots instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the word sits, each 0–1 from the top left (default: across the middle).
 * @property {string[]} [colors] The word's dots, then the clouds' low and high colours (default white, deep blue, sky blue).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#020205'] The ground.
 * @property {number} [columns=110] Dots across the word's grid.
 * @property {number} [dot=0.72] A word dot's size, as a share of the grid's spacing.
 * @property {number} [sheets=9] How many sheets of point cloud.
 * @property {number} [pointSize=2.2] A cloud point's size, CSS px.
 * @property {number} [trackers=0] Tracker boxes locking onto the word, a detector's debug look (try 4); 0 for none.
 * @property {number} [tilt=1] How far the scene tilts towards the pointer.
 */

/** The defaults: white dots, deep and sky blue clouds. */
const COLORS = ['#ffffff', '#2a2aff', '#7cc8ff'];
/** Where the word sits by default: across the middle. */
const AREA = { x: 0.08, y: 0.3, width: 0.84, height: 0.3 };
/** Points across a sheet and rows down it, and on a phone. */
const SHEET = [170, 70];
const SHEET_MOBILE = [100, 40];

/**
 * The settings, filled with the defaults.
 *
 * @param {PointCloudConfig} config The settings given.
 * @returns {{ colors: string[], background: string, area: { x: number, y: number, width: number, height: number }, grid: number, dot: number, sheets: number, pointSize: number, trackers: number, tilt: number }}
 *   All of them but the word's own; `grid` is how many of the word's dots the whole canvas would take across.
 */
function cloudSettings(config) {
	const area = config.area ?? AREA;
	return {
		colors: pickColors(config, COLORS, (p) => ['#ffffff', p.colors[0], p.colors[1]]),
		background: config.background ?? '#020205',
		area,
		grid: (config.columns ?? 110) / area.width,
		dot: config.dot ?? 0.72,
		sheets: config.sheets ?? 9,
		pointSize: config.pointSize ?? 2.2,
		trackers: Math.max(0, config.trackers ?? 0),
		tilt: config.tilt ?? 1,
	};
}

/**
 * The colours as the shaders take them, those not given filled in.
 *
 * @param {string[]} colors The word's dots, then the clouds' low and high.
 * @returns {{ word: import('./color.js').Rgb, low: import('./color.js').Rgb, high: import('./color.js').Rgb }} Their channels.
 */
function cloudColors(colors) {
	return { word: parseColor(colors[0]), low: parseColor(colors[1] ?? COLORS[1]), high: parseColor(colors[2] ?? COLORS[2]) };
}

/**
 * The shape drawn in dots.
 *
 * @param {PointCloudConfig} config The settings.
 * @returns {import('./shape.js').ShapeSource} What to draw.
 */
const cloudShape = (config) => ({ text: config.text, font: config.font, src: config.src, area: config.area ?? AREA, padding: 0.02 });

/**
 * The sheets of point cloud as particle data: a grid of points per sheet (fewer on a phone),
 * each with its place on the sheet, the sheet's index and a seed.
 *
 * @param {number} sheets How many sheets.
 * @returns {number[]} Four numbers a point.
 */
function cloudSheets(sheets) {
	const [columns, rows] = isMobileGpu() ? SHEET_MOBILE : SHEET;
	const out = [];
	for (let k = 0; k < sheets; k++) {
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < columns; c++) out.push(c / (columns - 1), r / (rows - 1), k, Math.random());
		}
	}
	return out;
}

/**
 * Everything the scene is drawn from: the sheets, then the word.
 *
 * @param {number[]} sheets The sheets (`cloudSheets`).
 * @param {Float32Array} dots The word's dots (x, y pairs, 0–1, y up).
 * @returns {Float32Array} Four numbers a point; a dot of the word has its place, −1 where a sheet has its index, and a seed.
 */
function cloudPoints(sheets, dots) {
	const data = new Float32Array(sheets.length + (dots.length / 2) * 4);
	data.set(sheets);
	for (let i = 0; i < dots.length / 2; i++) data.set([dots[i * 2], dots[i * 2 + 1], -1, Math.random()], sheets.length + i * 4);
	return data;
}

/**
 * How the scene turns: swaying by itself, and towards the pointer, easing frame by frame.
 *
 * @param {number} amount How far it tilts towards the pointer.
 * @returns {{ y: number, x: number, step: (t: number, p: { x: number, y: number, inside: boolean } | null) => void }} The turn about
 *   the vertical and the horizontal axis, radians, and `step`, which moves it on a frame: `t` seconds in, with the pointer over the element (or null).
 */
function cloudTurn(amount) {
	/** @type {ReturnType<typeof cloudTurn>} */
	const turn = {
		y: 0,
		x: 0,
		step(t, p) {
			const lean = p?.inside ? { x: (p.x - 0.5) * 2, y: (p.y - 0.5) * 2 } : { x: 0, y: 0 };
			turn.y += (lean.x * 0.3 * amount + Math.sin(t * 0.1) * 0.08 - turn.y) * 0.05;
			turn.x += (-lean.y * 0.2 * amount - turn.x) * 0.05;
		},
	};
	return turn;
}

/**
 * @typedef {object} WordTrackers
 * @property {(dots: Float32Array) => void} watch Gives them the word's dots (x, y pairs, 0–1, y up); each locks on afresh.
 * @property {(t: number, turn: { x: number, y: number }, aspect: number) => void} place Puts the boxes over the word where the shader draws
 *   it, `t` seconds in; a lock that has run out moves to another part.
 * @property {() => void} destroy Removes them.
 */

/**
 * Tracker boxes that lock onto parts of the word, each with a confidence label.
 *
 * @param {HTMLElement} el The effect's element.
 * @param {number} count How many boxes.
 * @returns {WordTrackers} They, watching nothing yet.
 */
function wordTrackers(el, count) {
	const trackers = createTrackers(el, count);
	/** What each tracker is locked onto: a box of the word in 0–1 coordinates, its label, and when it moves on. */
	const locks = Array.from({ length: count }, () => ({ box: [0, 0, 0, 0], label: '', until: 0 }));
	/** The word's dots. @type {Float32Array} */
	let dots = new Float32Array(0);

	/**
	 * Locks a tracker onto a cluster of the word's dots: a random dot and its
	 * neighbours, boxed.
	 *
	 * @param {typeof locks[number]} lock The tracker's lock.
	 * @param {number} t The time, seconds.
	 */
	const relock = (lock, t) => {
		lock.until = t + 2 + Math.random() * 2.5;
		const n = dots.length / 2;
		if (!n) return;
		// A dot well away from where the other trackers are, so they do not pile up.
		let i = 0;
		for (let tries = 0; tries < 24; tries++) {
			i = Math.floor(Math.random() * n);
			const x = dots[i * 2];
			if (locks.every((other) => other === lock || Math.abs((other.box[0] + other.box[2]) / 2 - x) > 0.16)) break;
		}
		const cx = dots[i * 2];
		const cy = dots[i * 2 + 1];
		const reach = 0.05 + Math.random() * 0.06;
		let [x0, y0, x1, y1] = [cx, cy, cx, cy];
		for (let j = 0; j < n; j++) {
			const x = dots[j * 2];
			const y = dots[j * 2 + 1];
			if (Math.abs(x - cx) < reach && Math.abs(y - cy) < reach * 1.6) {
				x0 = Math.min(x0, x);
				y0 = Math.min(y0, y);
				x1 = Math.max(x1, x);
				y1 = Math.max(y1, y);
			}
		}
		lock.box = [x0 - 0.01, y0 - 0.015, x1 + 0.01, y1 + 0.015];
		lock.label = `${Math.round(70 + Math.random() * 29)}%`;
	};

	return {
		watch(next) {
			dots = next;
			for (const lock of locks) lock.until = 0;
		},
		place(t, turn, aspect) {
			const w = el.clientWidth;
			const h = el.clientHeight;
			/**
			 * Where a point of the word lands on screen.
			 *
			 * @param {number} x Across the word's canvas, 0–1.
			 * @param {number} y Up it, 0–1.
			 * @returns {{ x: number, y: number }} 0–1 from the top left.
			 */
			const corner = (x, y) => projectPoint([(x * 2 - 1) * aspect, y * 2 - 1, 0], turn.y, turn.x, aspect);
			locks.forEach((lock, i) => {
				if (t > lock.until) relock(lock, t);
				if (!dots.length) return trackers.place(i, null);
				const [x0, y0, x1, y1] = lock.box;
				const a = corner(x0, y1);
				const b = corner(x1, y0);
				trackers.place(i, { x: a.x * w, y: a.y * h, w: (b.x - a.x) * w, h: (b.y - a.y) * h }, lock.label);
			});
		},
		destroy: trackers.destroy,
	};
}

/**
 * How large a dot of the word is.
 *
 * @param {number} dot Its size as a share of the grid's spacing.
 * @param {number} grid Dots across the whole canvas.
 * @param {number} width The canvas's width, CSS px.
 * @returns {number} CSS px, at least 2.
 */
const wordDotSize = (dot, grid, width) => Math.max(2, (width / grid) * dot);

/** The ground: near-black, a little lighter in the middle. */
const GROUND = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = vec2f(pos.x, u.res.y - pos.y) / u.res;
	let d = (uv - 0.5) * vec2f(u.res.x / u.res.y, 1.0);
	return vec4f(u.ground + u.glow * exp(-dot(d, d) * 3.0) * 0.08, 1.0);
}
`;

/** Each point: a dot of the word (`p.z` < 0), or a point on sheet `p.z`. */
const POINT = `
${WGSL_PROJECT}
fn hash1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn particle(p: vec4f) -> Particle {
	let aspect = u.res.x / u.res.y;
	var v: vec3f;
	var colour: vec3f;
	var alpha: f32;
	var size: f32;
	if (p.z < 0.0) {
		// A dot of the word, trembling very slightly.
		v = vec3f((p.x * 2.0 - 1.0) * aspect, p.y * 2.0 - 1.0, 0.0);
		v += vec3f(0.002 * vec2f(sin(u.time * 2.0 + p.w * 50.0), cos(u.time * 1.7 + p.w * 31.0)), 0.0);
		colour = u.word;
		alpha = 1.0;
		size = u.wordSize;
	} else {
		// A point on a sheet: the sheet's place, size and facing come from its index.
		let k = p.z + 1.0;
		var centre = vec3f((hash1(k * 1.3) - 0.5) * 2.2 * aspect, (hash1(k * 2.7) - 0.5) * 1.5, (hash1(k * 5.1) - 0.5) * 1.0);
		centre += vec3f(vec2f(sin(u.time * 0.05 + k), cos(u.time * 0.04 + k * 2.0)) * 0.12, 0.0);
		let wave = sin(p.x * 6.0 + u.time * 0.35 + k) * cos(p.y * 5.0 - u.time * 0.27 + k * 2.0) * 0.22
			+ sin((p.x + p.y) * 11.0 + k * 3.0 + u.time * 0.2) * 0.06;
		var local = vec3f((p.x - 0.5) * (1.4 + hash1(k * 7.7) * 1.4), (p.y - 0.5) * (0.6 + hash1(k * 9.1) * 0.8), wave);
		local = rotateX(local, hash1(k * 3.3) * 2.4 - 1.2);
		local = rotateY(local, hash1(k * 4.4) * 3.0 - 1.5);
		v = centre + local;
		colour = mix(u.low, u.high, clamp(wave * 2.2 + 0.5, 0.0, 1.0));
		// Thinning out towards the sheet's edges, so it has no hard border.
		alpha = 0.95 * smoothstep(0.0, 0.18, p.x) * (1.0 - smoothstep(0.82, 1.0, p.x)) * smoothstep(0.0, 0.25, p.y) * (1.0 - smoothstep(0.75, 1.0, p.y));
		size = u.pointSize * (0.75 + hash1(p.w * 91.0) * 0.5);
	}
	v = rotateY(v, u.turn.x);
	v = rotateX(v, u.turn.y);
	let pos = project(v, aspect);
	return Particle(pos, size * u.ratio / pos.w, colour, alpha * clamp(1.25 - pos.w * 0.35, 0.25, 1.0));
}
`;

/** What `POINT` reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ratio: 'f32',
	turn: 'vec2f',
	word: 'vec3f',
	low: 'vec3f',
	high: 'vec3f',
	wordSize: 'f32',
	pointSize: 'f32',
};

/**
 * Starts a point cloud on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {PointCloudConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function pointCloud(el, config) {
	const o = cloudSettings(config);
	let colors = cloudColors(o.colors);
	const start = frameNow();
	const turn = cloudTurn(o.tilt);
	const sheets = cloudSheets(o.sheets);
	const trackers = o.trackers ? wordTrackers(el, o.trackers) : null;
	/** What draws the points, made for each device. */
	/** @type {import('./points.js').Points} */
	let points;
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;

	const { stage, stop } = createStage(el, {
		shader: GROUND,
		uniforms: { ground: 'vec3f', glow: 'vec3f' },
		alpha: false,
		async setup({ gpu, set, keep }) {
			set({ ground: parseColor(o.background) });
			points = keep(await createPoints(gpu, { code: POINT, uniforms: UNIFORMS }));
			points.set({ pointSize: o.pointSize });
			return () => void generation++;
		},
		resize({ canvas, ratio }) {
			points.set({ res: [canvas.width, canvas.height], ratio, wordSize: wordDotSize(o.dot, o.grid, canvas.width / ratio) });
			const mine = ++generation;
			canvasShape(cloudShape(config), canvas)
				.then((mask) => {
					if (mine !== generation) return;
					const dots = gridPoints(mask, Math.round(o.grid));
					points.upload(cloudPoints(sheets, dots));
					trackers?.watch(dots);
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		frame({ set }) {
			set({ glow: colors.high });
		},
		after({ canvas }, now, dt, render) {
			if (!points.count()) return;
			const time = (now - start) / 1000;
			if (dt > 0) turn.step(time, canHover() ? pointerIn(el) : null);
			points.set({ time, turn: [turn.y, turn.x], word: colors.word, low: colors.low, high: colors.high });
			points.draw(render);
			trackers?.place(time, turn, canvas.width / canvas.height);
		},
		giveUp: () => trackers?.destroy(),
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = cloudColors(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		trackers?.destroy();
	};
}
