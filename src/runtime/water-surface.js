/**
 * @module @arraypress/effects-astro/water-surface
 *
 * A close look at moving water, as a camera on a long lens sees it from just above the surface: ripples and small waves
 * running across the frame in perspective, the sky's light lying on their backs, the deep colour in their troughs,
 * the sun breaking into hard glints and a fine sparkle on the crests, and a shallow depth of field (sharp in a band
 * across the middle, soft in front and behind). No horizon: the frame looks down into the water.
 *
 * How it is made (the techniques, not any one shader; see docs/credits.md):
 * - **Waves**: a sum of directional waves drawn from a spectrum (long, low ones to short ripples, spread about the
 *   wind), each with the deep-water dispersion relation ω = √(gk), so the long ones travel faster as real waves do
 *   (Tessendorf; Finch, GPU Gems ch. 1). Most of the height is in waves about half a metre long from two or three
 *   headings crossing, with smooth crests, so they make rounded mounds; the short ripples are peaked (`exp(sin φ − 1)`)
 *   and ride the mounds' faces, each dragged a little way along the slope of the waves under it (so their crests bend
 *   and bunch, and are not ruled lines), and stronger in some patches than others, as wind ruffles water.
 *   The frequencies are rounded to whole turns of `loop` seconds, so the water repeats exactly.
 * - **View**: a ray per pixel from a camera a little above the water, pitched down past the horizon, walked down to
 *   the first place it touches the surface the long waves lift (a height field's sphere tracing, then a secant step),
 *   so a crest hides what is behind it and stands up against it.
 * - **Filtering, focus**: each wave is faded where it is smaller than the pixel's footprint plus the lens's circle of
 *   confusion at that distance, and the slope it loses is kept as a variance (Bruneton, Neyret, Holzschuch 2010:
 *   geometry → normals → BRDF). That variance is what the light is worked out over: see below.
 * - **Light**, in linear light with a filmic shoulder at the end. Water is never a smooth mirror: the ripples too fine
 *   to draw, and whatever the lens blurred together, tilt every patch a little every way. So Schlick's Fresnel is
 *   taken over those tilts (a wave's back seen edge-on mirrors a share of the sky, not all of it: the difference
 *   between water and chrome), and the sky it mirrors (a bright horizon, a darker dome with soft cloud, a warm sheen
 *   round the sun) is smeared over the same angle. Under the reflection, the water's own colour: deep, lighter where
 *   light scatters through a thin crest.
 * - **The sun**: a soft glow (a Beckmann lobe with a wide skirt) with a grain of glints in it. In focus the glints are
 *   points: tiny facets that flash while they mirror the sun. Out of focus a lens draws a point of light as a disc the
 *   shape of its aperture, so the glints there are discs, wider the further from the sharp band, each one brightness
 *   across (whether it is lit is asked once, at its centre).
 * - **Foam**: where the long waves pile highest on a crest's forward face, white breaks out and trails behind; as it
 *   thins, round holes open in it at two sizes and grow (bubbles bursting), leaving islands and threads.
 *   A little haze with distance, a soft vignette, fine grain.
 *
 * Everything is a function of the time (seconds); nothing is kept between frames (`waterHeight` is the surface in
 * plain JavaScript). Opaque: it paints the whole element. Without WebGPU the CSS still (`waterStill`) shows; with
 * prefers-reduced-motion it is one frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { frameNow } from './loop.js';
import { pixelRatio, isMobileGpu } from './device.js';
import { WGSL_HASH33, WGSL_QUIET, quietUniform } from './wgsl.js';
import { parseColor, mixOklab, toHex } from './color.js';
import { seededRandom } from './random.js';

/**
 * @typedef {object} WaterLook
 * @property {string} deep The water's colour in the troughs.
 * @property {string} scatter The colour light takes scattering through thin crests.
 * @property {string} horizon The sky low down (the brightest part reflected on the waves' backs).
 * @property {string} zenith The sky high up.
 * @property {string} sun The sun's (or the moon's) light.
 * @property {number} power How bright the sun is.
 * @property {number} height The sun's height, degrees.
 * @property {number} exposure The filmic exposure.
 */

/**
 * @typedef {object} WaterSurfaceConfig
 * @property {'dusk' | 'teal' | 'night' | 'golden' | 'ink'} [look='dusk'] The light and the water: dusk blue-grey, deep
 *   teal, night under the moon, golden hour, black ink.
 * @property {Partial<WaterLook>} [colors] Overrides for the look's colours and light.
 * @property {number} [waves=1.15] The sea state: 0.5 a calm ripple, 1 a breeze, 1.6 choppy.
 * @property {number} [wind=180] Where the waves run, degrees: 180 towards the camera (crests across the frame), 90 across.
 * @property {number} [pitch=21] How far the camera looks down, degrees (18–40).
 * @property {number} [sun=-20] Where the sun is, degrees left (−) or right (+) of straight ahead.
 * @property {number} [focus=0.5] Where the sharp band is, 0 the top of the frame to 1 the bottom.
 * @property {number} [aperture=1] How shallow the focus is: 0 all sharp, 1 the reference's, 2 very soft.
 * @property {number} [sparkle=1] How many tiny glints flash on the crests in focus.
 * @property {number} [rings=1] How strong the ring of ripples spreading from a point is; 0 for none.
 * @property {number} [loop=30] The seconds after which the water repeats exactly.
 * @property {number} [pace=0.45] How fast the waves travel against a ripple tank's: 1 is physical for waves half a metre
 *   long seen from 60 cm, which the eye reads as open water many times larger and so as far too fast; 0.45 is the pace
 *   of waves about five times the size (time scales with the square root of length). The loop stays exact.
 * @property {number} [foam=1] How much foam the breaking crests leave: 0 none, 1 patches of lace on the tallest crests
 *   that trail behind and dissolve, 2 a rough day.
 * @property {number} [speed=1] Plays the clock faster or slower; 0 for one still frame.
 * @property {number} [grain=0.022] Fine grain; 0 for none.
 * @property {number} [seed=0] Picks the waves.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null] An area dimmed behind copy.
 */

