/**
 * @module @arraypress/effects-astro/light-field
 *
 * Liquid light: a field of light warped through itself (domain-warped
 * noise) in a palette's three colours, with thin bright caustic bands
 * glinting where it folds, and its colours split slightly at the edges as
 * light through a prism splits them. The pointer is a lens: the light
 * bends around it and brightens under it, and holding the button swells it.
 *
 * Under the light runs a real fluid (./fluid.js): the pointer stirs it, a
 * click drops a bloom of ink, and the fluid's flow pushes the light along
 * with it. Without WebGPU the light runs alone.
 *
 * A quiet area can be set where the light dims (behind a headline, say),
 * so the colour frames the words instead of running under them.
 *
 * The colours change by setting the element's `data-colors` attribute to
 * JSON `{ "colors": [three hex], "glint": "hex" }` (see `setColors` in the
 * package index); the light eases to them in about a second.
 *
 * Drawn at half the pixel ratio by default and scaled up: the field is
 * soft, so the saving costs nothing visible. On phones and tablets the
 * prism split is dropped (one sample a pixel rather than three).
 */

import { createStage } from './stage.js';
import { gpuBytes } from './texture.js';
import { WGSL_NOISE, WGSL_OKLAB, WGSL_QUIET, paletteList, quietUniform, paletteUniform } from './wgsl.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { createFluid, stir } from './fluid.js';
import { canHover, isMobileGpu } from './device.js';
import { PALETTES, findPalette, pickColors } from './palettes.js';
import { pointerIn } from './pointer.js';

/**
 * @typedef {object} LightFieldConfig
 * @property {string[]} [colors] The light's three colours, as CSS hex (default the palette's, or Lumetri's).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [glint] The caustic bands' colour (default the palette's, or white-gold).
 * @property {number} [speed=1] How fast the light moves.
 * @property {number} [lens=1] How strongly the pointer bends the light; 0 for not at all.
 * @property {boolean} [prism=true] Split the colours at the edges (always off on phones).
 * @property {boolean | { trail?: number, drops?: boolean, force?: number, fade?: number, diffusion?: number, radius?: number, curl?: number, ignore?: string }} [fluid=true]
 *   The fluid under the light: false for none, or its settings (see `stir`
 *   and `createFluid`; `fade` is how fast the ink fades, per second).
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area where the light dims: centre x/y (0–1, from the top left),
 *   radius (a share of the height) and depth (0 none, 1 black).
 * @property {number} [vignette=0.45] How much the corners darken, 0–1.
 * @property {number} [grain=0.035] Film grain, so dark ramps do not band.
 * @property {number} [scale=0.5] Share of the pixel ratio drawn at.
 */

/** The glint when none is given: a warm white, as sunlight through water. */
const GLINT = '#fff3c4';

/** How far into its field the light starts, ms: at the very beginning the folds are all alike. */
const HEAD_START = 40_000;

/**
 * The palette and glint as the shader takes them: three Oklab colours, then
 * the glint in sRGB.
 *
 * @param {string[]} colors Three hex colours.
 * @param {string} glint A hex colour.
 * @returns {Float32Array} Twelve channels.
 */
function channels(colors, glint) {
	return new Float32Array([...paletteUniform(colors), ...parseColor(glint)]);
}

/**
 * The settings a light field runs with, every default filled in.
 *
 * @param {LightFieldConfig} config The config.
 * @returns {{ colors: string[], glint: string, speed: number, lens: number, prism: boolean, vignette: number, grain: number, scale: number, fluid: import('./fluid.js').FluidOptions | null, stir: import('./fluid.js').StirOptions }}
 *   The light's look, and what `createFluid` (null for no fluid) and `stir` take.
 */
