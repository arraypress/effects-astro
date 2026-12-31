/**
 * @module @arraypress/effects-astro/nebula-logo.gpu
 *
 * A logo or a word filled with drifting nebula gas (./nebula-logo.js),
 * drawn with WebGPU. The settings, the shape's distance field and what the
 * pointer does are that file's; here are the shaders and what feeds them.
 *
 * The wake is a small picture that fades (./gpu-feedback.js), with the
 * pointer's path drawn into it. The gas is only worked out near the shape,
 * so the cost follows the logo's size, not the canvas's.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU its canvas is removed and the element's background shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { createGpuFeedback } from './gpu-feedback.js';
import { gpuBytes } from './gpu-texture.js';
import { createGpuPoints } from './points.gpu.js';
import { WAKE_SCALE, WAKE_DOT, WAKE_FADE, NEBULA_START, nebulaSettings, nebulaShape, nebulaField, nebulaTouch } from './nebula-logo.js';
import { canvasShape } from './shape.js';
import { WGSL_NOISE, WGSL_PALETTE, paletteList } from './wgsl.js';
import { paletteUniform } from './glsl.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** The gas, its rim and halo, and the stars. Places run up from the bottom (`uv`, `at`), and the pictures down from the top. */
const GAS = `
${WGSL_NOISE}
${WGSL_PALETTE}

// The distance field: 0.5 at the shape's edge, more inside.
fn field(uv: vec2f) -> f32 { return textureSampleLevel(sdf, sdfSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).r; }

// The stirred wake at a point.
fn wake(uv: vec2f) -> f32 { return textureSampleLevel(stirred, stirredSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).r; }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let at = vec2f(pos.x, u.res.y - pos.y);
	let uv = at / u.res;
	let aspect = u.res.x / u.res.y;
	// How far inside the edge, in heights; negative outside.
	let d = (field(uv) - 0.5) * 2.0 * u.spread;
	let out = max(-d, 0.0);
	// Far outside: only the ground, and a faint glow that fades into it.
	if (d < -u.spread * 0.97) { return vec4f(u.ground, 1.0); }

	let px = 1.0 / u.res.y;
	let p = vec2f(uv.x * aspect, uv.y);
	let toPtr = (uv - u.ptr.xy) * vec2f(aspect, 1.0);
	let near = exp(-dot(toPtr, toPtr) / 0.018) * u.ptr.z;
	// The wake: the gas is pushed round the pointer's path, and lit by it.
	let s = min(wake(uv), 1.0);
	let e = 3.0 / vec2f(textureDimensions(stirred));
	let g = vec2f(wake(uv + vec2f(e.x, 0.0)) - wake(uv - vec2f(e.x, 0.0)), wake(uv + vec2f(0.0, e.y)) - wake(uv - vec2f(0.0, e.y)));
	let q0 = p * 2.6 + vec2f(-g.y, g.x) * 1.8 * u.stir;

	// The gas: fbm warped by fbm warped by fbm, each layer drifting its own way.
	let t = u.time * 0.03;
	let q = vec2f(fbm(q0 + vec2f(0.0, t)), fbm(q0 + vec2f(5.2, 1.3) - t * 0.8));
	let r = vec2f(fbm(q0 + 3.4 * q + vec2f(1.7, 9.2) + t * 1.4), fbm(q0 + 3.4 * q + vec2f(8.3, 2.8) - t * 1.1));
	let f = fbm(q0 + 3.0 * r);
	let dens = smoothstep(0.22, 0.8, f);
	// Thin gas is the first colour, deep and dark; thick gas glows in the palette.
	let bright = pal(f * 1.2 + q.x * 0.7 - r.y * 0.5 + t * 0.4, u.pal);
	let hue = mix(pal(0.0, u.pal) * 0.32, bright, smoothstep(0.05, 0.6, dens));
	// What the pointer adds: its own light near it, and more where it has stirred.
	let lift = (s * 1.2 + near * 0.5) * u.stir;

	// Inside: densest at the edge, with dark lanes of dust deeper in.
	let inside = smoothstep(-px, px, d);
	let edge = exp(-max(d, 0.0) / 0.06);
	let dust = smoothstep(0.45, 0.72, fbm(q0 * 1.7 + r * 2.0 + 7.0)) * (1.0 - edge * 0.6);
	var gas = hue * (dens * mix(0.4, 1.6, edge) + 0.1 + edge * 0.15);
	gas += vec3f(1.0, 0.96, 0.9) * pow(dens, 5.0) * 0.45 * (0.4 + edge);
	gas *= 1.0 - dust * 0.7;
	gas += bright * lift * (0.25 + dens * 0.6);

	// Past the edge: wisps of gas leaking out, and a wide faint glow.
	let leak = exp(-out / 0.024) * smoothstep(0.45, 0.8, f) * 1.2 + exp(-out / 0.08) * 0.05 * smoothstep(-u.spread, -u.spread * 0.5, d);
	let halo = hue * leak * u.glow * (1.0 + lift);

	// The rim: a thin line of light round the edge, lit where the gas is thick and
	// fading where it thins, in the gas's colour.
	let rim = (exp(-abs(d) / (px * 1.2 * u.ratio)) * 0.7 + exp(-abs(d) / 0.006) * 0.3) * u.glow;
	let lit = mix(pal(f * 1.2 + 0.2 + t * 0.4, u.pal), vec3f(1.0), 0.35) * rim * (0.1 + dens * dens * 1.4);

	// Stars: one at most in each small cell, a few cells in a hundred, twinkling.
	let sp = at / (u.ratio * 8.0);
	let cell = floor(sp);
	let h = hash(cell);
	let spot = vec2f(hash(cell + 3.1), hash(cell + 7.7)) * 0.7 + 0.15;
	let dist = length(fract(sp) - spot) * 8.0;
	let twinkle = 0.45 + 0.55 * sin(u.time * (0.8 + h * 2.5) + h * 60.0);
	let star = step(1.0 - 0.06 * u.stars, h) * exp(-dist * dist * 1.4) * twinkle * (inside * (1.0 - dust * 0.6) + exp(-out / 0.03) * 0.4);

	let light = mix(halo, gas, inside) + lit + vec3f(0.9, 0.95, 1.0) * star;
	return vec4f(u.ground + (1.0 - exp(-light * 1.25)), 1.0);
}
`;

