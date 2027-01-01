/**
 * @module @arraypress/effects-astro/draped-net
 *
 * A fine net hung in space: a sheet of square mesh in slow folds (`folds`), or
 * rolled over a lip and drawn down into a throat (`funnel`). Nothing is
 * shaded. What shows the shape is the mesh itself: lines stand apart where
 * the net faces you and crowd where it turns away, until they close up into
 * solid colour along every fold; and as a net hides nothing, each layer shows
 * through the one in front.
 *
 * The net is real geometry, a surface of triangles moved on the GPU, and its
 * lines are worked out at each pixel from where on the net that pixel is. So a
 * line is the same width near and far, at any pixel ratio, and lines too close
 * to tell apart fade to the tone they would average to, never to a moiré of
 * the screen's own.
 *
 * It repeats exactly every `loop` seconds: the folds travel a whole number of
 * times, and a funnel's rings run into the throat a whole number of cells. The
 * net is here in plain JavaScript too (`netAt`). Opaque: it paints its
 * `background` everywhere. Without WebGPU nothing is drawn; with
 * prefers-reduced-motion it is one still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { createPass } from './pass.js';
import { WGSL_OKLAB, WGSL_QUIET, quietUniform } from './wgsl.js';
import { isMobileGpu } from './device.js';
import { withDefaults } from './settings.js';
import { parseColor, toOklab, toHex, mixOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {'folds' | 'funnel'} NetShape
 *
 * @typedef {object} DrapedNetConfig
 * @property {string[]} [colors] Three CSS hex colours: the net far off, near, and where it crowds. Default lime.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#050703'] The ground behind the net.
 * @property {NetShape} [shape='folds'] A hanging sheet in folds, or a funnel rolled over its lip.
 * @property {number} [mesh=72] Cells of the net in a height's length of it, flat.
 * @property {number} [width=0.9] The lines' width in CSS px.
 * @property {number} [angle=-24] The way the folds run, in degrees from upright, clockwise (`funnel`: how far the whole of it is turned).
 * @property {number} [fold=1] How deep the folds are: 0 flat, 1 doubled over here and there, 1.5 doubled over mostly (`funnel`: how much its lip ripples).
 * @property {number} [gather=0.6] How far the folds draw together towards one end, 0–0.85 (`funnel`: how far the throat narrows).
 * @property {[number, number]} [centre=[0.66, 0.7]] Where a funnel's throat is, 0–1 from the top left; outside the canvas is fine.
 * @property {number} [loop=24] Seconds until it repeats exactly.
 * @property {number} [seed=0] Where the folds lie, so two canvases differ.
 * @property {number} [speed=1] Plays it faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed for copy: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The shapes, in the order the shader numbers them. */
export const NET_SHAPES = /** @type {const} */ (['folds', 'funnel']);

/** The settings' defaults, shared by the shader and the JavaScript twin. */
export const NET_DEFAULTS = {
	background: '#050703',
	shape: /** @type {NetShape} */ ('folds'),
	mesh: 72,
	width: 0.9,
	angle: -24,
	fold: 1,
	gather: 0.6,
	centre: /** @type {[number, number]} */ ([0.66, 0.7]),
	loop: 24,
	seed: 0,
	speed: 1,
};

/** The default colours: lime. */
const LIME = ['#3f7a12', '#a6ef3c', '#dcff8f'];

/**
 * The folds, each a wave across the net: how many in a height's length of it, how strongly it doubles the net over, how
 * it wanders along the net (how far, and in how many waves a height), and how many times it travels in a loop.
 */
const FOLDS = [
	{ count: 0.7, push: 0.95, sway: 0.8, along: 0.32, runs: 1 },
	{ count: 1.7, push: 1.05, sway: 1.1, along: 0.42, runs: -1 },
	{ count: 4.1, push: 1.5, sway: 1.2, along: 0.4, runs: 2 },
];
/** How far back the eye is from the net, in heights. */
const EYE = 2.2;
/** How far the sheet leans back, in radians: what turns its cross lines into scallops over the folds. */
const LEAN = 0.62;
/** A funnel's lip, as a circle of this radius round a rolled edge of that, in heights. */
const LIP = 0.72;
const ROLL = 0.3;
/** How far a funnel is tipped towards the eye about the two axes, in radians. */
const TIP = [0.72, 0.5];
/** The depth, in heights, where the net is all in its far colour, and how much of it shows there: a sheet's, and a funnel's, whose throat goes dark. */
const FAR = [[-0.4, 0.45], [-1.15, 0.1]];
/** The cells a funnel's rings travel in a loop. */
const RINGS_RUN = 12;
/** Pieces of the surface to a height of it, across and along: enough that a fold is a curve. */
const PIECES = { folds: [120, 56], funnel: [58, 60] };