function lightSettings(config) {
	const colors = pickColors(config, [...PALETTES.Lumetri.colors]);
	const fluid = config.fluid === false ? null : config.fluid === true || config.fluid == null ? {} : config.fluid;
	return {
		colors,
		glint: config.glint ?? findPalette(config.palette)?.glint ?? GLINT,
		speed: config.speed ?? 1,
		lens: config.lens ?? 1,
		prism: config.prism !== false && !isMobileGpu(),
		vignette: config.vignette ?? 0.45,
		grain: config.grain ?? 0.035,
		scale: config.scale ?? 0.5,
		fluid: fluid && { inkFade: fluid.fade, diffusion: fluid.diffusion, curl: fluid.curl },
		stir: { colors: colors.map(parseColor), trail: fluid?.trail, drops: fluid?.drops, force: fluid?.force, radius: fluid?.radius, ignore: fluid?.ignore },
	};
}

/**
 * What moves in the light from frame to frame.
 *
 * @typedef {object} LightState
 * @property {{ x: number, y: number }} mouse The lens, in canvas pixels, y up.
 * @property {number} press How far the button held down has swelled it, 0–1.
 * @property {number} active How much the pointer is over the light, 0–1.
 * @property {Float32Array} colours The palette and the glint now: three Oklab colours, then the glint in sRGB.
 */

/**
 * The light's lens and colours, easing to where they are headed: the lens
 * to the pointer, or without one to its rest above the middle, drifting;
 * the colours to the last ones given, in about a second.
 *
 * @param {HTMLElement} el The element the light covers.
 * @param {ReturnType<typeof lightSettings>} settings The light's settings.
 * @returns {{ state: LightState, listen: () => () => void, frame: (canvas: HTMLCanvasElement, follow: boolean, now: number, dt: number) => void, recolour: (next: { colors: string[], glint?: string }, atOnce: boolean) => void }}
 *   `state`, what the shader reads; `listen()` hears the button (returns how to stop); `frame` moves it all on by `dt`
 *   seconds, to the pointer where it may `follow` it; `recolour` heads for new colours, or takes them `atOnce`.
 */
function lightMotion(el, settings) {
	const follows = settings.lens > 0 && canHover();
	let glint = settings.glint;
	let target = channels(settings.colors, glint);
	let pressTarget = 0;
	let placed = false;
	/** @type {LightState} */
	const state = { mouse: { x: 0, y: 0 }, press: 0, active: 0, colours: target.slice() };
	return {
		state,
		listen() {
			if (!follows) return () => {};
			/** Holding the button down swells the lens. */
			const down = () => {
				pressTarget = 1;
			};
			/** Letting go lets it settle. */
			const up = () => {
				pressTarget = 0;
			};
			document.addEventListener('pointerdown', down);
			document.addEventListener('pointerup', up);
			return () => {
				document.removeEventListener('pointerdown', down);
				document.removeEventListener('pointerup', up);
			};
		},
		frame({ width, height }, follow, now, dt) {
			// a frame drawn again (no time has passed) moves nothing on
			if (placed && dt <= 0) return;
			const { mouse, colours } = state;
			const p = follows && follow ? pointerIn(el) : null;
			const goal = p?.inside
				? { x: p.x * width, y: p.y * height }
				: { x: width * (0.5 + 0.28 * Math.sin(now * 0.00013)), y: height * (0.62 + 0.12 * Math.sin(now * 0.00021 + 1.1)) };
			if (!placed) Object.assign(mouse, goal);
			placed = true;
			mouse.x += (goal.x - mouse.x) * 0.06;
			mouse.y += (goal.y - mouse.y) * 0.06;
			state.press += (pressTarget - state.press) * 0.08;
			state.active += ((p?.inside ? 1 : 0) - state.active) * 0.05;
			// By the clock, not the frame: about a second to new colours however fast the screen draws.
			const ease = 1 - Math.exp(-(dt * 1000) / 350);
			for (let i = 0; i < colours.length; i++) colours[i] += (target[i] - colours[i]) * ease;
		},
		recolour(next, atOnce) {
			glint = next.glint ?? glint;
			target = channels(next.colors, glint);
			if (atOnce) state.colours.set(target);
		},
	};
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	mouse: 'vec2f', // the lens, in canvas pixels, y up
	press: 'f32',
	hover: 'f32',
	lens: 'f32',
	prism: 'f32',
	vignette: 'f32',
	grain: 'f32',
	glint: 'vec3f',
	pal: 'array<vec3f, 3>', // the palette in Oklab, so it loops without muddy midpoints
	quiet: 'vec4f',
};

