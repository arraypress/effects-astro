/**
 * @module @arraypress/effects-astro/silk-ribbon
 *
 * A wide ribbon of satin twisting across a light ground, a soft
 * out-of-focus glow of the same colours behind it. The ribbon is shaded
 * analytically in one pass: it turns about its length, so it narrows to a
 * pinch where it shows its edge and widens where it faces you; soft folds
 * run along it, gathering at each pinch, and a satin sheen picks out
 * every fold as it turns to the light. Its colour runs from the darkest
 * colour in its shadows to the lightest on its highlights, mixed in Oklab.
 *
 * The folds undulate slowly and lean towards the pointer. Reduced motion
 * gets a still frame.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { WGSL_NOISE, WGSL_OKLAB, paletteList, paletteUniform } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} SilkRibbonConfig
 * @property {string[]} [colors] The satin's colours, shaded from the darkest to the lightest whatever their order (default hot pink, coral, peach).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#f6f4f1'] The ground around the ribbon.
 * @property {'right' | 'left' | 'center'} [side='right'] Where the ribbon runs.
 * @property {number} [twist=1] How tightly it turns along its length; 0 lies flat.
 * @property {number} [folds=1] How deep the folds along it are; 0 for flat satin.
 * @property {number} [glow=1] The soft out-of-focus glow behind it; 0 for none.
 * @property {number} [speed=1] How fast the folds move.
 */

/** The default satin: hot pink, coral, peach. */
const COLORS = ['#e2357a', '#f0906a', '#f5d0a4'];

/** Where the ribbon's clock starts, seconds: the first (and the still) frame shows a twist. */
const RIBBON_START = 8;

/** Where each `side` puts the ribbon, as the shader counts it. */
const SIDES = { right: 1, left: -1, center: 0 };

/**
 * Colours sorted dark to light, as the satin shades them.
 *
 * @param {string[]} colors CSS hex colours.
 * @returns {string[]} The first three, darkest first.
 */
const byLightness = (colors) =>
	[0, 1, 2]
		.map((i) => colors[i % colors.length])
		.sort((a, b) => toOklab(parseColor(a))[0] - toOklab(parseColor(b))[0]);

/**
 * The satin's three colours as the shader takes them, darkest first.
 *
 * @param {SilkRibbonConfig} config The settings (`colors`, `palette`).
 * @returns {Float32Array} Nine channels, in Oklab.
 */
function ribbonPalette(config) {
	return paletteUniform(byLightness(pickColors(config, COLORS)));
}

/**
 * The settings, filled with the defaults, with the side's number.
 *
 * @param {SilkRibbonConfig} config The settings.
 * @returns {{ background: string, side: number, twist: number, folds: number, glow: number, speed: number }} The
 *   settings; `side` is 1 for the right, -1 for the left and 0 for the middle.
 */
function ribbonSettings(config) {
	return {
		background: config.background ?? '#f6f4f1',
		side: SIDES[config.side ?? 'right'] ?? 1,
		twist: config.twist ?? 1,
		folds: config.folds ?? 1,
		glow: config.glow ?? 1,
		speed: config.speed ?? 1,
	};
}

/**
 * How the folds lean towards the pointer, easing back when it leaves.
 *
 * @param {HTMLElement} el The element.
 * @param {number} side The side's number (`ribbonSettings`).
 * @returns {(still: boolean) => [number, number]} Eases it on a frame, and gives how far the folds lean and where along
 *   the ribbon (a still never leans).
 */
function ribbonLean(el, side) {
	const lean = { x: 0, at: 0 };
	return (still) => {
		const p = !still && canHover() ? pointerIn(el) : null;
		const goal = p?.inside ? { x: p.x - 0.5, at: p.y - 0.5 } : { x: 0, at: lean.at };
		lean.x += (goal.x - lean.x) * 0.03;
		lean.at += (goal.at - lean.at) * 0.03;
		// The shader mirrors a left-hand ribbon, so the lean is mirrored with it.
		return [side < 0 ? -lean.x : lean.x, lean.at];
	};
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	lean: 'f32',
	leanAt: 'f32',
	side: 'f32',
	twist: 'f32',
	folds: 'f32',
	glow: 'f32',
	ground: 'vec3f',
	pal: 'array<vec3f, 3>',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_NOISE}

// The satin's colour for a shade 0 (in shadow) to 1 (lit), dark to light in Oklab.
fn satin(shade: f32) -> vec3f {
	let k = clamp(shade, 0.0, 1.0);
	if (k < 0.5) { return fromOklab(mix(u.pal[0], u.pal[1], smoothstep(0.0, 0.5, k))); }
	return fromOklab(mix(u.pal[1], u.pal[2], smoothstep(0.5, 1.0, k)));
}

// The ribbon's centre line, across its axis, at a point along it.
fn centre(s: f32, t: f32) -> f32 {
	return 0.1 * sin(s * 2.0 + t * 0.31) + 0.03 * sin(s * 3.3 - t * 0.23) + u.lean * 0.03;
}

