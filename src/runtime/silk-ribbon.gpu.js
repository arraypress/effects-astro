/**
 * @module @arraypress/effects-astro/silk-ribbon.gpu
 *
 * A wide ribbon of satin twisting across a light ground (./silk-ribbon.js),
 * drawn with WebGPU: the same settings, the same picture. The settings, the
 * colours and the lean towards the pointer are that file's; here are the
 * shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { ribbonSettings, ribbonPalette, ribbonLean, RIBBON_START } from './silk-ribbon.js';
import { WGSL_NOISE, WGSL_OKLAB, paletteList } from './wgsl.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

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
 * @param {import('./silk-ribbon.js').SilkRibbonConfig} config The settings.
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

	const { stage, stop } = createGpuStage(el, {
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