/**
 * The settings, filled with the defaults, with the shape's number.
 *
 * @param {DrapedNetConfig} config The settings.
 * @returns {typeof NET_DEFAULTS & DrapedNetConfig & { index: number, turn: number }} The settings; `turn` is the angle in radians.
 */
function netSettings(config) {
	const o = withDefaults(NET_DEFAULTS, config);
	return { ...o, index: Math.max(0, NET_SHAPES.indexOf(o.shape)), turn: (o.angle * Math.PI) / 180, gather: Math.min(0.85, Math.max(0, o.gather)), fold: Math.max(0, o.fold) };
}

/**
 * How much net there is, in heights of it: across and along, from one end to the other.
 *
 * @param {DrapedNetConfig} config The settings.
 * @param {number} aspect The canvas's width over its height.
 * @returns {[number, number]} For `folds` enough to cover the canvas however it is turned; for `funnel` once round, and from its skirt to the throat.
 */
export function netSize(config, aspect) {
	const o = netSettings(config);
	if (o.index === 1) return [2 * Math.PI * LIP, ROLL * Math.PI * 1.15 + 1.7];
	const reach = Math.hypot(aspect, 1);
	const down = (reach * 0.55 + 0.3 * o.fold) / Math.cos(LEAN); // the furthest along it that shows
	// wide enough where it is gathered and for how far it bends there, with some over for what the folds take up
	return [(reach * 1.15 + 0.44 * down * down + 0.5 * o.fold) / (1 - o.gather * Math.tanh(1.6 * down)), reach * 1.5 + 0.5 * o.fold];
}

/**
 * Where a place on the net is at a time (the shader's `net`).
 *
 * @param {DrapedNetConfig} config The settings.
 * @param {number} a Across the net, in heights from its middle (`funnel`: round it, from 0).
 * @param {number} l Along it, in heights from its middle (`funnel`: from its skirt).
 * @param {number} aspect The canvas's width over its height.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {{ x: number, y: number, z: number }} On the canvas in heights from the middle, y down, and its depth toward the eye.
 */
export function netAt(config, a, l, aspect, time = 0) {
	const o = netSettings(config);
	const beat = (2 * Math.PI * time) / Math.max(0.1, o.loop);
	/** @type {[number, number, number]} */
	let p;
	if (o.index === 0) {
		let x = a;
		let z = 0;
		FOLDS.forEach((f, i) => {
			const k = 2 * Math.PI * f.count;
			const at = k * a + f.sway * Math.sin(2 * Math.PI * f.along * l + beat * (i === 1 ? -1 : 1) + o.seed * (1.3 + i)) + beat * f.runs + o.seed * (2.1 + 1.7 * i);
			// some stretches of the net hang open and some are bunched
			const open = 0.5 + 0.5 * Math.sin((1.7 + 0.9 * i) * a + 1.1 * l + i * 2.1 + o.seed);
			const push = o.fold * f.push * (i === 2 ? open * open : 0.1 + open);
			x += (push / k) * Math.sin(at);
			z += (push / k) * 1.6 * Math.cos(at);
		});
		const width = 1 + o.gather * Math.tanh(l * 1.6);
		const bend = 0.22 * l * l;
		const px = x * width + bend;
		const c = Math.cos(o.turn);
		const s = Math.sin(o.turn);
		const y = l * Math.cos(LEAN) + z * Math.sin(LEAN);
		p = [c * px - s * -y, s * px + c * -y, z * Math.cos(LEAN)];
	} else {
		const th = a / LIP;
		const roll = l / ROLL;
		const over = Math.PI * 1.15;
		// over the lip, then down a throat that narrows the deeper it goes
		const deep = Math.max(0, l - ROLL * over);
		const t = Math.min(roll, over) - Math.PI * 0.55;
		const inner = LIP - ROLL * Math.sin(Math.PI * 0.6);
		let r = deep > 0 ? inner * Math.exp(-deep * (0.5 + 3 * o.gather)) : LIP - ROLL * Math.sin(t);
		let z = deep > 0 ? ROLL * Math.cos(Math.PI * 0.6) - deep : ROLL * Math.cos(t);
		const ripple = o.fold * 0.05 * Math.exp(-deep * 3);
		z += ripple * Math.sin(3 * th + beat + o.seed) + ripple * 0.7 * Math.sin(5 * th - beat * 2 + o.seed * 2.3);
		r += ripple * 0.5 * Math.sin(2 * th - beat + o.seed * 1.7);
		const spin = th + 0.9 * deep;
		const q = [r * Math.cos(spin), r * Math.sin(spin), z];
		const [cx, sx, cy, sy] = [Math.cos(TIP[0]), Math.sin(TIP[0]), Math.cos(TIP[1]), Math.sin(TIP[1])];
		const y1 = cx * q[1] - sx * q[2];
		const z1 = sx * q[1] + cx * q[2];
		const x2 = cy * q[0] + sy * z1;
		const z2 = -sy * q[0] + cy * z1;
		const c = Math.cos(o.turn);
		const s = Math.sin(o.turn);
		p = [c * x2 - s * y1 + (o.centre[0] - 0.5) * aspect, s * x2 + c * y1 + o.centre[1] - 0.5, z2];
	}
	const near = EYE / (EYE - p[2]);
	return { x: p[0] * near, y: p[1] * near, z: p[2] };
}