/** The looks. */
export const WATER_LOOKS = {
	dusk: { deep: '#052433', scatter: '#358aa9', horizon: '#c9d7e0', zenith: '#7d9eb4', sun: '#ffc88a', power: 4.6, height: 9, exposure: 1.55 },
	teal: { deep: '#03211f', scatter: '#0f6d64', horizon: '#8cc3bb', zenith: '#1b4a4c', sun: '#fff4dc', power: 3.6, height: 20, exposure: 1.3 },
	night: { deep: '#050c16', scatter: '#173250', horizon: '#3d5274', zenith: '#0e1828', sun: '#dfe8ff', power: 3, height: 16, exposure: 1.7 },
	golden: { deep: '#0a0f14', scatter: '#24424a', horizon: '#f2b56a', zenith: '#4a4a5e', sun: '#ffc57a', power: 5, height: 11, exposure: 1.45 },
	ink: { deep: '#080808', scatter: '#2a2a2a', horizon: '#808080', zenith: '#1e1e1e', sun: '#ffffff', power: 3.6, height: 15, exposure: 1.5 },
};

/** The settings' defaults. */
export const WATER_DEFAULTS = {
	look: 'dusk',
	waves: 1.15,
	wind: 180,
	pitch: 21,
	sun: -20,
	focus: 0.5,
	aperture: 1,
	sparkle: 1,
	pace: 0.45,
	foam: 1,
	loop: 30,
	speed: 1,
	grain: 0.022,
	seed: 0,
};

/** The most waves the shader sums. */
export const MAX_WAVES = 24;
/** How many of the longest waves also lift the surface. */
export const GEOMETRY_WAVES = 6;
/** The camera's height above the water, metres. */
const WATER_EYE = 0.62;
/** The camera's vertical field of view, degrees: a moderate lens on a patch of water, the horizon just out of frame. */
const WATER_FOV = 26;
/** Gravity, for the dispersion relation. */
const G = 9.81;
/** How far a ripple is dragged along the slope of the waves under it, metres a unit of slope. */
const WATER_DRAG = 0.045;

/**
 * The settings filled with the defaults, and the look with its overrides.
 *
 * @param {WaterSurfaceConfig} config The settings.
 */
export function waterSettings(config = {}) {
	const o = { ...WATER_DEFAULTS, ...config };
	const look = { ...(WATER_LOOKS[o.look] ?? WATER_LOOKS.dusk), ...(config.colors ?? {}) };
	return { ...o, pitch: Math.min(40, Math.max(18, o.pitch)), loop: Math.max(4, o.loop), pace: Math.min(2, Math.max(0.1, o.pace)), foam: Math.max(0, o.foam), lookColors: look };
}

/**
 * The waves, longest first: each its direction (unit, on the water), wavenumber k (radians a metre), amplitude
 * (metres), angular frequency (radians a second, whole turns of `loop`) and phase. Seeded: the same settings give the
 * same water.
 *
 * @param {WaterSurfaceConfig} config The settings.
 * @param {number} [count=MAX_WAVES] How many.
 * @returns {{ dir: [number, number], k: number, amp: number, peaked: number, omega: number, phase: number }[]} The waves
 *   (`peaked` is the crest's shape: 0 a rounded mound, 1 a ripple's peak).
 */
export function waterWaves(config = {}, count = MAX_WAVES) {
	const o = waterSettings(config);
	const rnd = seededRandom(Math.round(o.seed * 1000) + 17);
	const n = Math.max(1, Math.min(MAX_WAVES, count));
	const longest = 1.1,
		shortest = 0.024;
	// the long waves come from two or three headings crossing (the wind's and one either side), so their crests interfere
	// into rounded mounds and troughs, curved both ways, not rows
	const heads = [0, 0.95, -0.95];
	const out = [];
	for (let i = 0; i < n; i++) {
		const f = n === 1 ? 0 : i / (n - 1);
		// wavelengths spaced evenly in log between the longest and the shortest, a little jittered
		const lambda = longest * Math.pow(shortest / longest, f) * (0.9 + rnd() * 0.2);
		const k = (2 * Math.PI) / lambda;
		const spread = f < 0.4 ? heads[i % 3] + (rnd() * 2 - 1) * 0.3 : (rnd() * 2 - 1) * (0.5 + 0.6 * f);
		const a = ((o.wind + 90) * Math.PI) / 180 + spread;
		const dir = /** @type {[number, number]} */ ([Math.cos(a), Math.sin(a)]);
		// the spectrum: most of the height in waves about half a metre long (the mounds that shape the frame), a little in
		// between, and wind ripples a few centimetres long riding them
		const swell = Math.exp(-Math.pow(Math.log(lambda / 0.5), 2) / 0.55);
		const mid = Math.exp(-Math.pow(Math.log(lambda / 0.14), 2) / 0.35);
		const ripple = Math.exp(-Math.pow(Math.log(lambda / 0.05), 2) / 0.45);
		const steep = o.waves * (0.03 + 0.26 * swell + 0.09 * mid + 0.16 * ripple) * (0.8 + rnd() * 0.4);
		const amp = steep / k;
		// the crest's shape: 0 a smooth sine (a rounded mound), 1 a peaked crest over a broad trough (a ripple)
		const peaked = Math.min(1, 0.25 + 1.0 * f);
		const turns = Math.max(1, Math.round((Math.sqrt(G * k) * o.pace * o.loop) / (2 * Math.PI)));
		out.push({ dir, k, amp, peaked, omega: (2 * Math.PI * turns) / o.loop, phase: rnd() * 2 * Math.PI });
	}
	return out;
}

/**
 * A wave's profile at a phase: a smooth sine (`peaked` 0, a rounded swell) blended into a peaked crest over a broad
 * trough (`peaked` 1, `exp(sin φ − 1)`), both with the same mean, so changing the blend never lifts the water.
 *
 * @param {number} ph The phase.
 * @param {number} peaked 0–1.
 * @returns {number} The profile, about 0.13–1.
 */
const profile = (ph, peaked) => 0.4658 + 0.43 * Math.sin(ph) + peaked * (Math.exp(Math.sin(ph) - 1) - 0.4658 - 0.43 * Math.sin(ph));

/**
 * How fast a wave's profile climbs at a phase (the profile's derivative).
 *
 * @param {number} ph The phase.
 * @param {number} peaked 0–1.
 * @returns {number} The slope of the profile.
 */
