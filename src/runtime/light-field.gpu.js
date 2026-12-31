/**
 * @module @arraypress/effects-astro/light-field.gpu
 *
 * Liquid light: a field of light warped through itself (domain-warped
 * noise) in a palette's three colours, with thin bright caustic bands
 * glinting where it folds, and its colours split slightly at the edges as
 * light through a prism splits them. The pointer is a lens: the light
 * bends around it and brightens under it, and holding the button swells it.
 *
 * Under the light runs a real fluid (./fluid.gpu.js): the pointer stirs it,
 * a click drops a bloom of ink, and the fluid's flow pushes the light along
 * with it.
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

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes } from './gpu-texture.js';
import { WGSL_NOISE, WGSL_OKLAB, WGSL_QUIET, paletteList } from './wgsl.js';
import { quietUniform } from './glsl.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { createFluid } from './fluid.gpu.js';
import { stir } from './fluid.js';
import { lightSettings, lightMotion, HEAD_START } from './light-field.js';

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
 * @param {import('./light-field.js').LightFieldConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightField(el, config) {
	const o = lightSettings(config);
	const motion = lightMotion(el, o);
	/** When its clock began, ms: at the first frame, so the light starts in the same place however long the device takes. */
	/** @type {number | null} */
	let start = null;
	/** The fluid under the light, on the device there is now; null for none. */
	/** @type {import('./fluid.gpu.js').Fluid | null} */
	let fluid = null;
	/** @type {ReturnType<typeof stir> | null} */
	let stirrer = null;

	const { stage, stop } = createGpuStage(el, {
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