/**
 * The net's three colours as the shader takes them (fewer repeat).
 *
 * @param {DrapedNetConfig} config The settings.
 * @returns {[string, string, string]} Far, near and crowded.
 */
export function netColors(config) {
	const c = pickColors(config, LIME);
	return [c[0], c[Math.min(1, c.length - 1)], c[c.length - 1]];
}

/**
 * A CSS `background` that stands in before the shader starts and without WebGPU: bands of a fine mesh, closing up along
 * the folds (or rings about a funnel's throat), over the ground.
 *
 * @param {DrapedNetConfig} config The settings (`colors`/`palette`, `background`, `shape`, `angle`, `centre`).
 * @returns {string} The CSS background.
 */
export function netStill(config) {
	const o = netSettings(config);
	const [far, near, crowd] = netColors(config).map((c) => toHex(parseColor(c)));
	const ground = o.background;
	const shade = toHex(mixOklab(parseColor(ground), parseColor(far), 0.5));
	if (o.index === 1) {
		const at = `${Math.round(o.centre[0] * 100)}% ${Math.round(o.centre[1] * 100)}%`;
		return [`repeating-radial-gradient(circle at ${at}, ${near}66 0 1px, transparent 1px 9px)`, `radial-gradient(circle at ${at}, ${ground} 10%, ${shade} 60%, ${far} 75%, ${ground} 100%)`, ground].join(', ');
	}
	const across = Math.round(o.angle + 90);
	return [
		`repeating-linear-gradient(${Math.round(o.angle)}deg, ${near}33 0 1px, transparent 1px 8px)`,
		`repeating-linear-gradient(${across}deg, ${near}40 0 1px, transparent 1px 8px)`,
		`linear-gradient(${across}deg, ${shade} 0%, ${ground} 14%, ${shade} 28%, ${far} 32%, ${crowd}99 33%, ${shade} 35%, ${ground} 58%, ${shade} 64%, ${near}99 67%, ${shade} 69%, ${ground} 88%, ${far} 100%)`,
		ground,
	].join(', ');
}

/** What the net's vertices and lines read, as `u.name`. */
const UNIFORMS = {
	res: 'vec2f', // the canvas in its own pixels
	size: 'vec2f', // how much net there is, across and along
	steps: 'vec2f', // strips of it, across and along
	centre: 'vec2f', // a funnel's throat, in heights from the middle, y down
	shape: 'f32',
	beat: 'f32', // the loop so far, in radians
	run: 'f32', // the cells a funnel's rings have travelled
	mesh: 'f32',
	width: 'f32', // the lines, in the canvas's own pixels
	turn: 'f32',
	fold: 'f32',
	gather: 'f32',
	seed: 'f32',
	ink: 'array<vec3f, 3>', // far, near and crowded, in Oklab
	far: 'f32', // the depth where the net is all in its far colour
	faint: 'f32', // and how much of it shows there
	quiet: 'vec4f',
};