const profileSlope = (ph, peaked) => Math.cos(ph) * (0.43 + peaked * (Math.exp(Math.sin(ph) - 1) - 0.43));

/**
 * The surface's height at a point and a time (metres): the shader's wave sum, unfiltered.
 *
 * @param {WaterSurfaceConfig} config The settings.
 * @param {number} x Metres across.
 * @param {number} z Metres out from the camera.
 * @param {number} t Seconds.
 * @returns {number} The height.
 */
export function waterHeight(config, x, z, t) {
	let h = 0,
		px = 0,
		pz = 0;
	waterWaves(config).forEach((w, i) => {
		// a ripple sits where the waves under it have pushed it: a little way along their slope
		const at = i < GEOMETRY_WAVES ? [x, z] : [x + WATER_DRAG * px, z + WATER_DRAG * pz];
		const ph = w.k * (w.dir[0] * at[0] + w.dir[1] * at[1]) - w.omega * t + w.phase;
		h += w.amp * (profile(ph, w.peaked) - 0.4658);
		const slope = w.amp * w.k * profileSlope(ph, w.peaked);
		px += slope * w.dir[0];
		pz += slope * w.dir[1];
	});
	return h;
}

/**
 * The ring of ripples: where it starts on the water (metres across and out), how fast it spreads (whole turns of the
 * loop) and how high. Seeded.
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @returns {{ x: number, z: number, omega: number, amp: number }} The ring.
 */
export function ringOf(o) {
	const rnd = seededRandom(Math.round(o.seed * 1000) + 91);
	const d = focusDistance(o) * (0.8 + rnd() * 0.5);
	const turns = Math.max(1, Math.round((5.5 * o.pace * o.loop) / (2 * Math.PI)));
	return { x: (rnd() - 0.5) * d * 0.5, z: d, omega: (2 * Math.PI * turns) / o.loop, amp: 0.007 * o.waves * (o.rings ?? 1) };
}

/**
 * Where the sharp band is: the distance along the ray at that height up the frame, through the middle.
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @returns {number} Metres.
 */
export function focusDistance(o) {
	const tanH = Math.tan(((WATER_FOV / 2) * Math.PI) / 180);
	const y = (0.5 - Math.min(1, Math.max(0, o.focus))) * 2 * tanH;
	const len = Math.hypot(y, 1);
	const pitch = (o.pitch * Math.PI) / 180;
	const dy = (y * Math.cos(pitch) - Math.sin(pitch)) / len;
	return WATER_EYE / Math.max(-dy, 0.02);
}

/**
 * The glints the lens draws as discs: the cell each sits in (a share of the frame's height: three times the widest
 * disc, the one furthest out of focus at the top or the bottom of the frame, so a disc always fits in its cell), how
 * many lives a glint has in a loop and how many times the fine sparkle changes (both whole, so the loop's end meets
 * its start), and how rough the ripples make the swell they ride (the slope variance of the waves finer than the
 * long ones, which sets how far from the sun's mirror point glints still light).
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @returns {{ cell: number, lives: number, ticks: number, rough: number }} The grid.
 */
export function glintGrid(o) {
	const widest = Math.max(discRadius(o, 0), discRadius(o, 1));
	const fine = waterWaves(o).slice(GEOMETRY_WAVES);
	return {
		cell: Math.max(0.06, 2.6 * widest),
		lives: Math.max(1, Math.round(o.loop / 1.6)),
		ticks: Math.max(1, Math.round(o.loop * 7)),
		rough: Math.max(0.004, fine.reduce((n, w) => n + 0.5 * (0.43 * w.amp * w.k) ** 2, 0) * 0.5),
	};
}

/**
 * How wide the lens draws a point of light on the water at a height up the frame: the radius of its disc, a share of
 * the frame's height. Nothing where the lens is focused, widest at the top or the bottom.
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @param {number} y 0 the top of the frame to 1 the bottom.
 * @returns {number} The radius.
 */
export function discRadius(o, y) {
	const at = focusDistance({ ...o, focus: y });
	return 0.054 * Math.max(0, o.aperture) * Math.abs(1 - focusDistance(o) / at);
}

/**
 * The sun's direction: in front of the camera, a little to one side, low.
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @returns {[number, number, number]} A unit vector (x right, y up, z out).
 */
