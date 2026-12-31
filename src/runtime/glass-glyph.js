/**
 * @module @arraypress/effects-astro/glass-glyph
 *
 * A character or a logo as a thick slab of dark, smoked glass, lit from
 * behind by one coloured light: four beams turning out from a point like a
 * pinwheel, sharp on one side and fading on the other. Outside the glass the
 * light is only a dim trace on a near-black ground; the slab catches it,
 * carries it through its body and glows with it along its bevels, so the
 * glass is the lit thing. The light stays put; the slab turns slowly on its
 * own and leans a little away from the pointer, so its side walls show and
 * the highlights slide along its bevels.
 *
 * Through the glass the beams are softened, shifted and split into colour,
 * hardest across the bevels, and muted by the smoke; a bright rim runs round
 * the outer edge and a fainter crease where the bevel meets the face, both
 * brightest where they face the light or the beams, and the bevels mirror
 * the light back.
 *
 * The lens model (edge-weighted refraction, rim, glint and fresnel) is
 * adapted from shaders.com's Glass component (MIT, © 2026 Shader Effects
 * Inc.; see LICENSE).
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGL it removes its canvas and the element's background shows. With
 * reduced motion it is one still frame, the slab turned a little.
 */

import { createStage } from './stage.js';
import { drawShape, distanceField, blurField } from './shape.js';
import { parseColor, toOklab, fromOklab } from './color.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { lightVector } from './glass-optics.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';
import { withDefaults } from './settings.js';

/**
 * @typedef {object} GlassGlyphConfig
 * @property {string} [text] The character or word to make of glass.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to make of glass instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the shape sits, each 0–1 from the top left (default: the right half).
 * @property {{ x: number, y: number }} [light] Where the beams of light cross, each 0–1 from the top left (default: two fifths of the way into the shape's area, a little below its middle).
 * @property {string[]} [colors] The light's colour, then the glass's tint (default acid green, white).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`. Its first colour lights the glass; its glint is the highlight.
 * @property {string} [background='#050505'] The ground.
 * @property {number} [refraction=1] How hard the glass bends what is behind it, most of all across its bevels, 0–2.
 * @property {number} [thickness=0.035] How wide the bevel round the edge is, a share of the height, 0.01–0.1.
 * @property {number} [zoom=1.04] How much the glass magnifies the light behind it, 1–1.3.
 * @property {number} [aberration=0.6] How far the colours part where it bends, 0–2; 0 for none.
 * @property {number} [frost=0] Frosted glass: how much more the light through it is blurred, 0–1.
 * @property {number} [tint=0.1] How much the glass takes the tint colour, 0–1.
 * @property {number} [highlight=0.8] The lit rims and the glints, 0–2.
 * @property {number} [fresnel=0.5] How much the bevels mirror the light, 0–1.
 * @property {number} [lightAngle=135] Where the light on the rims comes from, degrees, 0–360 (0 right, 90 top).
 * @property {number} [glow=1] How strong the coloured light is, 0–2.
 * @property {number} [ambient=0.1] How much of the light shows outside the glass, 0–1: 0 is a black ground, 1 the full beams.
 * @property {boolean} [halftone=false] Dither the light outside the glass into dots where it fades.
 * @property {number} [sway=1] How far the slab turns on its own and away from the pointer, 0–2; 0 holds it still.
 */

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform sampler2D uSdf;
uniform vec2 uSdfTexel;
uniform float uSpread;
uniform vec2 uCross;
uniform vec2 uTilt;
uniform vec3 uGlow;
uniform vec3 uGlass;
uniform vec3 uTint;
uniform vec3 uGround;
uniform float uRefraction;
uniform float uBevel;
uniform float uZoom;
uniform float uAberration;
uniform float uFrost;
uniform float uTintAmount;
uniform float uHighlight;
uniform float uFresnel;
uniform vec2 uLightDir;
uniform float uGlowAmount;
uniform float uAmbient;
uniform float uHalftone;

const float TAU = 6.2831853;
// How deep the slab is, in heights: how far its back face slides as it turns.
const float SLAB = 0.15;
const vec3 LUMA = vec3(0.299, 0.587, 0.114);

