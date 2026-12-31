/**
 * @module @arraypress/effects-astro/dot-surface.gpu
 *
 * A halftone sea (./dot-surface.js), drawn with WebGPU. The sheet's grid, its
 * settings and what moves it are that file's; here are the shader and what
 * feeds it.
 *
 * One draw a frame: every dot is placed, lit and sized on the GPU, crisp and
 * anti-aliased at any pixel ratio, sized in CSS px. Where there are no dots
 * the canvas is transparent.
 */

import { createGpuStage } from './gpu-stage.js';
import { createGpuPoints, WGSL_PROJECT } from './points.gpu.js';
import { surfaceSettings, sheetMotion, sheetGrid, gradientUniform, MAX_COLORS, MAX_RINGS, RING_SPEED } from './dot-surface.js';
import { WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { quietUniform } from './glsl.js';
import { canHover } from './device.js';
import { pointerIn, pressAt } from './pointer.js';
import { watchColors } from './mount.js';

export { MAX_COLORS, sheetDepth, sheetAt, sheetGrid, gradientUniform } from './dot-surface.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ratio: 'f32',
	tilt: 'f32',
	amp: 'f32',
	dot: 'f32',
	light: 'vec3f',
	ink: `array<vec3f, ${MAX_COLORS}>`,
	inks: 'f32',
	across: 'f32',
	pointer: 'vec4f',
	rings: `array<vec4f, ${MAX_RINGS}>`,
	quiet: 'vec4f',
};

/**
 * Each dot: placed on the rolling sheet, lit, sized and coloured. `p` is
 * (x, z, depth 0–1, across 0–1) from `sheetGrid`.
 */
const DOT = `
${WGSL_PROJECT}
${WGSL_OKLAB}
${WGSL_QUIET}

// One Gerstner swell: direction, wavelength, height (a share of the whole)
// and how fast it runs. Adds its height and slope to h, and its orbit to d.
fn swell(at: vec2f, dir: vec2f, len: f32, amp: f32, rate: f32, phase: f32, h: ptr<function, vec3f>, d: ptr<function, vec2f>) {
	let k = 6.2831853 / len;
	let a = dot(at, dir) * k - u.time * rate + phase;
	let s = sin(a);
	let c = cos(a);
	*h += vec3f(amp * s, amp * k * c * dir);
	// The orbit: towards the crest as it passes, so crests gather dots.
	*d += dir * (amp * 0.8 * c);
}

// The gradient's colour at t, 0–1, in Oklab.
fn ink(t: f32) -> vec3f {
	let x = clamp(t, 0.0, 1.0) * (u.inks - 1.0);
	let i = min(floor(x), max(u.inks - 2.0, 0.0));
	return mix(u.ink[u32(i)], u.ink[u32(i) + 1u], x - i);
}

fn particle(p: vec4f) -> Particle {
	let at = p.xy;
	// The swells: h is (height, slope across, slope back), in units of u.amp.
	var h = vec3f(0.0);
	var d = vec2f(0.0);
	swell(at, vec2f(0.55, 0.84), 1.55, 0.40, 0.24, 0.0, &h, &d);
	swell(at, vec2f(0.96, -0.28), 2.3, 0.30, 0.17, 1.7, &h, &d);
	swell(at, vec2f(-0.5, 0.87), 1.05, 0.19, 0.29, 4.1, &h, &d);
	swell(at, vec2f(0.12, -0.99), 0.72, 0.11, 0.36, 2.3, &h, &d);
	h *= u.amp;
	d *= u.amp;
	var glow = 0.0;

	// The pointer's swell: a soft mound with a faint ring round it.
	let toP = at - u.pointer.xy;
	let dp = length(toP);
	let mound = exp(-dp * dp / (u.pointer.w * u.pointer.w)) * u.pointer.z;
	let ring = 1.0 + 0.25 * cos(dp * 14.0 - u.time * 2.2);
	h += vec3f(mound * 0.08 * ring, toP * (-2.0 / (u.pointer.w * u.pointer.w)) * mound * 0.08);
	let lift = mound * 0.22;

	// The click rings: a crest running outward, widening and fading.
	for (var n = 0; n < ${MAX_RINGS}; n++) {
		let r = u.rings[n];
		if (r.w <= 0.0) { continue; }
		let off = at - r.xy;
		let dist = length(off) + 1e-4;
		let radius = r.z * ${RING_SPEED.toFixed(2)};
		let width = 0.09 + r.z * 0.05;
		let o = (dist - radius) / width;
		if (abs(o) > 3.0) { continue; }
		let g = exp(-o * o) * r.w;
		h += vec3f(g * 0.035, (off / dist) * (-2.0 * o / width) * g * 0.035);
		// Dots are pushed out ahead of the crest and drawn back behind it: the grid visibly bends as it passes.
		d += (off / dist) * (-o * g * 0.03);
		glow += g;
	}

	// Lighting: how far the slope turns the sheet towards the light, from flat.
	let n = normalize(vec3f(-h.y, 1.0, -h.z));
	let L = normalize(u.light);
	let lit = 0.48 + (dot(n, L) - L.y) * 2.1 + h.x * 2.0 + lift;
	let b = min(1.0, smoothstep(0.0, 1.0, lit) + glow * 0.5);

	// Place it: on the sheet, turned towards the camera, in perspective.
	let v = rotateX(vec3f(at.x + d.x, h.x, at.y + d.y), -u.tilt);
	let aspect = u.res.x / u.res.y;
	let pos = project(v, aspect);
	let ndc = pos.xy / pos.w;

	// Fading out: into the distance, towards the sides, and in the quiet area.
	let quiet = mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f(ndc.x * aspect, ndc.y) * 0.5, u.quiet));
	let fade = (1.0 - smoothstep(0.4, 1.0, p.z)) * (1.0 - smoothstep(0.62, 1.04, abs(ndc.x))) * quiet;

	// Size: from a pinpoint in the troughs to the full dot on a lit crest,
	// nearer dots larger. Below a pixel and a half the dot stays that
	// size and fades instead, so pinpoints stay round rather than flicker.
	let size = u.dot * mix(0.2, 1.0, b * (0.4 + 0.6 * b)) * (1.0 + 0.3 * min(glow, 1.0)) * mix(0.55, 1.0, fade) / pos.w * u.ratio;
	let shown = max(size, 1.5 * u.ratio);
	let alpha = mix(0.3, 1.0, b) * fade * (size / shown) * (size / shown);

	// Colour: the gradient, lightened a touch on the brightest crests.
	var lab = ink(mix(p.z, p.w, u.across));
	lab.x += 0.07 * b * b + 0.1 * min(glow, 1.0);
	// its square is a pixel wider than the dot: room for a smooth edge
	return Particle(pos, shown + 1.0, fromOklab(lab), alpha);
}
`;