export function sunDirection(o) {
	const el = (o.lookColors.height * Math.PI) / 180;
	const az = (o.sun * Math.PI) / 180;
	return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

/**
 * A CSS `background` that stands for the water before the shader starts and without WebGPU: the sky's light lying on
 * the far water, the deep colour nearer (`waterStillSvg` lays the ripples over it).
 *
 * @param {WaterSurfaceConfig} config The settings.
 * @returns {string} The CSS background.
 */
export function waterStill(config = {}) {
	const l = waterSettings(config).lookColors;
	const mix = (/** @type {string} */ a, /** @type {string} */ b, /** @type {number} */ t) => toHex(mixOklab(parseColor(a), parseColor(b), t));
	return `linear-gradient(180deg, ${mix(l.horizon, l.scatter, 0.6)}, ${mix(l.scatter, l.deep, 0.35)} 42%, ${l.deep})`;
}

/**
 * The same still as an inline SVG, closer to the live frame: ripples from fractal noise stretched across the frame,
 * lit from the sun's side (the waves' backs catching the sky), the deep colour in the troughs, sharp in a band across
 * the middle and soft above and below it, as the lens's focus is. For a page to lay under the canvas.
 *
 * @param {WaterSurfaceConfig} config The settings.
 * @param {string} id A unique id for its filters.
 * @returns {string} The SVG.
 */
export function waterStillSvg(config = {}, id = 'water') {
	const o = waterSettings(config);
	const l = o.lookColors;
	const seed = Math.round((o.seed * 997) % 1000);
	const mix = (/** @type {string} */ a, /** @type {string} */ b, /** @type {number} */ t) => toHex(mixOklab(parseColor(a), parseColor(b), t));
	// the far water carries the sky's light, but darker than the sky itself; the near water its own deep colour
	const far = mix(l.horizon, l.scatter, 0.6),
		mid = mix(l.scatter, l.deep, 0.35);
	const az = 270 + o.sun;
	const sharpTop = Math.round(Math.max(10, (o.focus - 0.22) * 100)),
		sharpBot = Math.round(Math.min(90, (o.focus + 0.22) * 100));
	// (the element's background is the CSS still, `waterStill`: the water's gradient; this lays the ripples over it, once
	// blurred and screened everywhere, once sharp in the band the lens is focused on)
	return (
		`<svg class="wc-noise wc-water" viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>` +
		`<filter id="${id}s" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".006 .034" numOctaves="3" seed="${seed}"/>` +
		`<feSpecularLighting surfaceScale="5" specularConstant="1.1" specularExponent="22" lighting-color="${l.sun}"><feDistantLight azimuth="${az}" elevation="${l.height + 8}"/></feSpecularLighting>` +
		`<feComposite in2="SourceGraphic" operator="arithmetic" k2=".42" k3=".12"/></filter>` +
		`<filter id="${id}b"><feGaussianBlur stdDeviation="5"/></filter>` +
		`<linearGradient id="${id}m" x2="0" y2="1"><stop offset="${sharpTop - 12}%"/><stop offset="${sharpTop}%" stop-color="#fff"/><stop offset="${sharpBot}%" stop-color="#fff"/><stop offset="${sharpBot + 12}%"/></linearGradient>` +
		`<mask id="${id}k"><rect width="400" height="500" fill="url(#${id}m)"/></mask>` +
		`<rect id="${id}w" width="400" height="500" fill="${mid}" filter="url(#${id}s)"/></defs>` +
		`<g filter="url(#${id}b)" opacity=".6" style="mix-blend-mode:screen"><use href="#${id}w"/></g>` +
		`<g mask="url(#${id}k)" style="mix-blend-mode:screen"><use href="#${id}w"/></g></svg>`
	);
}

/**
 * The budget the water is drawn with here: the full one, or a phone's.
 *
 * @returns {{ waves: number, discs: number, march: number, ratio: number }} How many waves, layers of glints out of
 *   focus and steps down to the surface, and the most pixels per CSS pixel drawn.
 */
function waterQuality() {
	return isMobileGpu() ? { waves: 16, discs: 3, march: 6, ratio: 1 } : { waves: MAX_WAVES, discs: 6, march: 9, ratio: 1.5 };
}

/**
 * Where the clock starts in the loop, so two cards on the same settings differ.
 *
 * @param {ReturnType<typeof waterSettings>} o The settings.
 * @returns {number} Seconds.
 */
function waterOffset(o) {
	return (o.seed * 7.31) % o.loop;
}

/**
 * A colour as light: the shader works in linear light and puts the screen's curve back at the end.
 *
 * @param {string} color A CSS hex colour.
 * @returns {number[]} Its light, 0–1 a channel.
 */
function waterLight(color) {
	return parseColor(color).map((v) => Math.pow(v, 2.2));
}

/**
 * Each wave's phase at a moment in the loop, wrapped to a turn: worked out once a frame (in double precision) and
 * handed to the shader, which then adds only where the pixel is. Written into every other slot of `out` (the slots
 * between hold how peaked each wave is).
 *
 * @param {{ omega: number, phase: number }[]} waves The waves.
 * @param {number} time Seconds on the water's clock.
 * @param {number} loop The loop, seconds.
 * @param {Float32Array} [out] Filled and returned.
 * @returns {Float32Array} The phases, at 0, 2, 4…
 */
export function wavePhases(waves, time, loop, out = new Float32Array(waves.length * 2)) {
	const t = ((time % loop) + loop) % loop;
	for (let i = 0; i < waves.length; i++) out[i * 2] = (waves[i].phase - waves[i].omega * t) % (2 * Math.PI);
	return out;
}

/**
 * The water's clock at a moment: seconds, at its speed (the loop wraps it in the shader). A pure function, so a
 * recording can ask for any frame.
 *
 * @param {WaterSurfaceConfig} config The settings.
 * @param {number} elapsedMs Milliseconds since it started.
 * @returns {number} Seconds.
 */
export function waterTime(config, elapsedMs) {
	return (elapsedMs / 1000) * Math.max(0, config.speed ?? 1);
}

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	period: 'f32', // the loop, seconds
	wave: `array<vec4f, ${MAX_WAVES}>`, // dir.xy, k, amp
	waveT: `array<vec4f, ${MAX_WAVES}>`, // phase this frame (worked out once a frame), peaked, angular frequency
	pitch: 'vec2f', // the camera's pitch: its cosine and sine
	tanH: 'f32',
	eye: 'f32',
	focusD: 'f32',
	aperture: 'f32',
	sparkle: 'f32',
	grain: 'f32',
	sunDir: 'vec3f',
	deep: 'vec3f',
	scatter: 'vec3f',
	horizon: 'vec3f',
	zenith: 'vec3f',
	sun: 'vec3f',
	power: 'f32',
	exposure: 'f32',
	ring: 'vec4f',
	ampSum: 'f32', // the long waves' amplitudes summed
	foam: 'f32',
	rough: 'f32', // the slope variance of the waves finer than the long ones
	glint: 'vec3f', // the glints' cell (a share of the height), their lives in a loop, the sparkle's
	skyAt: 'vec2f', // where in the cloud the sky starts
	quiet: 'vec4f',
};

/**
 * The fragment shader for a budget: the loops are fixed at compile time.
 *
 * @param {ReturnType<typeof waterQuality>} quality The budget.
 * @returns {string} The shader.
 */