// The distance field: 0.5 at the shape's edge, more inside.
float field(vec2 uv) { return texture2D(uSdf, vec2(uv.x, 1.0 - uv.y)).r; }
// How far inside the edge, in heights; negative outside.
float depthAt(vec2 uv) { return (field(uv) - 0.5) * 2.0 * uSpread; }

// One beam of the pinwheel: sharp along its axis at angle 'axis', fading
// counter-clockwise over about 'width' radians. 'edge' softens the sharp
// side, in heights.
float beam(float angle, float r, float axis, float width, float edge) {
	float s = mod(angle - axis + 3.14159265, TAU) - 3.14159265;
	float e = edge / max(r, 1e-3);
	return smoothstep(-e, e, s) * exp(-max(s, 0.0) / width);
}

// The light behind the glass, 0 dark to about 1: four beams turning out from
// where they cross. 'soft' (0 sharp, 1 through thick glass) blurs their edges.
float light(vec2 uv, float soft) {
	vec2 d = (uv - uCross) * vec2(uRes.x / uRes.y, 1.0);
	float r = length(d);
	float a = atan(d.y, d.x);
	float edge = mix(1.5 / uRes.y, 0.05, soft);
	float spread = 1.0 + soft * 0.6;
	// Right and up are the main beams; down and left are their echoes.
	float b = beam(a, r, 0.0, 0.24 * spread, edge) * 1.0
		+ beam(a, r, 1.5708, 0.22 * spread, edge) * 0.85
		+ beam(a, r, -1.5708, 0.18 * spread, edge) * 0.24
		+ beam(a, r, 3.14159, 0.16 * spread, edge) * 0.18;
	// Brighter away from the crossing, and a haze round it.
	b *= smoothstep(0.0, 0.6, r) * 0.8 + 0.2;
	b += exp(-r * r * 12.0) * 0.06;
	return b * uGlowAmount;
}

// The light as the smoked glass shows it: its colour, muted, going pale where it is brightest.
vec3 lit(vec2 uv, float soft) {
	float b = light(uv, soft);
	return uGlass * b + vec3(pow(clamp(b, 0.0, 1.0), 3.0) * 0.15);
}

// The ground outside the glass: near black, the light only a dim trace of
// itself ('uAmbient'), dithered into dots with 'uHalftone'.
vec3 ground(vec2 uv) {
	float b = light(uv, 0.0);
	// Dots on a fine grid, as big as the light is bright, mixed in where it fades.
	vec2 cell = fract(uv * uRes / (4.0 * max(uRes.y / 760.0, 1.0))) - 0.5;
	float spot = smoothstep(0.08, -0.08, length(cell) - sqrt(clamp(b, 0.0, 1.0)) * 0.62);
	float fade = smoothstep(0.02, 0.2, b) * (1.0 - smoothstep(0.35, 0.8, b));
	b = mix(b, spot * min(b * 1.6, 1.0), fade * uHalftone * 0.5);
	return uGround + uGlow * b * uAmbient;
}