/** The light, its caustics and its lens, and the fluid's ink over it. `dye` and `velocity` are the fluid's, y up; both 0 without one. */
const SHADER = `
${WGSL_NOISE}
${WGSL_OKLAB}
${WGSL_QUIET}
// The palette looped through its three colours and back, eased, in sRGB: the pal of WGSL_PALETTE, but with the colour
// chosen before the one conversion. With a conversion for each, Apple's shader compiler crashes on this shader.
fn pal(t: f32) -> vec3f {
	let x = fract(t) * 3.0;
	let k = smoothstep(0.0, 1.0, fract(x));
	var lab = mix(u.pal[2], u.pal[0], k);
	if (x < 1.0) { lab = mix(u.pal[0], u.pal[1], k); } else if (x < 2.0) { lab = mix(u.pal[1], u.pal[2], k); }
	return fromOklab(lab);
}

// the light at a point, and the warp field it was folded through
struct Light { f: f32, r: vec2f }

// The light at one point, pushed by the fluid's flow.
fn light(uv: vec2f, t: f32, m: vec2f, flow: vec2f) -> Light {
	let q = vec2f(fbm(uv * 1.3 + vec2f(0.0, t)), fbm(uv * 1.3 + vec2f(5.2, -t)));
	var r = vec2f(fbm(uv * 1.5 + 2.2 * q + vec2f(1.7, 9.2) + 0.7 * t), fbm(uv * 1.5 + 2.2 * q + vec2f(8.3, 2.8) - 0.5 * t));
	// The pointer as a lens: d / (|d| + 0.2), a soft push that cannot pinch to a point.
	let d = uv - m;
	let lens = exp(-dot(d, d) * 6.0) * (0.12 + 0.3 * u.hover + 0.35 * u.press) * u.lens;
	r += lens * d / (length(d) + 0.2);
	r += flow;
	return Light(fbm(uv * 1.7 + 2.6 * r), r);
}

// the colour of a light
fn colourOf(l: Light, t: f32) -> vec3f { return pal(l.f + 0.35 * length(l.r) + t * 0.3); }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// y up from here on, as the pointer, the fluid and the quiet area have it
	let px = vec2f(pos.x, u.res.y - pos.y);
	let uv = (px - 0.5 * u.res) / u.res.y;
	let m = (u.mouse - 0.5 * u.res) / u.res.y;
	let t = u.time * 0.05;

	// The fluid's velocity as a push on the light, eased so a hard flick
	// bends it a long way without tearing it.
	let screen = px / u.res;
	let vel = textureSampleLevel(velocity, velocitySampler, screen, 0.0).xy * 0.0009;
	let flow = vel / (1.0 + length(vel));

	let here = light(uv, t, m, flow);
	let f = here.f;
	var col = colourOf(here, t);
	if (u.prism > 0.5) {
		// Three samples a hair apart along the flow: red, green and blue part at the edges.
		let split = 0.012 * normalize(here.r - 0.5 + 1e-4);
		col.r = colourOf(light(uv + split, t, m, flow), t).r;
		col.b = colourOf(light(uv - split, t, m, flow), t).b;
	}

	// Light where the field is dense, deep where it thins.
	col *= 0.18 + 1.25 * f * f;

	// Caustics: thin bright bands where the field crosses its contours.
	let bands = pow(abs(sin(f * 16.0 - t * 4.0)), 22.0);
	col += bands * mix(pal(f + 0.5), u.glint, 0.6) * 0.5 * smoothstep(0.35, 0.75, f);

	// The pointer brightens the light under it.
	let d = uv - m;
	col += exp(-dot(d, d) * 9.0) * pal(t + 0.2) * (0.06 + 0.2 * u.hover) * u.lens;

	// The quiet area dims; ink is dimmed less (it is the visitor's own, and it does not stay).
	let open = quietOpen(uv, u.quiet);
	col *= mix(1.0 - u.quiet.w, 1.0, open);

	// The ink: its colour at full strength, covering as much as there is of
	// it, lit by the field beneath so it takes the light's folds.
	let laid = textureSampleLevel(dye, dyeSampler, screen, 0.0).rgb;
	let ink = max(laid.r, max(laid.g, laid.b));
	let hue = laid / max(ink, 1e-4);
	let cover = 1.0 - exp(-ink * 2.5);
	col = mix(col, hue * (0.7 + 0.8 * f) * mix(1.0 - u.quiet.w * 0.62, 1.0, open), cover * 0.9);

	col *= 1.0 - u.vignette * dot(uv * 0.55, uv * 0.55);
	col += (hash(px + fract(u.time)) - 0.5) * u.grain;
	return vec4f(max(col, vec3f(0.0)), 1.0);
}
`;