// How far the ribbon has turned about its length at a point along it.
fn turn(s: f32, t: f32) -> f32 {
	let lean = u.lean * 0.5 * exp(-(s - u.leanAt) * (s - u.leanAt) * 3.0);
	return u.twist * (1.7 * s + 0.5 * sin(s * 1.3 + t * 0.21)) + 0.8 + 0.6 * sin(t * 0.11) + lean;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom: the ribbon rises, and is lit from above.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let t = u.time;
	// Centred, in units of the height; on a narrow screen, of a shorter
	// height, so the ribbon keeps its shape and fits the width.
	let zoom = min(u.res.x / u.res.y / 1.5, 1.0);
	var p = (frag - 0.5 * u.res) / (u.res.y * zoom);
	let aspect = u.res.x / (u.res.y * zoom);
	p.x *= select(1.0, -1.0, u.side < 0.0);
	// The ribbon's axis leans right as it rises; along it s, across it x.
	let origin = vec2f(abs(u.side) * max(aspect * 0.5 - 0.42, 0.12), 0.0);
	let axis = normalize(vec2f(0.42, 1.0));
	let side = vec2f(axis.y, -axis.x);
	let q = p - origin;
	let s = dot(q, axis);
	let x = dot(q, side);
	let eps = 1.5 / (u.res.y * zoom);

	// The ground, and the glow: a wide blurred ribbon behind, warmer on its
	// near side, as if a second length of the same silk were out of focus.
	var col = u.ground;
	let gx = x - 0.02 - 0.08 * sin(s * 1.4 - t * 0.17);
	let gw = 0.44 + 0.06 * sin(s * 2.1 + t * 0.19);
	let glow = (1.0 - smoothstep(gw - 0.1, gw + 0.3, abs(gx))) * u.glow;
	col = mix(col, satin(0.62 - 0.55 * smoothstep(-0.45, 0.2, gx) + 0.06 * sin(s * 2.0 + t * 0.2)), glow);

	// The ribbon: half its width shows as it turns, never quite none.
	let c = centre(s, t);
	let a = turn(s, t);
	let facing = cos(a);
	let hw = 0.36 * sqrt(facing * facing + 0.004);
	let dx = x - c;
	// A soft shadow on the glow beside the ribbon.
	col *= 1.0 - 0.1 * glow * (1.0 - smoothstep(hw, hw + 0.2, abs(dx - 0.03)));
	let inside = 1.0 - smoothstep(hw - eps, hw + eps, abs(dx));
	if (inside > 0.0) {
		// Across the cloth, -1 to 1, the same thread wherever it turns.
		let v = dx / hw * sign(facing);
		// Folds along the length: their slope tilts the normal about the axis.
		let fold = u.folds * (0.6 * cos(v * 6.5 + s * 1.2 + t * 0.4) + 0.35 * cos(v * 10.0 - s * 2.0 - t * 0.33));
		let phi = a + atan(fold * 1.6);
		// The normal, in screen terms; turned to face the viewer on the back.
		let tilt = -sin(phi) * side * sign(facing) + axis * 0.12 * sin(s * 2.6 + v * 1.5 - t * 0.3);
		let n = normalize(vec3f(tilt, abs(cos(phi))));
		// Light from the upper left, from the upper right on the back, so both faces show their folds.
		let light = normalize(vec3f(-0.8 * sign(facing), 0.3, 0.3));
		let view = vec3f(0.0, 0.0, 1.0);
		// Wrapped light, so no fold goes flat in shadow.
		let diffuse = dot(n, light) * 0.5 + 0.5;
		var k = pow(diffuse, 3.4);
		// Faint streaks woven along the length.
		k += 0.12 * (noise(vec2f(v * 4.0, s * 0.7 + t * 0.03)) - 0.5);
		var silk = satin(k);
		// The satin sheen: a broad glow and a tighter highlight off each fold.
		let nh = max(dot(n, normalize(light + view)), 0.0);
		let sheen = pow(nh, 12.0) * 0.25 + pow(nh, 60.0) * 0.3;
		silk = mix(silk, fromOklab(u.pal[2]) + 0.05, clamp(sheen, 0.0, 1.0));
		// A slightly lighter rolled hem.
		silk = mix(silk, satin(k + 0.25), smoothstep(0.88, 1.0, abs(v)) * 0.5);
		col = mix(col, silk, inside);
	}
	col += (hash(frag + fract(t)) - 0.5) / 255.0 * 1.5;
	return vec4f(col, 1.0);
}
`;

/**
 * Starts a silk ribbon on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {SilkRibbonConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function silkRibbon(el, config) {
	const o = ribbonSettings(config);
	let pal = paletteList(ribbonPalette(config));
	const start = frameNow();
	const leaning = ribbonLean(el, o.side);
	/**
	 * How far the folds lean, and where along the ribbon: worked out on the first frame, then as time passes.
	 *
	 * @type {[number, number] | null}
	 */
	let lean = null;

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		setup({ set }) {
			set({ ground: parseColor(o.background), side: o.side, twist: o.twist, folds: o.folds, glow: o.glow });
		},
		frame({ set, still }, now, dt) {
			if (!lean || dt > 0) lean = leaning(still);
			set({ time: ((now - start) / 1000) * o.speed + RIBBON_START, lean: lean[0], leanAt: lean[1], pal });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		pal = paletteList(ribbonPalette({ colors: next.colors }));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