/** The pointer's path, drawn into the wake: each mark a soft dot. */
const STROKE = `
fn particle(p: vec4f) -> Particle {
	return Particle(vec4f(p.xy * 2.0 - 1.0, 0.0, 1.0), u.size, vec3f(1.0), p.z);
}
`;

/** A splat of the wake: a gaussian, so the push it gives the gas has no edge. */
const SPLAT = `
@fragment fn fs(sprite: Sprite) -> @location(0) vec4f {
	let d = sprite.at - 0.5;
	let r = dot(d, d) * 4.0;
	let a = exp(-r * 5.0) * max(1.0 - r, 0.0) * sprite.alpha;
	return vec4f(sprite.colour * a, a);
}
`;

/** How far the distance field reaches before there is a shape, in heights: all of it is outside. */
const NO_SHAPE = 0.1;

/**
 * Starts a nebula logo on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./nebula-logo.js').NebulaLogoConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function nebulaLogo(el, config) {
	const o = nebulaSettings(config);
	let palette = paletteList(paletteUniform(o.colors));
	const start = frameNow();
	const touch = nebulaTouch(el);
	/** Bumped on each resize and when the device has gone, so a slow shape drawn for the last one is dropped. */
	let generation = 0;
	/** What draws the pointer's path, made for each device. */
	/** @type {import('./points.gpu.js').GpuPoints} */
	let strokes;
	/** Where it is drawn, made for each device. */
	/** @type {import('./gpu-feedback.js').GpuFeedback} */
	let wake;
	/** The shape's distance field, made for each device. */
	/** @type {import('./gpu-texture.js').Bytes} */
	let field;

	const { stage, stop } = createGpuStage(el, {
		shader: GAS,
		uniforms: {
			time: 'f32',
			ratio: 'f32',
			spread: 'f32',
			ground: 'vec3f',
			ptr: 'vec3f',
			glow: 'f32',
			stars: 'f32',
			stir: 'f32',
			pal: 'array<vec3f, 3>',
		},
		textures: { sdf: 'linear', stirred: 'linear' },
		alpha: false,
		scale: o.scale,
		async setup({ gpu, set, bind, keep }) {
			set({ ground: parseColor(o.background), glow: o.glow, stars: o.stars, stir: o.stir, spread: NO_SHAPE });
			field = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ sdf: field.view });
			wake = keep(await createGpuFeedback(gpu, { scale: WAKE_SCALE }));
			strokes = keep(await createGpuPoints(gpu, { code: STROKE, uniforms: { size: 'f32' }, sprite: SPLAT, format: 'rgba16float' }));
			return () => void generation++;
		},
		resize({ canvas, ratio, set, bind }) {
			set({ ratio });
			wake.resize(canvas.width, canvas.height);
			const { width, height } = wake.size();
			strokes.set({ res: [width, height], size: height * WAKE_DOT });
			const mine = ++generation;
			canvasShape(nebulaShape(config), canvas)
				.then((mask) => {
					if (mine !== generation) return;
					const { sdf, spread } = nebulaField(mask);
					if (field.write(sdf, mask.width, mask.height)) bind({ sdf: field.view });
					set({ spread });
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		update({ encoder }, _now, dt) {
			if (!dt || o.stir <= 0) return;
			touch.step(canHover() ? pointerIn(el) : null);
			strokes.upload(touch.marks(dt));
			wake.draw(encoder, WAKE_FADE ** (dt * 60), (render) => strokes.draw(render));
		},
		frame({ set, bind }, now) {
			set({ time: ((now - start) / 1000 + NEBULA_START) * o.speed, ptr: touch.at, pal: palette });
			bind({ stirred: wake.view() });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		palette = paletteList(paletteUniform(next.colors));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
