/**
 * @module @arraypress/effects-astro/fluted-bokeh
 *
 * Coloured lights out of focus, seen through reeded glass: soft discs of
 * colour drift slowly behind a pane of upright flutes (`mode: 'reeds'`) or
 * a wall of square glass blocks (`mode: 'blocks'`). Each flute shows a
 * narrow slice of what is behind it stretched across its width, red, green
 * and blue each squeezed by a little more or less, so every seam carries a
 * thin rainbow; what is behind is smeared a little upright, as light is
 * through reeds, and each flute has a faint highlight on one seam and a
 * shadow on the other.
 *
 * A block is a pillow of pressed glass lit from behind: its middle shows a
 * slice of what is behind it, its face rolls over toward the rim (which
 * sees well past the block, so each carries its own small bent picture of
 * the lights), two faint crossed waves wobble that picture as pressed glass
 * does, a solid border runs round it, and a thin dark joint with rounded
 * corners parts it from the next. The lights there are brighter at heart
 * than a screen shows and pass through a film-like tone curve: a hot core
 * rolling off through its colour, dim light falling away deep and
 * saturated. A little of the light hangs over the joints, and each block's
 * upper edge carries a fine line of it, faintly even in the dark.
 *
 * A sibling of `<FlutedGlow>` (one ring, orb or rise behind upright flutes)
 * and `<FlutedGlass>` (slanted flutes over pointer-led blooms): several
 * lights, dispersion at the seams, glass blocks, and no pointer, made to
 * sit behind copy.
 *
 * Every clock is in seconds and nothing is kept between frames: the lights
 * and the glass's slicing are here in plain JavaScript too (`bokehLights`,
 * `bokehAt`, `reedSample`, `blockSample`), so a still and a test see what
 * the shader draws.
 *
 * Opaque: it paints its `background` (default near-black) everywhere.
 * Without WebGL nothing is drawn; with prefers-reduced-motion it is one
 * still frame.
 */