/** A crisp round dot, a pixel narrower than its square and anti-aliased over one pixel. */
const SPRITE = `
@fragment fn fs(sprite: Sprite) -> @location(0) vec4f {
	let r = length(sprite.at - 0.5) * sprite.size;
	let a = clamp((sprite.size - 1.0) * 0.5 - r + 0.5, 0.0, 1.0) * sprite.alpha;
	return vec4f(sprite.colour * a, a);
}
`;

/**
 * Starts the dot surface on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {import('./dot-surface.js').DotSurfaceConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function dotSurface(el, config) {
	const o = surfaceSettings(config);
	const motion = sheetMotion(o.tilt, o.speed);
	let colors = o.colors;
	/** What draws the dots, made for each device. */
	/** @type {import('./points.gpu.js').GpuPoints} */
	let points;

	const { stage, stop } = createGpuStage(el, {
		async setup({ gpu, keep }) {
			// where dots crowd on a crest they merge rather than add up to a hot spot
			points = keep(await createGpuPoints(gpu, { code: DOT, uniforms: UNIFORMS, sprite: SPRITE, blend: 'max' }));
			points.set({ tilt: o.tilt, amp: o.amplitude, dot: o.dot, light: o.light, across: o.across });
		},
		resize({ canvas, ratio }) {
			const aspect = canvas.width / canvas.height;
			points.set({ res: [canvas.width, canvas.height], ratio, quiet: quietUniform(config.quiet, aspect) });
			points.upload(sheetGrid(aspect, o.pitch / (canvas.height / ratio / 2), o.tilt));
		},
		after({ canvas }, _now, dt, render) {
			if (dt > 0) {
				motion.step(dt);
				if (o.interactive && canHover()) motion.follow(pointerIn(el), canvas.width / canvas.height, dt);
			}
			points.set({ time: motion.time, pointer: motion.pointer, rings: motion.rings(), ink: gradientUniform(colors), inks: Math.min(MAX_COLORS, colors.length) });
			points.draw(render);
		},
	});
	if (!stage) return stop;

	/** @param {PointerEvent} e The press: a ring from where it landed on the sheet. */
	const press = (e) => {
		const at = pressAt(el, e);
		if (at) motion.press(at.x, at.y, el.clientWidth / (el.clientHeight || 1));
	};
	if (o.interactive && !stage.still) document.addEventListener('pointerdown', press, { passive: true });

	const unwatch = watchColors(el, (next) => {
		colors = next.colors;
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		document.removeEventListener('pointerdown', press);
	};
}
