/**
 * @module @arraypress/effects-astro/fluted-bokeh.gpu
 *
 * Stage lights seen through fluted glass or a wall of glass blocks
 * (./fluted-bokeh.js), drawn with WebGPU: the same settings, the same
 * picture. The settings, the lights, the glass's measures and the still are
 * that file's; here are the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { bokehSettings, bokehLights, bokehLightAt, bokehColors, blockExposure, BOKEH_BLOCK, BOKEH_TONE, MAX_LIGHTS } from './fluted-bokeh.js';
import { WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { bokehStill } from './fluted-bokeh.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	mode: 'f32',
	flutes: 'f32',
	squeeze: 'f32',
	disp: 'f32',
	streak: 'f32',
	seams: 'f32',
	grain: 'f32',
	bg: 'vec3f',
	quiet: 'vec4f',
	lightAt: `array<vec4f, ${MAX_LIGHTS}>`, // each light's centre and 1.4 over its radius squared (bokehLightAt)
	lightCol: `array<vec3f, ${MAX_LIGHTS}>`,
	count: 'f32',
	glow: 'f32',
	aspect: 'f32',
};

/**
 * WGSL for the lights: each light's glow is a product of one falloff
 * across and one down, so the three colours and the three upright taps of
 * the smear cost a handful of falloffs a light and not one a tap.
 * `reedsAt` is the same sum as `bokehAt` in ./fluted-bokeh.js; `blocksAt`
 * is that sum with each light's heart lifted (BOKEH_TONE.core), for the tone
 * curve to bring back.
 */
const WGSL_LIGHTS = `
// Through upright reeds: red, green and blue seen at three places across (sx), each smeared upright over three taps
// (weights a half and two quarters). Six falloffs a light stand for the nine the taps would take.
fn reedsAt(sx: vec3f, y: f32, streak: f32) -> vec3f {
	var c = vec3f(0.0);
	for (var i = 0; i < ${MAX_LIGHTS}; i++) {
		if (f32(i) >= u.count) { break; }
		let l = u.lightAt[i];
		let dx = (sx - l.x) * u.aspect;
		let dy = vec3f(y, y + streak, y - streak) - l.y;
		let across = exp(-dx * dx * l.z);
		let down = exp(-dy * dy * l.z);
		c += u.lightCol[i] * across * dot(down, vec3f(0.5, 0.25, 0.25));
	}
	return c * u.glow;
}

// What a block shows of the lights: the light through the glass, and the halo of what the glass and the air scatter.
struct BlockLight { lit: vec3f, halo: vec3f }

// Through a glass block: red, green and blue each seen at its own place (sx, sy), smeared upright the same way, with a
// hot core (a light is far brighter at its heart than a screen can show; the tone curve brings it back as near white).
// And at the pixel itself (s), unbent, the light spread a little wider: what the glass and the air scatter (halo).
// Thirteen falloffs a light, where a tap for each colour and each smear, and the halo, would take twenty-eight.
fn blocksAt(sx: vec3f, sy: vec3f, s: vec2f, streak: f32) -> BlockLight {
	var c = vec3f(0.0);
	var halo = vec3f(0.0);
	for (var i = 0; i < ${MAX_LIGHTS}; i++) {
		if (f32(i) >= u.count) { break; }
		let l = u.lightAt[i];
		let dx = (sx - l.x) * u.aspect;
		let dy = sy - l.y;
		let up = dy + streak;
		let dn = dy - streak;
		let g = exp(-dx * dx * l.z) * (exp(-dy * dy * l.z) * 0.5 + (exp(-up * up * l.z) + exp(-dn * dn * l.z)) * 0.25);
		c += u.lightCol[i] * g * (1.0 + CORE * g * g);
		let d = vec2f((s.x - l.x) * u.aspect, s.y - l.y);
		halo += u.lightCol[i] * exp(-dot(d, d) * l.z * 0.6);
	}
	return BlockLight(c * u.glow, halo * u.glow);
}
`;