void main() {
	vec2 uv = gl_FragCoord.xy / uRes;
	float aspect = uRes.x / uRes.y;
	float pxH = 1.0 / uRes.y;
	vec2 toUv = vec2(1.0 / aspect, 1.0);
	float d = depthAt(uv);
	// The light the slab gathers and carries through its body, broad and soft.
	float carry = light(uv, 1.0);

	// Outside: the dark ground, and a faint haze where the lit glass glows into it.
	vec3 back = ground(uv) + uGlass * carry * exp(min(d, 0.0) / 0.01) * 0.08;

	// The back face: the shape slid against the turn, a slab's depth behind.
	// Between it and the front are the side walls.
	vec2 slide = -uTilt * SLAB * toUv;
	float dBack = depthAt(uv - slide);
	float wall = max(max(dBack, depthAt(uv - slide * 0.5)), d);
	if (wall < -pxH * 2.0) { gl_FragColor = vec4(back, 1.0); return; }

	float soft = clamp(0.4 + uFrost, 0.0, 1.0);
	vec3 rimTone = mix(vec3(1.0), uGlass, 0.3);
	vec3 L = normalize(vec3(uLightDir, 0.9));
	// The smoked glass itself: near black, warmed by the light it carries.
	vec3 smoke = uGround + uGlass * (0.01 + carry * 0.04);

	// The side walls: glass seen edge on, carrying the light and lit where
	// they face it, with the back face's edge as a fainter line.
	float wallCover = clamp(wall / (pxH * 1.2), 0.0, 1.0);
	float wallLit = clamp(dot(normalize(uTilt + 1e-5), uLightDir) * 0.5 + 0.5, 0.0, 1.0);
	vec3 side = smoke + lit(uv + slide * 2.0, soft) * 0.5 + uGlass * carry * 0.2;
	side += rimTone * (0.05 + 0.18 * wallLit) * uHighlight;
	float backLine = clamp(1.0 - abs(dBack - pxH) / (pxH * 1.3), 0.0, 1.0);
	side += rimTone * backLine * (0.25 + carry) * 0.5 * uHighlight;
	vec3 col = mix(back, side, wallCover);

	// The front face.
	vec2 t = uSdfTexel * 3.0;
	vec2 grad = vec2(field(uv + vec2(t.x, 0.0)) - field(uv - vec2(t.x, 0.0)), field(uv + vec2(0.0, t.y)) - field(uv - vec2(0.0, t.y)));
	vec2 inward = grad / max(length(grad), 1e-5);
	// The bevel: steepest at the lip, a steady slope across, and flat past the crease.
	float s = clamp(d / max(uBevel, 0.002), 0.0, 1.0);
	float crease = 1.0 - smoothstep(1.0 - (pxH * 2.0) / max(uBevel, 0.002), 1.0, s);
	float slope = (0.9 + 1.6 * pow(1.0 - s, 4.0)) * crease;
	vec3 n = normalize(vec3(-inward * slope + uTilt, 1.0));

	// Through the glass: the light at full strength, refracted by the surface,
	// magnified about the crossing, softened, and split into colour.
	vec3 r = refract(vec3(0.0, 0.0, -1.0), n, 0.67);
	vec2 offset = r.xy / max(-r.z, 0.2) * 0.12 * uRefraction * toUv;
	vec2 lens = uCross + (uv - uCross) / uZoom + offset;
	vec2 split = offset * uAberration * 0.18;
	float thick = mix(soft, 1.0, (1.0 - s) * 0.2);
	vec3 through = vec3(lit(lens + split, thick).r, lit(lens, thick).g, lit(lens - split, thick).b) * 1.35;
	// Tinted, keeping its brightness.
	vec3 tinted = mix(through, uTint * dot(through, LUMA) / max(dot(uTint, LUMA), 1e-3), uTintAmount);

	// The bevels catch the light: they mirror it from along the reflected ray,
	// and the light trapped in the slab glows out of them.
	float edge = 1.0 - s;
	float fres = pow(1.0 - n.z, 1.5) * uFresnel * 2.2;
	vec3 m = reflect(vec3(0.0, 0.0, -1.0), n);
	vec3 mirrored = lit(uv + m.xy * 0.45 * toUv, 0.4) * 1.3 + uGlass * carry * 0.3 + vec3(0.02);
	vec3 face = smoke + tinted * (1.0 - fres * 0.35) + mirrored * fres + uGlass * carry * edge * edge * 0.12;

	// The rim at the lip, the crease where the bevel meets the face, and the
	// glints on the slope; brightest where they face the light or the beams.
	float facing = clamp(dot(-inward, uLightDir) * 0.5 + 0.5, 0.0, 1.0);
	float rim = clamp(1.0 - abs(d - pxH * 1.2) / (pxH * 1.4), 0.0, 1.0);
	float seam = clamp(1.0 - abs(d - uBevel) / (pxH * 1.4), 0.0, 1.0);
	vec3 h = normalize(L + vec3(0.0, 0.0, 1.0));
	float glint = pow(max(dot(n, h), 0.0), 70.0) * (1.0 - s * 0.6);
	float catchLight = 0.5 + min(carry, 1.0) * 0.9;
	face += rimTone * uHighlight * catchLight * (rim * (0.7 + 0.9 * facing) + seam * (0.12 + 0.4 * facing) + glint * 1.4);

	float inside = clamp(d / (pxH * 1.5), 0.0, 1.0);
	gl_FragColor = vec4(mix(col, face, smoothstep(0.0, 1.0, inside)), 1.0);
}
`;

/** The defaults: clear glass in the right half, lit acid green, on near black. */
export const GLYPH_DEFAULTS = Object.freeze({
	area: { x: 0.45, y: 0.05, width: 0.55, height: 0.9 },
	background: '#050505',
	refraction: 1,
	thickness: 0.035,
	zoom: 1.04,
	aberration: 0.6,
	frost: 0,
	tint: 0.1,
	highlight: 0.8,
	fresnel: 0.5,
	lightAngle: 135,
	glow: 1,
	ambient: 0.1,
	halftone: false,
	sway: 1,
});

/** The light and the tint when none are given: acid green, and clear glass. */
const COLORS = ['#c6ff00', '#ffffff'];

/** How far the slab turns on its own, and how much further the pointer can turn it. */
const SWAY = 0.07;
const LEAN = 0.16;

/** How far the light shifts with the pointer: a touch of parallax, no more. */
const PARALLAX = 0.012;

/** How much of the light's colour the smoked glass keeps. */
const SMOKE = 0.8;

/** The finest the shape's field is drawn, in pixels across: it is smooth, so the GPU's filtering does the rest. */
const FIELD_WIDTH = 640;

/**
 * The colours as the shader takes them, RGB 0–1.
 *
 * @typedef {object} GlyphColors
 * @property {import('./color.js').Rgb} glow The light's.
 * @property {import('./color.js').Rgb} glass The light's in the smoked glass: the same lightness, its chroma muted in Oklab.
 * @property {import('./color.js').Rgb} tint The glass's own.
 */

/**
 * Works out the colours.
 *
 * @param {string[]} colors The light's colour, then the glass's tint (the light's again without one).
 * @returns {GlyphColors} What the shader takes.
 */
export function glyphColors([light, tint = light]) {
	const glow = parseColor(light);
	const [L, a, b] = toOklab(glow);
	return { glow, glass: fromOklab([L, a * SMOKE, b * SMOKE]), tint: parseColor(tint) };
}

/**
 * The colours an effect starts with: its own, its palette's (the first lights the glass, its glint is the tint), or the
 * defaults.
 *
 * @param {GlassGlyphConfig} config The settings.
 * @returns {GlyphColors} What the shader takes.
 */
export function startColors(config) {
	return glyphColors(pickColors(config, COLORS, (p) => [p.colors[0], p.glint]));
}

/**
 * How finely the shape's field is drawn for a canvas.
 *
 * @param {{ width: number, height: number }} canvas The canvas, pixels.
 * @returns {{ width: number, height: number, reach: number }} The field's size in pixels, and how far from the shape's
 *   edge it reaches in them: well past the bevel.
 */
export function glyphFieldSize(canvas) {
	const width = Math.min(FIELD_WIDTH, canvas.width);
	return { width, height: Math.max(1, Math.round((width * canvas.height) / canvas.width)), reach: Math.round(width / 12) };
}

/**
 * Draws the shape's signed distance, one byte a pixel, rows from the top: 0.5 at its edge, more inside. It is blurred a
 * little, so the edges' slope is smooth.
 *
 * @param {GlassGlyphConfig} config The settings.
 * @param {ReturnType<typeof glyphFieldSize>} size How finely.
 * @returns {Promise<Uint8Array>} The field.
 * @throws {Error} When the shape's image cannot be loaded.
 */
export async function glyphField(config, { width, height, reach }) {
	const { text, font, src, area = GLYPH_DEFAULTS.area } = config;
	const mask = await drawShape({ text, font, src, area, padding: 0.06 }, width, height);
	return blurField(distanceField(mask, reach), width, height, width / 200);
}

/**
 * How the slab turns: slowly on its own, and away from the pointer, showing the wall on its side; the light behind it
 * shifts a touch with the pointer.
 *
 * @param {HTMLElement} el The element the pointer is followed over.
 * @param {GlassGlyphConfig} config The settings.
 * @returns {(seconds: number | null) => { tilt: [number, number], cross: [number, number] }} Moves it on a frame, given the
 *   seconds since it started (null for a still frame, held where the slab is turned a little so its walls show): the
 *   slab's lean, right and up, and where the beams cross, 0–1 from the bottom left.
 */
export function glyphMotion(el, config) {
	const area = config.area ?? GLYPH_DEFAULTS.area;
	const sway = config.sway ?? GLYPH_DEFAULTS.sway;
	const cross = { x: config.light?.x ?? area.x + area.width * 0.42, y: 1 - (config.light?.y ?? area.y + area.height * 0.6) };
	const tilt = { x: 0, y: 0 };
	const shift = { x: 0, y: 0 };
	return (seconds) => {
		const p = seconds !== null && canHover() ? pointerIn(el) : null;
		const t = seconds ?? 7;
		const lean = p?.inside ? { x: (0.5 - p.x) * 2, y: (0.5 - p.y) * 2 } : { x: 0, y: 0 };
		const goal = {
			x: (Math.sin(t * 0.31) * 0.7 + Math.sin(t * 0.13 + 2) * 0.3) * SWAY + lean.x * LEAN,
			y: (Math.sin(t * 0.23 + 1.3) * 0.7 + Math.sin(t * 0.11) * 0.3) * SWAY * 0.7 + lean.y * LEAN * 0.6,
		};
		const ease = seconds === null ? 1 : 0.04;
		tilt.x += (goal.x * sway - tilt.x) * ease;
		tilt.y += (goal.y * sway - tilt.y) * ease;
		shift.x += (-lean.x * PARALLAX - shift.x) * ease;
		shift.y += (-lean.y * PARALLAX - shift.y) * ease;
		return { tilt: [tilt.x, tilt.y], cross: [cross.x + shift.x, cross.y + shift.y] };
	};
}

/**
 * Starts glass on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {GlassGlyphConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassGlyph(el, config) {
	const c = withDefaults(GLYPH_DEFAULTS, config);
	let colors = startColors(config);
	const start = frameNow();
	const motion = glyphMotion(el, config);
	/** Bumped on each resize, so a slow shape drawn for an old size is dropped. */
	let generation = 0;

	const { stage, stop } = createStage(el, {
		fragment: FRAG,
		alpha: false,
		setup({ gl, uniform }) {
			gl.uniform1i(uniform('uSdf'), 0);
			gl.uniform1f(uniform('uRefraction'), c.refraction);
			gl.uniform1f(uniform('uBevel'), c.thickness);
			gl.uniform1f(uniform('uZoom'), c.zoom);
			gl.uniform1f(uniform('uAberration'), c.aberration);
			gl.uniform1f(uniform('uFrost'), c.frost);
			gl.uniform1f(uniform('uTintAmount'), c.tint);
			gl.uniform1f(uniform('uHighlight'), c.highlight);
			gl.uniform1f(uniform('uFresnel'), c.fresnel);
			gl.uniform1f(uniform('uGlowAmount'), c.glow);
			gl.uniform1f(uniform('uAmbient'), c.ambient);
			gl.uniform1f(uniform('uHalftone'), c.halftone ? 1 : 0);
			gl.uniform2fv(uniform('uLightDir'), lightVector(c.lightAngle));
			gl.uniform3fv(uniform('uGround'), parseColor(c.background));
			const texture = gl.createTexture();
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			// Empty until the shape is drawn: all outside.
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([0]));
		},
		resize({ gl, uniform, canvas }) {
			const size = glyphFieldSize(canvas);
			const { width, height, reach } = size;
			const mine = ++generation;
			glyphField(config, size)
				.then((sdf) => {
					if (mine !== generation) return;
					gl.activeTexture(gl.TEXTURE0);
					gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
					gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, width, height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, sdf);
					gl.useProgram(stage?.program ?? null);
					gl.uniform2f(uniform('uSdfTexel'), 1 / width, 1 / height);
					// The field's reach, in heights of the canvas.
					gl.uniform1f(uniform('uSpread'), reach / height);
					if (stage?.still) stage.redraw();
				})
				.catch((error) => console.warn('[effects-astro]', error));
		},
		uniforms({ gl, uniform, still }, now) {
			const { tilt, cross } = motion(still ? null : (now - start) / 1000);
			gl.uniform2fv(uniform('uTilt'), tilt);
			gl.uniform2fv(uniform('uCross'), cross);
			gl.uniform3fv(uniform('uGlow'), colors.glow);
			gl.uniform3fv(uniform('uGlass'), colors.glass);
			gl.uniform3fv(uniform('uTint'), colors.tint);
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = glyphColors(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