/** The FOLDS as the shader's own numbers. */
const WGSL_FOLDS = `const FOLDS = array<vec4f, 3>(${FOLDS.map((f) => `vec4f(${[f.count, f.push, f.sway, f.along].map((n) => n.toFixed(3)).join(', ')})`).join(', ')});
const RUNS = vec3f(${FOLDS.map((f) => f.runs.toFixed(1)).join(', ')});`;

/** The net: where each of its points is (`netAt`, above, is the same in JavaScript), and its lines. */
const NET = `
${WGSL_OKLAB}
${WGSL_QUIET}
const PI = 3.14159265;
${WGSL_FOLDS}

// A place on the net, a across and l along it, in space: heights from the middle, y down, z toward the eye.
fn folds(a: f32, l: f32) -> vec3f {
	var x = a;
	var z = 0.0;
	for (var i = 0; i < 3; i++) {
		let f = FOLDS[i];
		let n = f32(i);
		let k = 2.0 * PI * f.x;
		let way = select(1.0, -1.0, i == 1);
		let at = k * a + f.z * sin(2.0 * PI * f.w * l + u.beat * way + u.seed * (1.3 + n)) + u.beat * RUNS[i] + u.seed * (2.1 + 1.7 * n);
		let open = 0.5 + 0.5 * sin((1.7 + 0.9 * n) * a + 1.1 * l + n * 2.1 + u.seed);
		let push = u.fold * f.y * select(0.1 + open, open * open, i == 2);
		x += push / k * sin(at);
		z += push / k * 1.6 * cos(at);
	}
	let px = x * (1.0 + u.gather * tanh(l * 1.6)) + 0.22 * l * l;
	let y = -(l * cos(${LEAN}) + z * sin(${LEAN}));
	let c = cos(u.turn);
	let s = sin(u.turn);
	return vec3f(c * px - s * y, s * px + c * y, z * cos(${LEAN}));
}
fn funnel(a: f32, l: f32) -> vec3f {
	let th = a / ${LIP};
	let over = PI * 1.15;
	let deep = max(0.0, l - ${ROLL} * over);
	let t = min(l / ${ROLL}, over) - PI * 0.55;
	let inner = ${LIP} - ${ROLL} * sin(PI * 0.6);
	var r = select(${LIP} - ${ROLL} * sin(t), inner * exp(-deep * (0.5 + 3.0 * u.gather)), deep > 0.0);
	var z = select(${ROLL} * cos(t), ${ROLL} * cos(PI * 0.6) - deep, deep > 0.0);
	let ripple = u.fold * 0.05 * exp(-deep * 3.0);
	z += ripple * sin(3.0 * th + u.beat + u.seed) + ripple * 0.7 * sin(5.0 * th - u.beat * 2.0 + u.seed * 2.3);
	r += ripple * 0.5 * sin(2.0 * th - u.beat + u.seed * 1.7);
	let spin = th + 0.9 * deep;
	let q = vec3f(r * cos(spin), r * sin(spin), z);
	let y1 = cos(${TIP[0]}) * q.y - sin(${TIP[0]}) * q.z;
	let z1 = sin(${TIP[0]}) * q.y + cos(${TIP[0]}) * q.z;
	let x2 = cos(${TIP[1]}) * q.x + sin(${TIP[1]}) * z1;
	let z2 = -sin(${TIP[1]}) * q.x + cos(${TIP[1]}) * z1;
	let c = cos(u.turn);
	let s = sin(u.turn);
	return vec3f(c * x2 - s * y1 + u.centre.x, s * x2 + c * y1 + u.centre.y, z2);
}

struct Cloth {
	@builtin(position) pos: vec4f,
	@location(0) cell: vec2f, // where on the net, in cells: a line at every whole number
	@location(1) depth: f32,
}
// Each instance is a strip across the net, its corners in pairs, one on each long side.
@vertex fn vs(@builtin(vertex_index) i: u32, @builtin(instance_index) strip: u32) -> Cloth {
	let at = vec2f(f32(i >> 1u), f32(strip) + f32(i & 1u)) / u.steps;
	let round = u.shape > 0.5;
	let a = (at.x - select(0.5, 0.0, round)) * u.size.x;
	let l = (at.y - select(0.5, 0.0, round)) * u.size.y;
	var p: vec3f;
	if (round) { p = funnel(a, l); } else { p = folds(a, l); }
	let w = (${EYE} - p.z) / ${EYE};
	// (its depth is only for the colours: nothing hides anything)
	return Cloth(vec4f(p.x * 2.0 * u.res.y / u.res.x, -p.y * 2.0, 0.5 * w, w), vec2f(a, l) * u.mesh - vec2f(0.0, u.run), p.z);
}

// How much of a pixel a set of lines covers, one at every whole number of x, which runs fw to a pixel.
fn lines(x: f32, fw: f32) -> f32 {
	let line = clamp(u.width * 0.5 + 0.5 - abs(fract(x + 0.5) - 0.5) / fw, 0.0, 1.0);
	// under two or three pixels apart they can't be told apart: their average
	return mix(line, min(1.0, u.width * fw), smoothstep(0.28, 0.6, fw));
}

@fragment fn fs(cloth: Cloth) -> @location(0) vec4f {
	let dx = dpdx(cloth.cell);
	let dy = dpdy(cloth.cell);
	let fw = max(vec2f(length(vec2f(dx.x, dy.x)), length(vec2f(dx.y, dy.y))), vec2f(1e-5));
	let across = lines(cloth.cell.x, fw.x);
	let along = lines(cloth.cell.y, fw.y);
	let cover = 1.0 - (1.0 - across) * (1.0 - along);
	let near = smoothstep(u.far, 0.25, cloth.depth);
	let crowd = smoothstep(0.25, 1.1, max(fw.x, fw.y) * u.width);
	var lab = mix(u.ink[0], u.ink[1], near);
	lab = mix(lab, u.ink[2], crowd * (0.35 + 0.65 * near));
	let q = cloth.pos.xy / u.res.y - vec2f(0.5 * u.res.x / u.res.y, 0.5);
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, -q.y), u.quiet));
	let alpha = cover * mix(u.faint, 1.0, near) * open;
	return vec4f(fromOklab(lab) * alpha, alpha);
}
`;

