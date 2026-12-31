/**
 * @module @arraypress/effects-astro/nebula-logo
 *
 * A logo or a word filled with drifting nebula gas: domain-warped clouds
 * in the palette's colours, moving slowly inside the shape, brighter and
 * denser towards its edges and cut with dark dust lanes deeper in. A
 * glowing rim lines the edge, a soft halo of gas leaks a little past it,
 * and faint stars twinkle inside. The pointer brightens the gas near it,
 * and where it moves it stirs the gas round, a wake that settles again.
 *
 * The shape is a distance field (src/runtime/shape.js); the wake is a
 * small fading feedback buffer (src/runtime/feedback.js) the pointer's
 * path is drawn into. The gas is only worked out near the shape, so the
 * cost follows the logo's size, not the canvas's.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { createFeedback } from './feedback.js';
import { gpuBytes } from './texture.js';
import { createPoints } from './points.js';
import { canvasShape, distanceField, blurField } from './shape.js';
import { WGSL_NOISE, WGSL_PALETTE, paletteList, paletteUniform } from './wgsl.js';
import { parseColor } from './color.js';
import { canHover } from './device.js';
import { pointerIn, trail } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} NebulaLogoConfig
 * @property {string} [text] A word to fill with gas.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to fill instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the shape sits, each 0–1 from the top left (default: the right half).
 * @property {string[]} [colors] The gas's palette, three colours; the first, darkened, is also the thin gas's (default teal, amber, rose).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#05070a'] The ground.
 * @property {number} [speed=1] How fast the gas drifts.
 * @property {number} [glow=1] The rim and the halo leaking past the edge; 0 for neither.
 * @property {number} [stars=1] How many stars twinkle inside; 0 for none.
 * @property {number} [stir=1] How much the pointer stirs and brightens the gas; 0 for not at all.
 * @property {number} [scale=0.6] Share of the pixel ratio the gas is drawn at: it is soft, so a little below full costs nothing visible and saves most of the work.
 */

/** The default colours: teal, amber and rose. */
const COLORS = ['#13cbbd', '#ffb238', '#ff4f7e'];
/** Where the shape sits by default: the right half, so copy can sit on the left. */
const AREA = { x: 0.46, y: 0.08, width: 0.5, height: 0.84 };
/** The wake's size, a share of the canvas's: it is soft, so a quarter is plenty. */
const WAKE_SCALE = 0.25;
/** A splat of the wake, a share of the canvas's height. */
const WAKE_DOT = 0.24;
/** What is left of the wake after a sixtieth of a second. */
const WAKE_FADE = 0.98;
/** How far into the gas's life it starts, seconds: where it has some shape (a still frame's too). */
const NEBULA_START = 40;

/**
 * The settings, filled with the defaults.
 *
 * @param {NebulaLogoConfig} config The settings given.
 * @returns {{ colors: string[], background: string, speed: number, glow: number, stars: number, stir: number, scale: number }} All of them but the shape's own.
 */
function nebulaSettings(config) {
	return {
		colors: pickColors(config, COLORS),
		background: config.background ?? '#05070a',
		speed: config.speed ?? 1,
		glow: config.glow ?? 1,
		stars: config.stars ?? 1,
		stir: config.stir ?? 1,
		scale: config.scale ?? 0.6,
	};
}

/**
 * The shape the gas fills.
 *
 * @param {NebulaLogoConfig} config The settings.
 * @returns {import('./shape.js').ShapeSource} What to draw.
 */
const nebulaShape = (config) => ({ text: config.text, font: config.font, src: config.src, area: config.area ?? AREA, padding: 0.06 });

/**
 * How far every place is from the shape's edge.
 *
 * @param {import('./shape.js').Mask} mask The shape.
 * @returns {{ sdf: Uint8Array, spread: number }} The field, a byte a pixel (half at the edge, more inside), and how far from the edge it
 *   reaches, in heights: far enough out for the halo.
 */
function nebulaField(mask) {
	const spread = Math.round(mask.height / 7);
	// blurred a touch, so the rim is smooth
	return { sdf: blurField(distanceField(mask, spread), mask.width, mask.height, 1), spread: spread / mask.height };
}

/**
 * @typedef {object} NebulaTouch
 * @property {[number, number, number]} at The light round the pointer: where it is (0–1, y up) and how strong.
 * @property {(p: { x: number, y: number, inside: boolean } | null) => void} step Eases it on a frame towards the pointer over the element (null
 *   for none), or out.
 * @property {(dt: number) => Float32Array} marks The pointer's path since they were last read, `dt` seconds ago, as splats for the wake: four
 *   numbers each, where it is (0–1, y up), its strength and nothing.
 */

/**
 * What the pointer does to the gas: a light that follows it, and the marks it leaves.
 *
 * @param {HTMLElement} el The effect's element.
 * @returns {NebulaTouch} It, before the pointer has come.
 */
function nebulaTouch(el) {
	const path = trail(el, { step: 0.012 });
	/** @type {NebulaTouch} */
	const touch = {
		at: [0.5, 0.5, 0],
		step(p) {
			const { at } = touch;
			if (p?.inside) {
				at[0] += (p.x - at[0]) * 0.15;
				at[1] += (p.y - at[1]) * 0.15;
			}
			at[2] += ((p?.inside ? 1 : 0) - at[2]) * 0.05;
		},
		marks(dt) {
			const points = path.read(dt);
			const marks = new Float32Array(points.length * 4);
			points.forEach((point, i) => marks.set([point.x, point.y, Math.min(1, Math.hypot(point.dx, point.dy) * 0.5) * 0.12, 0], i * 4));
			return marks;
		},
	};
	return touch;
}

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
 * @param {NebulaLogoConfig} config The settings.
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
	/** @type {import('./points.js').Points} */
	let strokes;
	/** Where it is drawn, made for each device. */
	/** @type {import('./feedback.js').Feedback} */
	let wake;
	/** The shape's distance field, made for each device. */
	/** @type {import('./texture.js').Bytes} */
	let field;

	const { stage, stop } = createStage(el, {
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
			wake = keep(await createFeedback(gpu, { scale: WAKE_SCALE }));
			strokes = keep(await createPoints(gpu, { code: STROKE, uniforms: { size: 'f32' }, sprite: SPLAT, format: 'rgba16float' }));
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
