/**
 * @module @arraypress/effects-astro/radiant-glass
 *
 * A cluster of frosted glass tiles, lit from behind: big soft lights drift
 * behind the glass, and each tile shows them heavily blurred and bent, so
 * it glows from inside while the ground and the gaps between the tiles
 * stay dark. Each tile has a thin rim, cool on one side and warm on the
 * other, and a soft halo of its own light round it.
 *
 * One pass and no textures: the tiles are rounded-box distance fields,
 * and the lights are gaussians, so frosting one is only widening it (a
 * blurred gaussian is a wider gaussian). Each light is a long streak
 * with a different colour along each side, as a lens splits white light;
 * they mix in Oklab and run to the hot colour where they gather, and the
 * result is dithered so the long gradients do not band.
 *
 * The lights drift on their own and shift with the pointer. Reduced
 * motion gets a still frame.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { WGSL_NOISE, WGSL_OKLAB } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} RadiantGlassConfig
 * @property {string[]} [colors] The lights' colours, the last the hot colour where they gather (default amber, blue, white).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`. Its colours light the glass; its glint is the hot colour.
 * @property {string} [background='#060818'] The ground.
 * @property {'cross' | 'diagonal' | 'single'} [layout='cross'] The tiles: four in a plus, three on a slant, or one large.
 * @property {'diamond' | 'square' | 'circle'} [shape='diamond'] Each tile's shape: a rounded square on its corner, square on, or round.
 * @property {'left' | 'right'} [side='left'] Which side the cluster sits on, leaving the other for the copy.
 * @property {number} [size=1] The cluster's size; 1 fills the height.
 * @property {number} [frost=1] How blurred the light through the glass is; 0 for clear.
 * @property {number} [glow=1] How strong the halo round each tile is; 0 for none.
 * @property {number} [rim=1] How bright the rim line is; 0 for none.
 * @property {number} [speed=1] How fast the lights drift.
 */

/** The default lights: amber, blue, and white where they gather. */
const COLORS = ['#ffb27a', '#4a68ff', '#fbf7ff'];

/** Each layout's tiles: x, y in units of the cluster, and a size. */
const LAYOUTS = {
	cross: [
		[0.355, 0, 1],
		[0, 0.355, 1],
		[0, -0.355, 1],
		[-0.355, 0, 1],
	],
	diagonal: [
		[-0.2, 0.34, 0.9],
		[0.14, -0.02, 1.05],
		[0.48, -0.38, 0.9],
	],
	single: [[0.12, 0, 1.7]],
};

/** Each shape: its turn in radians, and its corners' radius as a share of its half size. */
const SHAPES = {
	diamond: [Math.PI / 4, 0.38],
	square: [0, 0.3],
	circle: [0, 1],
};

/** Where the lights' clock starts, seconds: they sit well there, and a still frame stays there. */
const RADIANT_START = 8;

/**
 * The settings as the shader takes them, filled with the defaults.
 *
 * @param {RadiantGlassConfig} config The settings.
 * @returns {{ ground: string, tiles: number[][], count: number, flip: number, angle: number, round: number, frost: number, glow: number, rim: number, size: number, speed: number }}
 *   The settings: four tiles (x, y and size; the last ones empty), how many there are, and `flip`, -1 when everything
 *   mirrors because the cluster is on the right.
 */
function radiantSettings(config) {
	const tiles = LAYOUTS[config.layout ?? 'cross'] ?? LAYOUTS.cross;
	const [angle, round] = SHAPES[config.shape ?? 'diamond'] ?? SHAPES.diamond;
	const flip = config.side === 'right' ? -1 : 1;
	return {
		ground: config.background ?? '#060818',
		tiles: [0, 1, 2, 3].map((i) => (tiles[i] ? [tiles[i][0] * flip, tiles[i][1], tiles[i][2]] : [0, 0, 0])),
		count: tiles.length,
		flip,
		angle,
		round,
		frost: config.frost ?? 1,
		glow: config.glow ?? 1,
		rim: config.rim ?? 1,
		size: config.size ?? 1,
		speed: config.speed ?? 1,
	};
}

/**
 * The effect's colours, the hot one last.
 *
 * @param {RadiantGlassConfig} config The settings (`colors`, `palette`).
 * @returns {string[]} The colours.
 */
function radiantColors(config) {
	return pickColors(config, COLORS, (p) => [...p.colors, p.glint]);
}

/**
 * The lights and the hot colour as the shader takes them, in Oklab: up
 * to four lights (repeated to fill), then the hot colour.
 *
 * @param {string[]} list The colours, the hot one last.
 * @returns {{ lights: number[][], hot: number[] }} Four lights, and the hot colour.
 */