/** The fragment shader, in WGSL. */
const SHADER = `
// How the light behind the glass is toned: its core, its gain and its toe (BOKEH_TONE in ./fluted-bokeh.js).
const CORE: f32 = ${BOKEH_TONE.core};
const GAIN: f32 = ${BOKEH_TONE.gain};
const TOE: f32 = ${BOKEH_TONE.toe};
${WGSL_QUIET}
${WGSL_HASH33}
${WGSL_LIGHTS}

// Where in its cell a share sits (−1 to 1) and the cell's centre, for a cell count across.
fn cellOf(x: f32, n: f32) -> vec2f {
	let w = 1.0 / n;
	let i = floor(x / w);
	return vec2f((x / w - i) * 2.0 - 1.0, (i + 0.5) * w);
}

// Light as film answers it: a toe (dim light falls away deep and saturated, not grey-brown) and a shoulder (a hot core
// rolls off through its colour to near white, never a clipped flat patch).
fn tone(light: vec3f) -> vec3f {
	let lum = dot(light, vec3f(0.3333));
	var x = max(lum + (light - lum) * (1.0 + 0.35 / (1.0 + 4.0 * lum)), vec3f(0.0)); // dim light keeps its colour
	x += lum * lum * 0.05; // the brightest light spills into every channel
	return 1.0 - exp(-pow(x * GAIN, vec3f(TOE)));
}
// How much to turn the light down for it to show a share (open, 0–1) as bright: the tone curve, undone. Dimmed in light
// and not on the screen, a hot core under the copy falls back into its colour; dimmed on the screen it would be a grey veil.
fn dimmer(light: f32, open: f32) -> f32 {
	let lum = clamp(light, 1e-3, 8.0);
	let shown = (1.0 - exp(-pow(lum * GAIN, TOE))) * open;
	return pow(-log(1.0 - shown), 1.0 / TOE) / (GAIN * lum);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let s = px / u.res;
	let q = vec2f((s.x - 0.5) * u.res.x / u.res.y, 0.5 - s.y);
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(q, u.quiet));
	var col: vec3f;
	if (u.mode < 0.5) {
		let cx = cellOf(s.x, u.flutes);
		let hw = 0.5 / u.flutes;
		// each flute shows a squeezed slice about its centre; red and blue squeezed a little differently
		let sr = cx.y + cx.x * hw * u.squeeze * (1.0 + u.disp);
		let sg = cx.y + cx.x * hw * u.squeeze;
		let sb = cx.y + cx.x * hw * u.squeeze * (1.0 - u.disp);
		col = reedsAt(vec3f(sr, sg, sb), s.y, u.streak);
		var seam = 1.0 - u.seams * 0.35 * (1.0 - cos(cx.x * 1.5707963));
		seam += u.seams * 0.3 * (1.0 - smoothstep(-1.0, -0.86, cx.x));
		seam -= u.seams * 0.35 * smoothstep(0.86, 1.0, cx.x);
		col = mix(u.bg, u.bg + col * max(seam, 0.0), open);
	} else {
		// a wall of pressed-glass blocks, as near square as whole rows allow
		let n = vec2f(u.flutes, max(1.0, floor(u.flutes * u.res.y / u.res.x + 0.5)));
		let g = s * n;
		let id = floor(g);
		let k = (g - id) * 2.0 - 1.0; // where in its block, −1 to 1
		let mid = (id + 0.5) / n;
		let hc = 0.5 / n;
		let aa = 2.0 * n.x / u.res.x; // one pixel, in k: every edge below is at least this soft
		let rnd = hash33(vec3f(id, 7.0)); // each block its own piece of glass

		// the face is a pillow: a squircle's level sets (smooth all the way round, no crease on the diagonals)
		let k2 = k * k;
		let e = sqrt(sqrt(dot(k2, k2)));
		let dir = k * k2 / max(e * e * e, 1e-4);
		var roll = max(e - ${BOKEH_BLOCK.flat}, 0.0) / ${1 - BOKEH_BLOCK.flat};
		roll *= roll;
		var bend = k * (u.squeeze * ${BOKEH_BLOCK.slice}) + dir * (u.squeeze * ${BOKEH_BLOCK.reach} * roll);

		// the block's edge, rounded at the corners, a thin joint between it and the next
		let qd = abs(k) - ${1 - BOKEH_BLOCK.joint - BOKEH_BLOCK.round};
		let sd = length(max(qd, vec2f(0.0))) + min(max(qd.x, qd.y), 0.0) - ${BOKEH_BLOCK.round};
		let glass = 1.0 - smoothstep(-aa, aa, sd);
		let rim = smoothstep(-${BOKEH_BLOCK.border} - aa, -${BOKEH_BLOCK.border} + aa, sd); // the solid border where the two halves are fused

		// pressed glass is never flat: two crossed waves, their slope bending the view, their crests gathering light
		let ph = rnd.xy * 6.2831853;
		let wa = k.x * 3.4 + k.y * 1.3 + ph.x;
		let wb = k.y * 3.9 - k.x * 0.9 + ph.y;
		let calm = 1.0 - rim;
		bend += (cos(wa) * vec2f(3.4, 1.3) + 0.7 * cos(wb) * vec2f(-0.9, 3.9)) * (0.024 * calm);
		let gather = 1.0 + 0.065 * calm * (sin(wa) + 0.7 * sin(wb));

		// red, green and blue each bent a little more or less, so the picture parts where the glass is steep: at the rim
		let part = u.disp * 0.35;
		let parted = vec3f(1.0 + part, 1.0, 1.0 - part);
		let seen = blocksAt(mid.x + hc.x * bend.x * parted, mid.y + hc.y * bend.y * parted, s, u.streak);
		let halo = seen.halo;
		var lit = seen.lit * gather * (0.94 + 0.12 * rnd.z) * (1.0 - 0.15 * rim);
		// light caught in the glass leaves at its edges, and a little hangs in the air over the joints
		lit += halo * (0.1 + 0.25 * rim);
		let joint = clamp(u.seams * 3.2, 0.0, 1.0);
		lit = mix(mix(lit, halo * 0.4, joint), lit, glass);

		// the room's light on the glass: a fine line along each block's upper edges, brighter near the lamps
		let fine = max(aa * 1.25, 0.03);
		let edge = (sd + fine) / fine;
		let line = exp(-edge * edge) * glass;
		let facing = -(dir.x * 0.5 + dir.y * 0.87);
		let around = dot(halo, vec3f(0.3333));
		let catches = line * min(1.0, 0.04 / fine) * (max(facing, 0.0) + 0.25 * max(-facing, 0.0));
		lit += u.seams * 0.7 * (halo + around) * catches;

		lit = max(lit, vec3f(0.0));
		if (open < 0.999) { lit *= dimmer(dot(lit, vec3f(0.3333)), open); }
		col = u.bg + (1.0 - u.bg) * tone(lit);
		// and a breath of it in the dark, so the wall is still a wall where no lamp reaches
		col += u.seams * 0.11 * catches * open * vec3f(0.85, 0.92, 1.0);
	}
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the lights and the glass on an element: a canvas inside it (its
 * first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./fluted-bokeh.js').FlutedBokehConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function flutedBokeh(el, config) {
	const o = bokehSettings(config);
	const lights = bokehLights(config);
	/** The slots of the shader's list of lights, the last ones empty. */
	const slots = Array.from({ length: MAX_LIGHTS }, (_, i) => lights[i]);
	/** Each slot's colour, 0–1, from the effect's colours. */
	const lit = (/** @type {string[]} */ colors) => slots.map((l) => (l ? parseColor(colors[l.color % colors.length]) : [0, 0, 0]));
	let lightCol = lit(bokehColors(config));
	const start = frameNow();
	let aspect = 0.8;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				mode: o.modeIndex,
				flutes: Math.max(1, o.flutes),
				squeeze: o.squeeze,
				disp: o.dispersion,
				streak: o.streak,
				seams: o.seams,
				grain: o.grain,
				count: lights.length,
				bg: parseColor(o.background),
			});
		},
		resize({ set }) {
			aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			set({ aspect, glow: o.glow * blockExposure(config, aspect), quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			const time = ((now - start) / 1000) * Math.max(0, o.speed);
			set({ time, lightAt: slots.map((l) => (l ? [...bokehLightAt(o, l, time, aspect), 0] : [0, 0, 0, 0])), lightCol });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		lightCol = lit(bokehColors({ colors: next.colors }));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