/**
 * Starts a light field on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {LightFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightField(el, config) {
	const o = lightSettings(config);
	const motion = lightMotion(el, o);
	/** When its clock began, ms: at the first frame, so the light starts in the same place however long the device takes. */
	/** @type {number | null} */
	let start = null;
	/** The fluid under the light, on the device there is now; null for none. */
	/** @type {import('./fluid.js').Fluid | null} */
	let fluid = null;
	/** @type {ReturnType<typeof stir> | null} */
	let stirrer = null;

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { dye: 'linear', velocity: 'linear' },
		alpha: false,
		scale: o.scale,
		async setup({ gpu, set, bind, keep, still }) {
			set({ lens: o.lens, prism: o.prism, vignette: o.vignette, grain: o.grain });
			if (!o.fluid || still) {
				const none = keep(gpuBytes(gpu)).view;
				bind({ dye: none, velocity: none });
				return still ? undefined : motion.listen();
			}
			fluid = keep(await createFluid(gpu, o.fluid));
			const pointer = (stirrer = stir(fluid, el, o.stir));
			const deafen = motion.listen();
			return () => {
				pointer.destroy();
				deafen();
			};
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			fluid?.resize(aspect);
			set({ quiet: quietUniform(config.quiet, aspect) });
		},
		update({ encoder, bind }, _now, dt) {
			if (!fluid) return;
			if (dt > 0) stirrer?.update(dt);
			fluid.step(encoder, dt);
			bind({ dye: fluid.dye(), velocity: fluid.velocity() });
		},
		frame({ set, canvas, still }, now, dt) {
			start ??= now - HEAD_START;
			motion.frame(canvas, !still, now, dt);
			const { mouse, press, active, colours } = motion.state;
			set({
				time: ((now - start) / 1000) * o.speed,
				mouse: [mouse.x, mouse.y],
				press,
				hover: active,
				pal: paletteList(colours.subarray(0, 9)),
				glint: colours.subarray(9, 12),
			});
		},
	});
	if (!stage) return stop;

	// New colours: the light heads for them. Those set before it started are
	// its colours from the first frame.
	let started = false;
	const unwatch = watchColors(el, (next) => {
		motion.recolour(next, !started || stage.still);
		// kept, for a fluid made again on a new device
		o.stir.colors = next.colors.map(parseColor);
		stirrer?.setColors(o.stir.colors);
		if (stage.still && started) stage.redraw();
	});
	started = true;

	return () => {
		stop();
		unwatch();
	};
}