function radiantLights(list) {
	const lights = list.length > 1 ? list.slice(0, -1) : list;
	return {
		lights: [0, 1, 2, 3].map((i) => toOklab(parseColor(lights[i % lights.length]))),
		hot: toOklab(parseColor(list[list.length - 1])),
	};
}

/**
 * Where the cluster sits: it fills the height on a wide screen and shrinks on a narrow one, its middle a little in from
 * the edge so the outer tile is cropped.
 *
 * @param {{ size: number, flip: number }} o The settings (`radiantSettings`).
 * @param {number} aspect The canvas's width over its height.
 * @returns {{ center: [number, number], unit: number }} Its middle (centred, in heights) and its size.
 */
function radiantPlace(o, aspect) {
	const unit = o.size * Math.min(1, Math.max(0.5, aspect / 1.68));
	const x = 0.385 * unit - aspect / 2;
	return { center: [x * o.flip, 0], unit };
}

/**
 * How far the lights have shifted with the pointer.
 *
 * @param {HTMLElement} el The element.
 * @returns {(still: boolean) => [number, number]} Eases it on a frame, and gives the shift (x right, y up; a still
 *   never shifts).
 */
function radiantPointer(el) {
	const ptr = { x: 0, y: 0 };
	return (still) => {
		const p = !still && canHover() ? pointerIn(el) : null;
		const goal = p?.inside ? { x: (p.x - 0.5) * 0.3, y: (p.y - 0.5) * 0.3 } : { x: 0, y: 0 };
		ptr.x += (goal.x - ptr.x) * 0.03;
		ptr.y += (goal.y - ptr.y) * 0.03;
		return [ptr.x, ptr.y];
	};
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ptr: 'vec2f',
	ground: 'vec3f',
	lights: 'array<vec3f, 4>',
	hot: 'vec3f',
	center: 'vec2f',
	flip: 'f32',
	unit: 'f32',
	tiles: 'array<vec3f, 4>',
	count: 'f32',
	angle: 'f32',
	round: 'f32',
	frost: 'f32',
	glow: 'f32',
	rim: 'f32',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_NOISE}

// A rounded box's signed distance and its outward direction, in the box's frame.
fn roundBox(q: vec2f, b: f32, r: f32) -> vec3f {
	let s = sign(q);
	let e = abs(q) - b + r;
	let beyond = max(e, vec2f(0.0));
	let lo = length(beyond);
	var n = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), e.x > e.y);
	if (lo > 0.0) { n = beyond / lo; }
	return vec3f(lo + min(max(e.x, e.y), 0.0) - r, n * s);
}

// The lights at a point, widened by a blur: their weighted colour (Oklab) and their sum.
// Each is a long soft streak turning slowly; blurring one only widens it.
fn lights(x: vec2f, blur: f32) -> vec4f {
	var lab = vec3f(0.0);
	var total = 0.0;
	var sharp = 0.0;
	let bb = blur * blur;
	for (var i = 0; i < 5; i++) {
		let k = f32(i);
		let first = i == 0;
		// The first, the broadest and strongest, keeps to the tile nearest the copy.
		let home = vec2f(cos(k * 2.4) * u.flip, sin(k * 2.4)) * (0.2 + 0.1 * (k % 2.0));
		let drift = vec2f(sin(u.time * (0.21 + k * 0.037) + k * 1.7), cos(u.time * (0.17 + k * 0.029) + k * 2.3)) * select(0.2, 0.1, first);
		// Each leans its own way with the pointer, so the light shifts within the tiles rather than leaving them.
		let at = u.center + (home + drift + u.ptr * ((k % 2.0) - 0.5) * (0.8 + k * 0.2)) * u.unit;
		let turn = k * 1.1 + u.time * (0.05 + k * 0.013);
		let d = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn)) * (x - at);
		var v = select(vec2f(0.17 + 0.04 * (k % 3.0), 0.07 + 0.02 * (k % 2.0)), vec2f(0.2, 0.12), first) * u.unit;
		v *= v;
		let w = v + bb;
		let weight = exp(-0.5 * dot(d * d, 1.0 / w)) * sqrt(v.x * v.y / (w.x * w.y)) * select(1.0, 1.4, first);
		// Two colours, one along each long side, as a lens splits white light;
		// weighted to the strongest light more than its share, so two meet without going grey.
		let tint = mix(u.lights[i % 4], u.lights[(i + 1) % 4], smoothstep(-1.2, 1.2, d.y / sqrt(w.y)));
		lab += tint * weight * weight;
		sharp += weight * weight;
		total += weight;
	}
	return vec4f(lab / max(sharp, 1e-6), total);
}