/** The ground the net hangs in front of. */
const GROUND = '@fragment fn fs() -> @location(0) vec4f { return vec4f(u.bg, 1.0); }';

/**
 * Hangs the net in an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {DrapedNetConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function drapedNet(el, config) {
	const o = netSettings(config);
	const start = frameNow();
	/** @param {string} c A CSS colour. */
	const lab = (c) => toOklab(parseColor(c));
	let ink = netColors(config).map(lab);
	/** How many pieces across and along: a phone's are bigger. */
	let steps = [1, 1];
	/** @type {import('./pass.js').Pass | undefined} */
	let net;

	const { stage, stop } = createStage(el, {
		shader: GROUND,
		uniforms: { bg: 'vec3f' },
		alpha: false,
		antialias: true, // a fold's edge is the edge of the surface
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow folds: every other frame of a 60 Hz screen is as smooth to the eye
		async setup({ gpu, set, keep }) {
			set({ bg: parseColor(o.background) });
			net = keep(await createPass(gpu, { code: NET, uniforms: UNIFORMS, blend: 'over', samples: 4, topology: 'triangle-strip' }));
			net.set({ shape: o.index, far: FAR[o.index][0], faint: FAR[o.index][1], mesh: o.index === 1 ? Math.round(o.mesh * 2 * Math.PI * LIP) / (2 * Math.PI * LIP) : o.mesh, turn: o.turn, fold: o.fold, gather: o.gather, seed: o.seed });
		},
		resize({ canvas }) {
			const aspect = canvas.width / canvas.height;
			const size = netSize(o, aspect);
			steps = PIECES[NET_SHAPES[o.index]].map((n, i) => Math.ceil((n * size[i]) / (isMobileGpu() ? 1.6 : 1)));
			net?.set({
				res: [canvas.width, canvas.height],
				size,
				steps,
				centre: [(o.centre[0] - 0.5) * aspect, o.centre[1] - 0.5],
				width: o.width * (canvas.width / Math.max(1, el.clientWidth)),
				quiet: quietUniform(config.quiet, aspect),
			});
		},
		after(_, now, dt, render) {
			const turns = (((now - start) / 1000) * Math.max(0, o.speed)) / Math.max(0.1, o.loop);
			net?.set({ beat: 2 * Math.PI * (turns % 1), run: o.index === 1 ? (turns % 1) * RINGS_RUN : 0, ink });
			net?.draw(render, { vertices: 2 * (steps[0] + 1), instances: steps[1] });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!stage.still) el.dataset.effectCycle = String(Math.max(0.1, o.loop) / o.speed);

	const unwatch = watchColors(el, (next) => {
		ink = netColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		delete el.dataset.effectCycle;
	};
}