import { createStage, SLOW_FPS } from './stage.js';
import { GLSL_HASH33, hash33 } from './hash-noise.js';
import { parseColor, toHex, mixOklab } from './color.js';
import { GLSL_QUIET, quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';

/**
 * @typedef {'reeds' | 'blocks'} BokehGlass
 *
 * @typedef {object} FlutedBokehConfig
 * @property {string[]} [colors] Two to four CSS hex colours for the lights. Default coral, amber and ice blue.
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#050608'] The ground, painted everywhere.
 * @property {BokehGlass} [mode='reeds'] Upright flutes, or a wall of square glass blocks.
 * @property {number} [flutes=28] Flutes across the width (blocks across, for `blocks`).
 * @property {number} [squeeze=0.3] How much of what is behind a flute (or the middle of a block) it shows across its width (lower stretches more).
 * @property {number} [dispersion=0.35] How far red and blue part at the seams (the blocks' rims); 0 for none.
 * @property {number} [streak=0.06] How far the light smears upright, a share of the height; 0 for none.
 * @property {number} [lights=5] Lights behind the glass (1–8).
 * @property {number} [size=0.22] The lights' radius, a share of the height.
 * @property {number} [glow=1] How bright the lights are.
 * @property {number} [drift=0.08] How far the lights wander, a share of the height.
 * @property {number} [rate=0.04] How fast they wander, cycles a second.
 * @property {number} [seams=0.3] How strong the seams' highlights and shadows (or the blocks' joints and edge lights) are; 0 for none.
 * @property {number} [grain=0.04] Fine grain over all of it; 0 for none.
 * @property {number} [seed=0] Where the lights sit and start wandering, so two cards differ.
 * @property {number} [speed=1] Plays every clock faster or slower; 0 for one still frame.
 * @property {{ x?: number, y?: number, radius?: number, depth?: number } | null} [quiet=null]
 *   An area dimmed: centre (0–1 from the top left), radius (share of the height), depth (0–1).
 */

/** The glass, in the order the shader numbers it. */
export const BOKEH_GLASS = /** @type {const} */ (['reeds', 'blocks']);

/** The most lights the shader draws. */
export const MAX_LIGHTS = 8;

/** The settings' defaults, shared by the shader and the JS twin. */
export const BOKEH_DEFAULTS = {
	background: '#050608',
	mode: /** @type {BokehGlass} */ ('reeds'),
	flutes: 28,
	squeeze: 0.3,
	dispersion: 0.35,
	streak: 0.06,
	lights: 5,
	size: 0.22,
	glow: 1,
	drift: 0.08,
	rate: 0.04,
	seams: 0.3,
	grain: 0.04,
	seed: 0,
};

/** The default colours: coral, amber and ice blue, after the owner's fluted-glass references. */
const STAGE = ['#ff4a2a', '#ffb347', '#4fc3ff'];

/**
 * The settings, filled with the defaults, with the glass's number.
 *
 * @param {FlutedBokehConfig} config The settings.
 * @returns {typeof BOKEH_DEFAULTS & { modeIndex: number, speed: number, count: number }} The settings.
 */
export function bokehSettings(config) {
	const o = { ...BOKEH_DEFAULTS, speed: 1, ...config };
	return { ...o, modeIndex: Math.max(0, BOKEH_GLASS.indexOf(o.mode)), count: Math.max(1, Math.min(MAX_LIGHTS, Math.round(o.lights))) };
}

/**
 * The lights: where each sits (shares of the width and height), how big
 * it is (a share of `size`), its colour (an index into the colours) and
 * its own phase, all from the seed.
 *
 * @param {FlutedBokehConfig} config The settings.
 * @returns {{ x: number, y: number, r: number, color: number, phase: number }[]} The lights.
 */
export function bokehLights(config) {
	const o = bokehSettings(config);
	const n = pickColors(config, STAGE).length;
	return Array.from({ length: o.count }, (_, i) => {
		const h = hash33(i * 7.13 + o.seed, o.seed * 3.1 + 1.7, i * 1.31);
		const g = hash33(i * 2.71 + 4.2, o.seed + 9.3, i * 5.9 + o.seed);
		return { x: 0.08 + 0.84 * h[0], y: 0.1 + 0.8 * h[1], r: 0.55 + 0.9 * h[2], color: i % n, phase: g[0] * 6.2831853 };
	});
}

/**
 * The glass block, shared by the shader, `blockSample` and the still.
 *
 * The lens: the middle of a block shows a slice of what is behind it
 * (`slice` × squeeze of its own width, as a flute does), and from `flat`
 * of the way out the face rolls over toward its rim, which sees `reach` ×
 * squeeze half-blocks farther out. A pillow, so every block carries a small
 * bent picture of the lights about it and not one flat tint.
 *
 * Its edge, in half-blocks: `joint` is half the gap to the next block,
 * `round` the corners' radius, `border` the solid band inside the edge
 * where a block's two halves are fused.
 */
export const BOKEH_BLOCK = { slice: 1.6, reach: 7, flat: 0.2, joint: 0.045, round: 0.08, border: 0.16 };

/**
 * The light's tone, for the blocks: `core` is how much brighter than a
 * screen's white a light's heart is, `gain` and `toe` shape the curve that
 * brings it back (1 − exp(−(gain × light)^toe): the toe keeps dim light
 * deep, the exponential is the shoulder).
 */
export const BOKEH_TONE = { core: 1.5, gain: 1.1, toe: 1.6 };

/**
 * A number as GLSL takes it: always with a decimal point.
 *
 * @param {number} n The number.
 * @returns {string} It, as a float literal.
 */
const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/**
 * GLSL for the lights: each light's glow is a product of one falloff
 * across and one down, so the three colours and the three upright taps of
 * the smear cost a handful of falloffs a light and not one a tap.
 * `reedsAt` is the same sum as `bokehAt` below; `blocksAt` is that sum with
 * each light's heart lifted (BOKEH_TONE.core), for the tone curve to bring back.
 */
const GLSL_LIGHTS = `
uniform vec4 uLightAt[${MAX_LIGHTS}];
uniform vec3 uLightCol[${MAX_LIGHTS}];
uniform float uCount;
uniform float uGlow;
uniform float uAspect;
// uLightAt is each light this frame: its centre (worked out once a frame, not at every pixel) and 1.4 over its radius
// squared
// Through upright reeds: red, green and blue seen at three places across (sx), each smeared upright over three taps
// (weights a half and two quarters). Six falloffs a light stand for the nine the taps would take.
vec3 reedsAt(vec3 sx, float y, float streak) {
	vec3 c = vec3(0.0);
	for (int i = 0; i < ${MAX_LIGHTS}; i++) {
		if (float(i) >= uCount) break;
		vec4 l = uLightAt[i];
		vec3 dx = (sx - l.x) * uAspect;
		vec3 dy = vec3(y, y + streak, y - streak) - l.y;
		vec3 across = exp(-dx * dx * l.z);
		vec3 down = exp(-dy * dy * l.z);
		c += uLightCol[i] * across * dot(down, vec3(0.5, 0.25, 0.25));
	}
	return c * uGlow;
}
// Through a glass block: red, green and blue each seen at its own place (sx, sy), smeared upright the same way, with a
// hot core (a light is far brighter at its heart than a screen can show; the tone curve brings it back as near white).
// And at the pixel itself (s), unbent, the light spread a little wider: what the glass and the air scatter (halo).
// Thirteen falloffs a light, where a tap for each colour and each smear, and the halo, would take twenty-eight.
vec3 blocksAt(vec3 sx, vec3 sy, vec2 s, float streak, out vec3 halo) {
	vec3 c = vec3(0.0);
	halo = vec3(0.0);
	for (int i = 0; i < ${MAX_LIGHTS}; i++) {
		if (float(i) >= uCount) break;
		vec4 l = uLightAt[i];
		vec3 dx = (sx - l.x) * uAspect;
		vec3 dy = sy - l.y;
		vec3 up = dy + streak;
		vec3 dn = dy - streak;
		vec3 g = exp(-dx * dx * l.z) * (exp(-dy * dy * l.z) * 0.5 + (exp(-up * up * l.z) + exp(-dn * dn * l.z)) * 0.25);
		c += uLightCol[i] * g * (1.0 + CORE * g * g);
		vec2 d = vec2((s.x - l.x) * uAspect, s.y - l.y);
		halo += uLightCol[i] * exp(-dot(d, d) * l.z * 0.6);
	}
	halo *= uGlow;
	return c * uGlow;
}
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uMode;
uniform float uFlutes;
uniform float uSqueeze;
uniform float uDisp;
uniform float uStreak;
uniform float uSeams;
uniform float uGrain;
uniform vec3 uBg;
#define CORE ${f(BOKEH_TONE.core)}
#define GAIN ${f(BOKEH_TONE.gain)}
#define TOE ${f(BOKEH_TONE.toe)}
${GLSL_QUIET}
${GLSL_HASH33}
${GLSL_LIGHTS}

// Where in its cell a share sits (−1 to 1) and the cell's centre, for a cell count across.
vec2 cellOf(float x, float n) {
	float w = 1.0 / n;
	float i = floor(x / w);
	return vec2((x / w - i) * 2.0 - 1.0, (i + 0.5) * w);
}

// Light as film answers it: a toe (dim light falls away deep and saturated, not grey-brown) and a shoulder (a hot core
// rolls off through its colour to near white, never a clipped flat patch).
vec3 tone(vec3 x) {
	float lum = dot(x, vec3(0.3333));
	x = max(lum + (x - lum) * (1.0 + 0.35 / (1.0 + 4.0 * lum)), 0.0); // dim light keeps its colour
	x += lum * lum * 0.05; // the brightest light spills into every channel
	return 1.0 - exp(-pow(x * GAIN, vec3(TOE)));
}
// How much to turn the light down for it to show a share (open, 0–1) as bright: the tone curve, undone. Dimmed in light
// and not on the screen, a hot core under the copy falls back into its colour; dimmed on the screen it would be a grey veil.
float dimmer(float lum, float open) {
	lum = clamp(lum, 1e-3, 8.0);
	float shown = (1.0 - exp(-pow(lum * GAIN, TOE))) * open;
	return pow(-log(1.0 - shown), 1.0 / TOE) / (GAIN * lum);
}

void main() {
	vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
	vec2 s = px / uRes;
	vec2 q = vec2((s.x - 0.5) * uRes.x / uRes.y, 0.5 - s.y);
	float open = mix(1.0 - uQuiet.w, 1.0, quietOpen(q));
	vec3 col;
	if (uMode < 0.5) {
		vec2 cx = cellOf(s.x, uFlutes);
		float hw = 0.5 / uFlutes;
		// each flute shows a squeezed slice about its centre; red and blue squeezed a little differently
		float sr = cx.y + cx.x * hw * uSqueeze * (1.0 + uDisp);
		float sg = cx.y + cx.x * hw * uSqueeze;
		float sb = cx.y + cx.x * hw * uSqueeze * (1.0 - uDisp);
		col = reedsAt(vec3(sr, sg, sb), s.y, uStreak);
		float seam = 1.0 - uSeams * 0.35 * (1.0 - cos(cx.x * 1.5707963));
		seam += uSeams * 0.3 * smoothstep(-0.86, -1.0, cx.x);
		seam -= uSeams * 0.35 * smoothstep(0.86, 1.0, cx.x);
		col = mix(uBg, uBg + col * max(seam, 0.0), open);
	} else {
		// a wall of pressed-glass blocks, as near square as whole rows allow
		vec2 n = vec2(uFlutes, max(1.0, floor(uFlutes * uRes.y / uRes.x + 0.5)));
		vec2 g = s * n;
		vec2 id = floor(g);
		vec2 k = (g - id) * 2.0 - 1.0; // where in its block, −1 to 1
		vec2 mid = (id + 0.5) / n;
		vec2 hc = 0.5 / n;
		float aa = 2.0 * n.x / uRes.x; // one pixel, in k: every edge below is at least this soft
		vec3 rnd = hash33(vec3(id, 7.0)); // each block its own piece of glass

		// the face is a pillow: a squircle's level sets (smooth all the way round, no crease on the diagonals)
		vec2 k2 = k * k;
		float e = sqrt(sqrt(dot(k2, k2)));
		vec2 dir = k * k2 / max(e * e * e, 1e-4);
		float roll = max(e - ${f(BOKEH_BLOCK.flat)}, 0.0) / ${f(1 - BOKEH_BLOCK.flat)};
		roll *= roll;
		vec2 bend = k * (uSqueeze * ${f(BOKEH_BLOCK.slice)}) + dir * (uSqueeze * ${f(BOKEH_BLOCK.reach)} * roll);

		// the block's edge, rounded at the corners, a thin joint between it and the next
		vec2 qd = abs(k) - ${f(1 - BOKEH_BLOCK.joint - BOKEH_BLOCK.round)};
		float sd = length(max(qd, 0.0)) + min(max(qd.x, qd.y), 0.0) - ${f(BOKEH_BLOCK.round)};
		float glass = 1.0 - smoothstep(-aa, aa, sd);
		float rim = smoothstep(-${f(BOKEH_BLOCK.border)} - aa, -${f(BOKEH_BLOCK.border)} + aa, sd); // the solid border where the two halves are fused

		// pressed glass is never flat: two crossed waves, their slope bending the view, their crests gathering light
		vec2 ph = rnd.xy * 6.2831853;
		float wa = k.x * 3.4 + k.y * 1.3 + ph.x;
		float wb = k.y * 3.9 - k.x * 0.9 + ph.y;
		float calm = 1.0 - rim;
		bend += (cos(wa) * vec2(3.4, 1.3) + 0.7 * cos(wb) * vec2(-0.9, 3.9)) * (0.024 * calm);
		float gather = 1.0 + 0.065 * calm * (sin(wa) + 0.7 * sin(wb));

		// red, green and blue each bent a little more or less, so the picture parts where the glass is steep: at the rim
		float part = uDisp * 0.35;
		vec3 halo;
		vec3 lit = blocksAt(mid.x + hc.x * bend.x * vec3(1.0 + part, 1.0, 1.0 - part), mid.y + hc.y * bend.y * vec3(1.0 + part, 1.0, 1.0 - part), s, uStreak, halo);
		lit *= gather * (0.94 + 0.12 * rnd.z) * (1.0 - 0.15 * rim);
		// light caught in the glass leaves at its edges, and a little hangs in the air over the joints
		lit += halo * (0.1 + 0.25 * rim);
		float joint = clamp(uSeams * 3.2, 0.0, 1.0);
		lit = mix(mix(lit, halo * 0.4, joint), lit, glass);

		// the room's light on the glass: a fine line along each block's upper edges, brighter near the lamps
		float fine = max(aa * 1.25, 0.03);
		float edge = (sd + fine) / fine;
		float line = exp(-edge * edge) * glass;
		float facing = -(dir.x * 0.5 + dir.y * 0.87);
		float around = dot(halo, vec3(0.3333));
		float catches = line * min(1.0, 0.04 / fine) * (max(facing, 0.0) + 0.25 * max(-facing, 0.0));
		lit += uSeams * 0.7 * (halo + around) * catches;

		lit = max(lit, 0.0);
		if (open < 0.999) lit *= dimmer(dot(lit, vec3(0.3333)), open);
		col = uBg + (1.0 - uBg) * tone(lit);
		// and a breath of it in the dark, so the wall is still a wall where no lamp reaches
		col += uSeams * 0.11 * catches * open * vec3(0.85, 0.92, 1.0);
	}
	col += (hash33(vec3(px, floor(uTime * 24.0))).x - 0.5) * uGrain;
	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * Where a light is at a moment (it wanders on a slow loop) and how fast its glow falls off.
 *
 * @param {ReturnType<typeof bokehSettings>} o The settings.
 * @param {ReturnType<typeof bokehLights>[number]} light The light.
 * @param {number} time Seconds (already at its speed).
 * @param {number} aspect The element's width over its height.
 * @returns {[number, number, number]} Its centre (shares of the width and height), and 1.4 over its radius squared.
 */
export function bokehLightAt(o, light, time, aspect) {
	const ph = 2 * Math.PI * time * o.rate + light.phase;
	const r = o.size * light.r;
	return [light.x + (o.drift * Math.sin(ph * 0.9)) / aspect, light.y + o.drift * Math.cos(ph * 0.71), 1.4 / (r * r)];
}

/**
 * The light behind the glass at a point, before the glass (the sum the
 * shader makes at each place the glass looks): red, green and blue, 0 and
 * up.
 *
 * @param {FlutedBokehConfig} config The settings.
 * @param {number} x A share of the width.
 * @param {number} y A share of the height.
 * @param {number} aspect Width over height.
 * @param {number} [time=0] Seconds (already at its speed).
 * @returns {[number, number, number]} The light.
 */
export function bokehAt(config, x, y, aspect, time = 0) {
	const o = bokehSettings(config);
	const cols = bokehColors(config).map((c) => parseColor(c));
	const c = [0, 0, 0];
	for (const l of bokehLights(config)) {
		const [ax, ay, fall] = bokehLightAt(o, l, time, aspect);
		const dx = (x - ax) * aspect;
		const dy = y - ay;
		const k = Math.exp(-(dx * dx + dy * dy) * fall) * o.glow;
		const col = cols[l.color];
		for (let j = 0; j < 3; j++) c[j] += col[j] * k;
	}
	return /** @type {[number, number, number]} */ (c);
}

/**
 * Where behind the reeds a point looks (the shader's slicing, the green
 * channel): each flute shows a slice `squeeze` of its own width, stretched
 * across it.
 *
 * @param {number} x The point, a share of the width (0–1).
 * @param {number} flutes Flutes across the width.
 * @param {number} squeeze The share of a flute's width it shows.
 * @returns {{ x: number, local: number }} The share of the width it shows, and where in its flute it is (−1 to 1).
 */
export function reedSample(x, flutes, squeeze) {
	const w = 1 / flutes;
	const i = Math.floor(x / w);
	const local = (x / w - i) * 2 - 1;
	return { x: (i + 0.5) * w + local * 0.5 * w * squeeze, local };
}

/**
 * Rows of glass blocks: as many as keep the blocks nearest square (the
 * shader's count).
 *
 * @param {number} across Blocks across the width.
 * @param {number} aspect The element's width over its height.
 * @returns {number} Rows, 1 and up.
 */
function blockRows(across, aspect) {
	return Math.max(1, Math.floor(across / aspect + 0.5));
}

/**
 * Where behind a wall of glass blocks a point looks (the shader's lens,
 * the green channel, before the pressed waves wobble it): the middle of a
 * block shows a slice about its centre, as a flute does, and toward the rim
 * the face rolls over and sees well past the block's own edge.
 *
 * @param {number} x The point, a share of the width (0–1).
 * @param {number} y The point, a share of the height (0–1).
 * @param {number} across Blocks across the width.
 * @param {number} down Rows of blocks.
 * @param {number} squeeze The share of a block its middle shows (`squeeze`).
 * @returns {{ x: number, y: number, localX: number, localY: number }} Where it looks (shares of the width and height),
 *   and where in its block the point is (−1 to 1 each way).
 */
export function blockSample(x, y, across, down, squeeze) {
	// each way, the cell's centre and where in the cell the point is: a flute's slicing with nothing shown
	const cx = reedSample(x, across, 0);
	const cy = reedSample(y, down, 0);
	const kx = cx.local;
	const ky = cy.local;
	// a squircle's level sets: 0 at the centre, 1 at the middle of each side, smooth all the way round
	const e = Math.sqrt(Math.sqrt(kx ** 4 + ky ** 4));
	const roll = (Math.max(e - BOKEH_BLOCK.flat, 0) / (1 - BOKEH_BLOCK.flat)) ** 2;
	const out = (squeeze * BOKEH_BLOCK.reach * roll) / Math.max(e ** 3, 1e-4);
	return {
		x: cx.x + (0.5 / across) * (kx * squeeze * BOKEH_BLOCK.slice + kx ** 3 * out),
		y: cy.x + (0.5 / down) * (ky * squeeze * BOKEH_BLOCK.slice + ky ** 3 * out),
		localX: kx,
		localY: ky,
	};
}

/**
 * How far the lights are turned down behind the blocks so a wall of them does not burn out: 1 while the lights
 * together cover up to about two thirds of the wall, less as they cover more (six large lights overlapping would sum
 * to a white sheet with no colour left in it; a camera would stop down for them). Always 1 for the reeds.
 *
 * @param {FlutedBokehConfig} config The settings (`mode`, `lights`, `size`, `seed`).
 * @param {number} [aspect=0.8] The element's width over its height.
 * @returns {number} The share of the lights' brightness kept, 0–1.
 */
export function blockExposure(config, aspect = 0.8) {
	const o = bokehSettings(config);
	if (o.modeIndex !== 1) return 1;
	const cover = bokehLights(config).reduce((n, l) => n + Math.PI * (o.size * l.r) ** 2, 0) / Math.max(0.1, aspect);
	return Math.min(1, 1.15 / (0.45 + cover));
}

/**
 * The lights' colours as the shader takes them: two to four.
 *
 * @param {FlutedBokehConfig} config The settings.
 * @returns {string[]} The colours.
 */
export function bokehColors(config) {
	return pickColors(config, STAGE).slice(0, 4);
}

/**
 * A CSS `background` that stands in for the lights before the shader
 * starts and without WebGL: the lights as soft radial gradients, under
 * upright stripes for the reeds or, for the blocks, thin dark joints with
 * each block shaded toward its edge.
 *
 * @param {FlutedBokehConfig} config The settings (`colors`/`palette`, `background`, `mode`, `flutes`, `lights`, `size`, `seed`).
 * @param {number} [aspect=0.8] The element's width over its height (a 4:5 card by default).
 * @returns {string} The CSS background.
 */
export function bokehStill(config, aspect = 0.8) {
	const o = bokehSettings(config);
	const cols = bokehColors(config);
	const ground = toHex(parseColor(o.background));
	const lights = bokehLights(config).map((l) => {
		const c = toHex(mixOklab(parseColor(ground), parseColor(cols[l.color]), 0.85));
		const rx = Math.round(((o.size * l.r) / aspect) * 100);
		const ry = Math.round(o.size * l.r * 100);
		return `radial-gradient(${rx}% ${ry}% at ${Math.round(l.x * 100)}% ${Math.round(l.y * 100)}%, ${c} 0%, transparent 100%)`;
	});
	const w = 100 / Math.max(1, o.flutes);
	if (o.modeIndex !== 1) {
		const reeds = `repeating-linear-gradient(90deg, rgba(255,255,255,0.07) 0, transparent ${(w * 0.15).toFixed(2)}%, transparent ${(w * 0.8).toFixed(2)}%, rgba(0,0,0,0.3) ${w.toFixed(2)}%)`;
		return [reeds, ...lights, ground].join(', ');
	}
	/**
	 * One way of the blocks' grid: a dark joint on each cell's edge, the glass shaded in from it over its border.
	 *
	 * @param {number} angle The gradient's angle, degrees (90 for columns, 180 for rows).
	 * @param {number} cell A cell's size, a percentage of the element.
	 * @returns {string} The repeating gradient.
	 */
	const joints = (angle, cell) => {
		// BOKEH_BLOCK's sizes are in half-blocks: half of each is its share of a cell
		const [j, b, bEnd, jEnd, end] = [BOKEH_BLOCK.joint / 2, (BOKEH_BLOCK.joint + BOKEH_BLOCK.border) / 2, 1 - (BOKEH_BLOCK.joint + BOKEH_BLOCK.border) / 2, 1 - BOKEH_BLOCK.joint / 2, 1].map((share) => `${(cell * share).toFixed(2)}%`);
		return `repeating-linear-gradient(${angle}deg, rgba(0,0,0,0.6) 0, rgba(0,0,0,0.6) ${j}, rgba(0,0,0,0.14) ${j}, transparent ${b}, transparent ${bEnd}, rgba(0,0,0,0.14) ${jEnd}, rgba(0,0,0,0.6) ${jEnd}, rgba(0,0,0,0.6) ${end})`;
	};
	return [joints(90, w), joints(180, 100 / blockRows(Math.max(1, o.flutes), aspect)), ...lights, ground].join(', ');
}

/**
 * Starts the lights and the glass on an element: a canvas inside it (its
 * first), at the stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {FlutedBokehConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function flutedBokeh(el, config) {
	const o = bokehSettings(config);
	const lights = bokehLights(config);
	const rgb = (/** @type {string[]} */ cs) => lights.map((l) => parseColor(cs[l.color % cs.length]));
	let colours = rgb(bokehColors(config));
	const ground = parseColor(o.background);
	const start = frameNow();
	const at = new Float32Array(MAX_LIGHTS * 4);
	const flat = new Float32Array(MAX_LIGHTS * 3);
	let aspect = 0.8;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: false,
		still: o.speed <= 0,
		fps: SLOW_FPS, // slow motion: every other frame of a 60 Hz screen is as smooth to the eye
		setup({ gl, uniform }) {
			gl.uniform1f(uniform('uMode'), o.modeIndex);
			gl.uniform1f(uniform('uFlutes'), Math.max(1, o.flutes));
			gl.uniform1f(uniform('uSqueeze'), o.squeeze);
			gl.uniform1f(uniform('uDisp'), o.dispersion);
			gl.uniform1f(uniform('uStreak'), o.streak);
			gl.uniform1f(uniform('uSeams'), o.seams);
			gl.uniform1f(uniform('uGrain'), o.grain);
			gl.uniform1f(uniform('uCount'), lights.length);
			gl.uniform1f(uniform('uGlow'), o.glow);
			gl.uniform3f(uniform('uBg'), ground[0], ground[1], ground[2]);
		},
		resize({ gl, uniform }) {
			const w = Math.max(1, el.clientWidth);
			const h = Math.max(1, el.clientHeight);
			aspect = w / h;
			gl.uniform1f(uniform('uAspect'), aspect);
			gl.uniform1f(uniform('uGlow'), o.glow * blockExposure(config, aspect));
			gl.uniform4f(uniform('uQuiet'), ...quietUniform(config.quiet, w / h));
		},
		uniforms({ gl, uniform }, now) {
			const t = ((now - start) / 1000) * Math.max(0, o.speed);
			gl.uniform1f(uniform('uTime'), t);
			lights.forEach((l, i) => at.set(bokehLightAt(o, l, t, aspect), i * 4));
			gl.uniform4fv(uniform('uLightAt[0]'), at);
			colours.forEach((c, i) => flat.set(c, i * 3));
			gl.uniform3fv(uniform('uLightCol[0]'), flat);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colours = rgb(bokehColors({ colors: next.colors }));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