// The lights as colour: their mix, running to the hot colour as they strengthen, at their strength.
fn shade(l: vec4f, gain: f32) -> vec3f {
	let s = l.a * gain;
	// Richer where it is dim, so a fading light glows rather than greys or browns.
	let rich = 1.0 + 0.45 * (1.0 - smoothstep(0.1, 0.9, s));
	var lab = l.rgb * vec3f(1.0, rich, rich);
	lab = mix(lab, u.hot, smoothstep(0.55, 1.5, s) * 0.9);
	// A steep curve: a light holds its colour, then falls away to dark.
	return fromOklab(lab) * (1.0 - exp(-pow(s, 1.6) * 2.6));
}

// Where the glass at a point of a tile looks: a touch magnified, and drawn
// in toward the cluster's middle, so every tile sees the lights.
fn view(x: vec2f, c: vec2f) -> vec2f { return u.center + (c - u.center) * 0.7 + (x - c) * 0.82; }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom, as the tiles, the lights and the pointer are measured.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let p = (frag - 0.5 * u.res) / u.res.y;
	let px = 1.0 / u.res.y;
	let cs = cos(u.angle);
	let sn = sin(u.angle);
	let toTile = mat2x2f(cs, -sn, sn, cs);

	// The nearest tile: its distance, outward direction and centre; and how far the next one is.
	var d = 1e3;
	var next = 1e3;
	var n = vec2f(0.0);
	var c = u.center;
	for (var i = 0; i < 4; i++) {
		if (f32(i) >= u.count) { break; }
		let at = u.center + u.tiles[i].xy * u.unit;
		let b = 0.194 * u.unit * u.tiles[i].z;
		let t = roundBox(toTile * (p - at), b, b * u.round);
		if (t.x < d) {
			next = d;
			d = t.x;
			n = t.yz;
			c = at;
		} else {
			next = min(next, t.x);
		}
	}
	n = n * toTile;

	var col = u.ground;
	// The halo: the light just inside the nearest edge, spread and fading away
	// from it; none in the gaps, where another tile is about as near.
	if (d > 0.0) {
		let edge = p - n * d;
		let halo = shade(lights(view(edge, c), 0.16 * u.unit), 1.0);
		let open = smoothstep(0.0, 0.16 * u.unit, next - d);
		col += halo * exp(-d / (0.055 * u.unit)) * 0.38 * open * u.glow;
	}
	// Through the glass: the lights behind, frosted, and bent outward near the
	// edge, so the rim gathers light from beyond it. Only where there is glass.
	if (d < px) {
		let inner = max(-d, 0.0);
		var bend = 1.0 - clamp(inner / (0.07 * u.unit), 0.0, 1.0);
		bend *= bend;
		let look = view(p, c) + n * bend * 0.09 * u.unit;
		var glass = shade(lights(look, 0.04 * u.frost * u.unit), 1.0);
		// A dark seam just inside the rim, where the glass turns away.
		glass *= mix(0.4, 1.0, smoothstep(0.0, 0.009 * u.unit, inner));
		glass += u.ground;
		// The rim: a hairline, cool on the edges facing away from the copy, warm on
		// those facing it, and brighter where the light behind is.
		let line = 1.0 - smoothstep(0.0, 1.4 * px, abs(d + 0.8 * px));
		if (line > 0.0) {
			let face = dot(n, normalize(vec2f(u.flip, 0.45))) * 0.5 + 0.5;
			let rimCol = fromOklab(mix(u.lights[1], u.lights[0], smoothstep(0.2, 0.8, face)));
			glass += (rimCol + shade(lights(p, 0.12 * u.unit), 1.0)) * 0.7 * line * u.rim;
		}
		col = mix(col, glass, 1.0 - smoothstep(-px, px, d));
	}

	col += (hash(frag + fract(u.time * 7.0)) - 0.5) * (1.5 / 255.0);
	return vec4f(col, 1.0);
}
`;

/**
 * Starts radiant glass on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {RadiantGlassConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function radiantGlass(el, config) {
	const o = radiantSettings(config);
	const start = frameNow();
	const shifting = radiantPointer(el);
	/**
	 * How far the lights have shifted with the pointer: worked out on the first frame, then as time passes.
	 *
	 * @type {[number, number] | null}
	 */
	let ptr = null;
	let lab = radiantLights(radiantColors(config));

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		setup({ set }) {
			set({
				ground: parseColor(o.ground),
				tiles: o.tiles,
				count: o.count,
				flip: o.flip,
				angle: o.angle,
				round: o.round,
				frost: o.frost,
				glow: o.glow,
				rim: o.rim,
			});
		},
		resize({ set, canvas }) {
			set(radiantPlace(o, canvas.width / canvas.height));
		},
		frame({ set, still }, now, dt) {
			if (!ptr || dt > 0) ptr = shifting(still);
			set({ time: RADIANT_START + (still ? 0 : ((now - start) / 1000) * o.speed), ptr, ...lab });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		lab = radiantLights(next.glint ? [...next.colors, next.glint] : next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
