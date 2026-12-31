/**
 * @module @arraypress/effects-astro/moire-lines.gpu
 *
 * Fine strings fanned and crossing (./moire-lines.js), drawn with WebGPU: the
 * same settings, the same picture. The settings, the fans, the colours and the
 * still are that file's; here are the shader and what feeds it.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { moireSettings, moireColors, fansIn, turnsAt, MAX_FANS } from './moire-lines.js';
import { WGSL_OKLAB, WGSL_HASH33, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

export { moireStill } from './moire-lines.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	count: 'f32',
	fans: `array<vec4f, ${MAX_FANS}>`, // each fan's point (heights from the middle, y down), its turn and its reach
	spread: 'f32',
	step: 'f32',
	width: 'f32',
	bend: 'f32',
	glow: 'f32',
	fade: 'f32',
	grain: 'f32',
	bg: 'vec3f',
	ink: 'array<vec3f, 3>',
	quiet: 'vec4f',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_HASH33}

// How much of a pixel a fan's lines cover (0–1), times how bright the fan is there.
fn fan(q: vec2f, f: vec4f) -> f32 {
	let turn = f.z;
	let reach = f.w;
	let v = q - f.xy;
	let r = max(length(v), 1e-4);
	var th = atan2(v.y, v.x) - turn - u.bend * (r - reach) + 3.14159265;
	th = th - 6.2831853 * floor(th / 6.2831853) - 3.14159265;
	let hw = u.spread * 0.5;
	var env = 1.0 - smoothstep(hw * 0.55, hw, abs(th));
	env *= (1.0 - u.glow) + u.glow * exp(-th * th / (hw * hw * 0.2));
	let along = (r - reach) / 0.6;
	env *= (1.0 - u.fade) + u.fade * exp(-along * along);
	// radians a pixel, across the lines
	let perPx = sqrt(1.0 / (r * r) + u.bend * u.bend) / u.res.y;
	let dist = abs(fract(th / u.step + 0.5) - 0.5) * u.step / perPx;
	let gap = u.step / perPx;
	let line = clamp(u.width * 0.5 + 0.5 - dist, 0.0, 1.0);
	let even = min(1.0, u.width / gap);
	return mix(even, line, smoothstep(1.6, 3.5, gap)) * env;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let q = px / u.res.y - vec2f(0.5 * aspect, 0.5);
	let a = fan(q, u.fans[0]);
	let b = fan(q, u.fans[1]);
	var c = 0.0;
	if (u.count > 2.5) { c = fan(q, u.fans[2]); }
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(q.x, -q.y), u.quiet));
	var lab = u.bg;
	lab = mix(lab, u.ink[0], a * open);
	lab = mix(lab, u.ink[1], b * open);
	lab = mix(lab, u.ink[0], c * open);
	lab = mix(lab, u.ink[2], clamp(a * b + b * c + a * c, 0.0, 1.0) * open);
	var col = fromOklab(lab);
	col += (hash33(vec3f(px, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the fans on an element: a canvas inside it (its first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./moire-lines.js').MoireLinesConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function moireLines(el, config) {
	const o = moireSettings(config);
	/**
	 * A colour as the shader takes it.
	 *
	 * @param {string} c A CSS colour.
	 * @returns {[number, number, number]} It in Oklab.
	 */
	const lab = (c) => toOklab(parseColor(c));
	let inks = moireColors(config).map(lab);
	const start = frameNow();
	const spread = (o.spread * Math.PI) / 180;
	let aspect = 0.8;
	/** The fans' points and reaches, for the canvas's shape. */
	let points = fansIn(o, aspect);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // the fans turn slowly: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			set({
				count: o.fans.length,
				spread,
				step: spread / Math.max(1, o.lines),
				bend: o.bend,
				glow: Math.min(1, Math.max(0, o.glow)),
				fade: Math.min(1, Math.max(0, o.fade)),
				grain: o.grain,
				bg: lab(o.background),
			});
		},
		resize({ set, canvas }) {
			aspect = canvas.width / canvas.height;
			points = fansIn(o, aspect);
			set({
				// the lines' width in the canvas's own pixels
				width: o.width * (canvas.width / Math.max(1, el.clientWidth)),
				quiet: quietUniform(config.quiet, aspect),
			});
		},
		frame({ set }, now) {
			const time = ((now - start) / 1000) * Math.max(0, o.speed);
			const turns = turnsAt(o, aspect, time);
			set({ time, ink: inks, fans: Array.from({ length: MAX_FANS }, (_, i) => (points[i] ? [points[i].x, points[i].y, turns[i], points[i].reach] : [0, 0, 0, 0])) });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!stage.still) el.dataset.effectCycle = String(Math.max(1, o.loop) / o.speed);

	const unwatch = watchColors(el, (next) => {
		inks = moireColors({ colors: next.colors }).map(lab);
		if (stage.still) stage.redraw();
	});
	return () => {
		delete el.dataset.effectCycle;
		stop();
		unwatch();
	};
}