const waterShader = ({ waves, discs, march }) => `
// The waves, the long ones the surface is lifted by, the layers of glints, and the steps to the surface.
const WAVES = ${waves};
const LONG = ${GEOMETRY_WAVES};
const DISC_LAYERS = ${discs};
const MARCH = ${march};
// How far a ripple is dragged along the slope of the waves under it (WATER_DRAG in ./water-surface.js).
const DRAG = ${WATER_DRAG};
${WGSL_QUIET}
${WGSL_HASH33}

// a pixel, as a share of the height
fn pixel() -> f32 { return 1.0 / u.res.y; }

// one wave's height and slope at a point on the water: a smooth sine (a rounded swell) blended into a peaked crest over
// a broad trough (a ripple) by wt.y; both have the same mean
fn wave(w: vec4f, wt: vec4f, xz: vec2f) -> vec3f {
	let ph = w.z * dot(w.xy, xz) + wt.x;
	let sn = sin(ph);
	let cs = cos(ph);
	let e = exp(sn - 1.0);
	let prof = mix(0.4658 + 0.43 * sn, e, wt.y);
	let dprof = mix(0.43 * cs, e * cs, wt.y);
	return vec3f(w.w * (prof - 0.4658), w.w * w.z * dprof * w.xy);
}

// the same wave's height alone (the lift needs no slope)
fn waveHeight(w: vec4f, wt: vec4f, xz: vec2f) -> f32 {
	let sn = sin(w.z * dot(w.xy, xz) + wt.x);
	return w.w * (mix(0.4658 + 0.43 * sn, exp(sn - 1.0), wt.y) - 0.4658);
}

// the water's height at a point: the long waves together
fn liftAt(xz: vec2f) -> f32 {
	var h = 0.0;
	for (var i = 0; i < LONG; i++) { h += waveHeight(u.wave[i], u.waveT[i], xz); }
	return h;
}

// how near breaking the long waves are at a point, lag seconds ago: their height as a share of the most they can reach
// together, pushed onto the crests' forward faces (where the water falls away ahead of a wave), so foam starts as a
// crescent along a crest's front and not as a cap on a mound
fn breakAt(xz: vec2f, lag: f32) -> f32 {
	var h = 0.0;
	var s = 0.0;
	for (var i = 0; i < LONG; i++) {
		let w = u.wave[i];
		let wt = u.waveT[i];
		let ph = w.z * dot(w.xy, xz) + wt.x + wt.z * lag;
		let sn = sin(ph);
		let cs = cos(ph);
		let e = exp(sn - 1.0);
		h += w.w * (mix(0.4658 + 0.43 * sn, e, wt.y) - 0.4658);
		s += w.w * mix(0.43 * cs, e * cs, wt.y);
	}
	return (h - 0.9 * s) / u.ampSum;
}

// smooth value noise, 0-1
fn vnoise(p: vec2f) -> f32 {
	let i = floor(p);
	var f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	let a = hash33(vec3f(i, 1.7)).x;
	let b = hash33(vec3f(i + vec2f(1.0, 0.0), 1.7)).x;
	let c = hash33(vec3f(i + vec2f(0.0, 1.0), 1.7)).x;
	let d = hash33(vec3f(i + vec2f(1.0, 1.0), 1.7)).x;
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Foam's holes: a scatter of burst bubbles, each a round hole of its own size (grow scales them all, wide is how soft
// their edges are, both in cells). 1 inside a hole, 0 on the foam left between them: round-edged islands and threads,
// never a net of straight walls.
fn holes(q: vec2f, grow: f32, wide: f32) -> f32 {
	let i = floor(q);
	let f = fract(q);
	var open = 0.0;
	for (var y = -1; y <= 1; y++) {
		for (var x = -1; x <= 1; x++) {
			let g = vec2f(f32(x), f32(y));
			let h = hash33(vec3f(i + g, 5.3));
			let rad = grow * (0.25 + 0.75 * h.z);
			open = max(open, 1.0 - smoothstep(rad - wide, rad + wide, length(g + h.xy - f)));
		}
	}
	return open;
}

// the camera's ray through a point of the frame (heights from the centre, y up), pitched down past the horizon
fn rayOf(p: vec2f) -> vec3f {
	let dc = normalize(vec3f(p * 2.0 * u.tanH, 1.0));
	return vec3f(dc.x, dc.y * u.pitch.x - dc.z * u.pitch.y, dc.y * u.pitch.y + dc.z * u.pitch.x);
}

// the long waves' slope alone at a point on the water
fn swellSlopeAt(xz: vec2f) -> vec2f {
	var s = vec2f(0.0);
	for (var i = 0; i < LONG; i++) {
		let w = u.wave[i];
		let ph = w.z * dot(w.xy, xz) + u.waveT[i].x;
		let sn = sin(ph);
		let cs = cos(ph);
		s += w.w * w.z * mix(0.43 * cs, exp(sn - 1.0) * cs, u.waveT[i].y) * w.xy;
	}
	return s;
}

// The sky a patch of water mirrors: the bright horizon low down, a darker dome above with broad soft cloud in it (so
// the light lying on the water is uneven, as a real sky's is) and the sun's glow. The patch is not one mirror but many
// (the ripples too fine to draw, and whatever the lens blurred together), tilted every way about the slope drawn, so
// it shows the sky smeared over an angle (spread, the tilts' standard deviation as a slope): no hard line where the
// horizon's reflection ends, and no thin bright contour round a mound that a lens out of focus could never draw.
fn skyAt(rf: vec3f, spread: f32) -> vec3f {
	let w = 2.0 * spread;
	let up = clamp(0.5 * (rf.y + sqrt(rf.y * rf.y + w * w * 0.5)), 0.0, 1.0);
	var sky = mix(u.horizon, u.zenith, pow(up, 0.6));
	sky += u.horizon * 0.28 * smoothstep(0.15, 0.9, up);
	let dome = rf.xz / (up + 0.3) + u.skyAt;
	let cl = vnoise(dome * 0.8) * 0.6 + vnoise(dome * 2.1 + 9.2) * 0.4;
	sky *= 1.0 + (smoothstep(0.3, 0.8, cl) - 0.45) * 0.7 / (1.0 + 3.0 * spread);
	let sunAlign = max(dot(rf, u.sunDir), 0.0);
	// the sky is far brighter round a low sun than away from it: a warm sheen lies on the water on the sun's side
	sky += u.sun * u.power * (pow(sunAlign, 22.0) * 0.2 + pow(sunAlign, 5.0) * 0.05) / (1.0 + 2.0 * spread);
	// rays turned back into the water by a steep face show the water's own light
	return mix(u.horizon * 0.5, sky, smoothstep(-0.12 - w, 0.03 + w, rf.y));
}

// The sparkle in focus: the water cut into tiny facets (q is the water in facets), each tilted its own way and turning
// over on its own beat; one flashes as a point of light while it happens to mirror the sun.
fn sparkle(q: vec2f, tick: f32, n: vec3f, hv: vec3f) -> f32 {
	let cell = floor(q);
	let hc = hash33(vec3f(cell, 3.7));
	let ph = tick + hc.z;
	let hz = hash33(vec3f(cell, floor(ph) % u.glint.z));
	let nm = normalize(n + vec3f(hz.x - 0.5, 0.0, hz.y - 0.5) * 0.5);
	let inCell = fract(q) - (0.25 + 0.5 * hc.xy);
	let f = fract(ph);
	return pow(max(dot(nm, hv), 0.0), 380.0) * exp(-dot(inCell, inCell) * 60.0) * smoothstep(0.0, 0.25, f) * (1.0 - smoothstep(0.6, 1.0, f));
}

// How wide the lens draws a point of light at a distance: the radius of its disc, a share of the height.
fn discOf(d: f32) -> f32 {
	return 0.054 * u.aperture * abs(1.0 - u.focusD / d);
}

// One layer of the sun's glints as the lens draws them. A glint is a point of light on the water, and a lens out of
// focus draws a point as a disc the shape of its aperture: so the frame is cut into cells (each layer's turned and
// sized a little differently, so the layers never line up), and each cell holds at most one glint for a short life,
// then another somewhere else in it. Whether it is lit is asked once, at its own centre (does the swell there face
// the sun, given how rough the ripples on it are), so the whole disc is one brightness, as a real one is. Wide discs
// are dimmer (the same light over more of the frame); in focus they shrink to hard points.
fn glintDisc(p: vec2f, k: f32, t: f32) -> f32 {
	let a = 0.6 + k * 1.3;
	let ca = vec2f(cos(a), sin(a));
	let c = u.glint.x * (0.82 + 0.2 * k);
	let g = vec2f(ca.x * p.x - ca.y * p.y, ca.y * p.x + ca.x * p.y) / c + k * 3.7;
	let id = floor(g);
	let h = hash33(vec3f(id, k * 13.0 + 2.0));
	let phase = t * u.glint.y / u.period + h.z;
	let epoch = floor(phase) % u.glint.y;       // whole lives in a loop, so the loop's end meets its start
	let lived = fract(phase);
	let h2 = hash33(vec3f(id + epoch * 3.1, k * 7.0 + epoch));
	// the cell's own distance sets how wide its disc is; the glint sits anywhere in the cell the disc still fits
	let q0 = (id + 0.5 - k * 3.7) * c;
	let p0 = vec2f(ca.x * q0.x + ca.y * q0.y, -ca.y * q0.x + ca.x * q0.y);
	let R = clamp(discOf(u.eye / max(-rayOf(p0).y, 0.02)), pixel() * 1.2, 0.4 * c);
	let j = (h2.xy - 0.5) * 2.0 * (0.49 * c - R);
	let pc = p0 + vec2f(ca.x * j.x + ca.y * j.y, -ca.y * j.x + ca.x * j.y);
	let dist = length(p - pc);
	if (dist >= R) { return 0.0; }
	// is it lit: the swell's slope at its centre against the sun, as rough as the ripples riding it make it
	let rc = rayOf(pc);
	let xzc = rc.xz * (u.eye / max(-rc.y, 0.02));
	let sl = swellSlopeAt(xzc);
	let nc = normalize(vec3f(-sl.x, 1.0, -sl.y));
	let nh = max(dot(nc, normalize(u.sunDir - rc)), 0.0);
	let c2 = nh * nh;
	let lit = exp(-(1.0 - c2) / max(c2, 1e-4) / u.rough);
	let on = smoothstep(0.0, 0.14, lit * 1.5 - h2.z);
	let life = smoothstep(0.0, 0.3, lived) * (1.0 - smoothstep(0.55, 1.0, lived));
	let edge = 1.0 - smoothstep(R - max(pixel() * 1.5, R * 0.12), R, dist);
	let rim = 0.86 + 0.3 * smoothstep(0.5 * R, R, dist);   // a lens's disc is a touch brighter at its rim
	let hush = mix(0.2, 1.0, quietOpen(pc, u.quiet));
	return on * mix(0.2, 1.0, lit) * life * edge * rim * hush * (0.25 + 1.5 * h.x * h.x) / (1.0 + R * R / 1.2e-4);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let p = (frag - 0.5 * u.res) / u.res.y;           // y up, heights from the centre
	let t = u.time % u.period;
	// the camera's ray, pitched down past the horizon
	let dir = rayOf(p);
	let down = max(-dir.y, 0.02);

	// Where it meets the water. The long waves lift the surface, and seen this low a crest hides what is behind it: so
	// the ray starts above the tallest crest there can be and is walked down to the first place it touches the surface,
	// each step no longer than the water's steepest slope lets it be sure of (a height field's sphere tracing), then
	// that place is refined (a secant step). Stepping straight to the flat water and correcting from there does not
	// settle this low to the water: it sees through crests onto their backs, as dimples.
	let hz = length(dir.xz);
	let rate = 1.0 / (down + 0.42 * hz);
	var d = (u.eye - 0.48 * u.ampSum) / down;
	var xz = dir.xz * d;
	var above = 0.0;
	var dWas = d;
	var aboveWas = 0.0;
	for (var j = 0; j < MARCH; j++) {
		above = u.eye - d * down - liftAt(xz);
		if (abs(above) < 3e-4) { break; }
		dWas = d;
		aboveWas = above;
		d += clamp(above * rate, -0.04, 0.16);
		xz = dir.xz * d;
	}
	above = u.eye - d * down - liftAt(xz);
	if (abs(above - aboveWas) > 1e-6) { d = clamp(d - above * (d - dWas) / (above - aboveWas), min(d, dWas) - 0.03, max(d, dWas) + 0.03); }
	xz = dir.xz * d;

	// the footprint each wave is filtered at: the pixel's, and the lens's circle of confusion there
	let pix = d * 2.0 * u.tanH / u.res.y;
	let coc = u.aperture * 0.034 * abs(1.0 - u.focusD / d) * d * 2.0 * u.tanH;
	let r = sqrt(pix * pix + coc * coc);
	let along = normalize(dir.xz);
	let stretch = inverseSqrt(max(down, 0.12));

	var slope = vec2f(0.0);
	var lost = 0.0;                                 // slope variance the filter took out: goes into roughness
	var crest = 0.0;
	var swellSlope = vec2f(0.0);                    // the long waves' slope: the ripples ride it
	let wind = u.wave[0].xy;
	var pull = vec2f(0.0);                          // every wave's slope so far: the ripples are dragged along it
	// The wind never ruffles water evenly: it comes in patches (cat's-paws), rippled water beside glassy water. The
	// rippled patches mirror less sky and sparkle more, so the surface is mottled at a scale the lens still sees out of
	// focus.
	let drift = 0.05 * vec2f(cos(6.28318 * t / u.period), sin(6.28318 * t / u.period));
	let gust = vnoise(xz * 0.8 + 3.0 * drift + 11.3) * 0.62 + vnoise(xz * 2.3 - 2.0 * drift + 4.1) * 0.38;
	let ruffle = mix(0.7, 1.4, smoothstep(0.3, 0.7, gust));
	for (var i = 0; i < WAVES; i++) {
		let w = u.wave[i];
		let ri = r * mix(1.0, stretch, abs(dot(w.xy, along)));
		let kr = w.z * ri;
		// fine ripples gather on the swell's forward faces and thin on its backs, so they read as riding it
		let ride = select(clamp(0.85 + 5.0 * dot(swellSlope, wind), 0.4, 1.7) * ruffle, 1.0, i < LONG);
		// a wave far finer than the footprint is filtered right out (under a twenty-thousandth of it left): all of its
		// slope goes into the roughness, and its shape is not worked out (most ripples, out of focus and far off)
		if (kr > 4.5) {
			let gone = w.w * w.z * ride;
			lost += 0.5 * gone * gone;
			continue;
		}
		let f = exp(-0.5 * kr * kr);
		// a ripple sits where the waves under it have pushed it (a little way along their slope), which bends its crest
		// and bunches ripples on the faces: without it they are ruled lines
		let hs = wave(w, u.waveT[i], select(xz + DRAG * pull, xz, i < LONG));
		pull += hs.yz * f;
		if (i < LONG) { swellSlope += hs.yz * f; }
		slope += hs.yz * f * ride;
		crest += hs.x * f * ride;
		let ak = w.w * w.z * ride;
		lost += 0.5 * ak * ak * (1.0 - f * f);
	}
	// a slow ring of ripples spreading from a point out on the water, as a drop or a fish leaves (curved crests among
	// the straight ones)
	let rc = xz - u.ring.xy;
	let rr = length(rc);
	let rk = 26.0;
	let rph = rk * rr - u.ring.z * t;
	let re = exp(sin(rph) - 1.0);
	let ramp = u.ring.w * exp(-rr * 1.4) / (1.0 + rr * 2.0);
	let rf0 = exp(-0.5 * pow(rk * r, 2.0));
	slope += ramp * rk * re * cos(rph) * (rc / max(rr, 1e-3)) * rf0;
	crest += ramp * (re - 0.4658) * rf0;
	let n = normalize(vec3f(-slope.x, 1.0, -slope.y));
	let v = -dir;
	let nv = max(dot(n, v), 0.001);

	// What is not drawn of the surface here: the ripples too fine to draw at all, and whatever the lens took out. As a
	// slope variance (sig2), and as a share from 0 (sharp) towards 1 (all of it blurred away).
	let sig2 = 0.012 + lost * 0.4;
	let soft = 1.0 - exp(-lost * 14.0);
	// glints never flare behind the words: the quiet area behind the lockup takes most of their light
	let open = quietOpen(p, u.quiet);
	let hush = mix(0.25, 1.0, open);

	// the sky reflected, and the water's own colour: deep in the troughs, lit where light scatters through a thin crest
	let rf = reflect(dir, n);
	let sky = skyAt(rf, sqrt(sig2));
	let thin = clamp(crest * 13.0 + 0.3, 0.0, 1.0);
	let through = pow(max(dot(-v, u.sunDir), 0.0), 3.0) * 0.6 + 0.4;
	let lit = thin * thin * through;
	let body = mix(u.deep, u.scatter, 0.09 + 0.42 * lit * lit);

	// How much sky the water mirrors (Schlick's Fresnel), over water that is never smooth: those unseen tilts turn some
	// of every patch towards the eye, so even edge-on a wave's back mirrors a share of the sky and not all of it. (Flat
	// water's Fresnel there goes to a full mirror: chrome, not water.)
	let nvE = min(sqrt(nv * nv + sig2), 1.0);
	let fres = 0.02 + 0.98 * pow(1.0 - nvE, 5.0);
	var col = mix(body, sky, fres);

	// The sun on the water. Water is never glass-smooth: ripples too fine to draw scatter the sun's mirror image into a
	// lobe a few degrees wide (m2, wider still where the lens took detail out), so what is seen is a soft-edged glow
	// with a grain of glints in it, not a hard white shape. Three parts: the glow (a Beckmann lobe with a wide, dim skirt,
	// the lens's halation), the sparkle in focus, and the discs the lens makes of the glints out of focus.
	let hv = normalize(u.sunDir + v);
	let nh = max(dot(n, hv), 0.0);
	let m2 = 0.011 + lost * 2.0 + 0.0011 * d * (1.0 + u.aperture) + 90.0 * pix * pix;
	let c2 = nh * nh;
	let tan2 = (1.0 - c2) / max(c2, 1e-4);
	let D = exp(-tan2 / m2) / (3.14159 * m2 * c2 * c2);
	let mw = m2 * 5.0 + 0.01;
	let Dw = exp(-tan2 / mw) / (3.14159 * mw * c2 * c2);
	let nl = max(dot(n, u.sunDir), 0.0);
	let sunL = u.sun * u.power;
	let sheen = fres * nl / (4.0 * nvE) * hush;
	// in focus the glow is grainy (the facets below); out of focus most of the sun's light is in the discs
	col += sunL * sheen * (D * mix(0.3, 0.02, soft) + Dw * 0.03);

	// the sparkle: two sizes of facet, only where the water is in focus
	let sharp = exp(-pow(r * 110.0, 2.0));
	if (sharp > 0.01) {
		let tick = t * u.glint.z / u.period;
		let facing = 0.6 + 0.8 * clamp(crest * 20.0 + 0.5, 0.0, 1.0);   // crests catch it more than troughs
		let sp = sparkle(xz * 48.0, tick, n, hv) + 0.7 * sparkle(xz * 104.0 + 17.0, tick + 0.5, n, hv);
		col += sunL * sp * sharp * facing * u.sparkle * 4.0 * hush;
	}

	// the glints through the lens: discs out of focus, points in it
	var discs = 0.0;
	for (var k = 0; k < DISC_LAYERS; k++) { discs += glintDisc(p, f32(k), t); }
	col += sunL * discs * u.sparkle * 1.7;

	// foam: where the long waves pile highest a crest breaks, and what it leaves stays on the water as the wave runs on.
	// The surface is asked where its crests were at five moments back (each spot of water a little off its neighbours'
	// beat, so the trail has a ragged edge, not steps), newest densest.
	if (u.foam > 0.0) {
		let patchy = vnoise(xz * 1.7 + 3.0 * drift) + 0.5 * vnoise(xz * 4.3 - 2.0 * drift);
		let thr = 0.44 - 0.09 * u.foam + 0.10 * (patchy - 0.75);
		let jit = vnoise(xz * 23.0) * 0.7 + vnoise(xz * 61.0) * 0.3;
		var dens = 0.0;
		let rag = xz + 0.07 * (vec2f(vnoise(xz * 5.0 + 31.0), vnoise(xz * 5.0 + 57.0)) - 0.5) + 0.02 * (vec2f(vnoise(xz * 19.0 + 3.0), vnoise(xz * 19.0 + 11.0)) - 0.5);
		for (var j = 0; j < 5; j++) {
			let lag = (f32(j) + jit) * 0.24;
			dens = max(dens, smoothstep(thr - 0.02, thr + 0.10, breakAt(rag, lag)) * exp(-lag * 1.5));
		}
		if (dens > 0.004) {
			// Foam is bubbles packed together: seen whole it is white; as it thins the bubbles burst, round holes open in
			// it at two sizes and grow, and what is left is islands and threads between them. Stretched along the crest and
			// bent by a slow warp, so no two patches are alike. What the lens cannot resolve here softens every edge, and
			// far out of focus the lace is a pale veil.
			let across = vec2f(-wind.y, wind.x);
			var q = vec2f(dot(xz, across) * 15.0, dot(xz, wind) * 30.0);
			q += 1.7 * vec2f(vnoise(xz * 4.2 + drift * 5.0), vnoise(xz * 4.2 + 17.0 - drift * 5.0));
			let aa = 0.04 + r * 22.0;
			let grow = 1.3 - 0.8 * dens;
			let left = (1.0 - holes(q, grow * 0.78, aa)) * (1.0 - 0.85 * holes(q * 2.7 + 4.7, grow * 0.62, aa * 2.7));
			let veil = smoothstep(0.1, 0.9, dens) * 0.36;
			let a = mix(left, veil, smoothstep(0.12, 0.45, aa)) * smoothstep(0.02, 0.2, dens);
			// lit as a rough white thing under the sky and the sun, never brighter than white paper would be there; thin
			// foam lets the water show through
			let foamC = 0.85 * (u.horizon * 0.62 + u.zenith * 0.3 + sunL * 0.07 * (0.4 + nl));
			col = mix(col, foamC, a * (0.5 + 0.3 * dens) * mix(0.3, 1.0, open));
		}
	}

	// a little haze with distance, a soft vignette
	col = mix(col, mix(u.horizon, u.zenith, 0.5) * 0.9, 1.0 - exp(-d * 0.012));
	col *= mix(1.0 - u.quiet.w, 1.0, open);
	let vig = 1.0 - 0.32 * dot(p, p);
	col *= vig;

	// the film: a soft shoulder on the light (worked in linear light to here), then the screen's curve
	col = 1.0 - exp(-col * u.exposure);
	col = pow(col, vec3f(1.0 / 2.2));
	col += (hash33(vec3f(frag, floor(u.time * 24.0))).x - 0.5) * u.grain;
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Starts the water on an element (its first canvas is drawn into).
 *
 * @param {HTMLElement} el The element.
 * @param {WaterSurfaceConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function waterSurface(el, config = {}) {
	const o = waterSettings(config);
	const quality = waterQuality();
	const waves = waterWaves(config);
	const start = frameNow();
	const offset = waterOffset(o);

	const { stop } = createStage(el, {
		shader: waterShader(quality),
		uniforms: UNIFORMS,
		alpha: false,
		scale: Math.min(1, quality.ratio / pixelRatio()),
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ set }) {
			const look = o.lookColors;
			const pitch = (o.pitch * Math.PI) / 180;
			const glint = glintGrid(o);
			const ring = ringOf(o);
			set({
				wave: waves.map((w) => [...w.dir, w.k, w.amp]),
				period: o.loop,
				pitch: [Math.cos(pitch), Math.sin(pitch)],
				tanH: Math.tan(((WATER_FOV / 2) * Math.PI) / 180),
				eye: WATER_EYE,
				focusD: focusDistance(o),
				aperture: Math.max(0, o.aperture),
				sparkle: Math.max(0, o.sparkle),
				grain: o.grain,
				sunDir: sunDirection(o),
				deep: waterLight(look.deep),
				scatter: waterLight(look.scatter),
				horizon: waterLight(look.horizon),
				zenith: waterLight(look.zenith),
				sun: waterLight(look.sun),
				power: look.power,
				exposure: look.exposure * 1.3,
				rough: glint.rough,
				glint: [glint.cell, glint.lives, glint.ticks],
				skyAt: [(o.seed * 1.37) % 7, (o.seed * 2.11) % 5],
				ring: [ring.x, ring.z, ring.omega, ring.amp],
				ampSum: waves.slice(0, GEOMETRY_WAVES).reduce((n, w) => n + w.amp, 0),
				foam: o.foam,
			});
		},
		resize({ set }) {
			set({ quiet: quietUniform(config.quiet, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight)) });
		},
		frame({ set }, now) {
			const time = waterTime(o, now - start) + offset;
			// each wave's phase at this moment in the loop, wrapped to a turn (kept exact here, not at every pixel)
			const phases = wavePhases(waves, time, o.loop);
			set({ time, waveT: waves.map((w, i) => [phases[i * 2], w.peaked, w.omega, 0]) });
		},
	});
	return stop;
}
