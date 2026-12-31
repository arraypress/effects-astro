/**
 * @module @arraypress/effects-astro/glass-glyph.gpu
 *
 * Draws the slab of dark, smoked glass of ./glass-glyph.js, lit from behind
 * by four beams. The defaults, the colours, the shape's field and how the
 * slab turns are in that file; here are the shader and what feeds it.
 *
 * The lens model (edge-weighted refraction, rim, glint and fresnel) is
 * adapted from shaders.com's Glass component (MIT, © 2026 Shader Effects
 * Inc.; see LICENSE).
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes } from './gpu-texture.js';
import { GLYPH_DEFAULTS, glyphColors, glyphField, glyphFieldSize, glyphMotion, startColors } from './glass-glyph.js';
import { lightVector } from './glass-optics.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { latest } from './latest.js';
import { frameNow } from './loop.js';
import { withDefaults } from './settings.js';

/** What the shader reads, as `u.name`. Those named after a setting are that setting; colours are sRGB. */
const UNIFORMS = {
	sdfTexel: 'vec2f', // one pixel of the field, 0–1
	spread: 'f32', // how far the field reaches from the shape's edge, heights
	cross: 'vec2f', // where the beams cross, 0–1, y up (`glyphMotion`)
	tilt: 'vec2f', // the slab's lean, right and up (`glyphMotion`)
	glowColor: 'vec3f', // the light's colour (`glyphColors`)
	glass: 'vec3f', // the light's colour in the smoked glass
	tintColor: 'vec3f', // the glass's own colour
	ground: 'vec3f', // `background`
	refraction: 'f32',
	bevel: 'f32', // `thickness`
	zoom: 'f32',
	aberration: 'f32',
	frost: 'f32',
	tint: 'f32',
	highlight: 'f32',
	fresnel: 'f32',
	lightDir: 'vec2f', // `lightAngle`, as a unit vector
	glow: 'f32',
	ambient: 'f32',
	halftone: 'f32',
};

/** The fragment shader: the ground and the beams on it, then the slab's side walls, then its front face. */
const SHADER = `
const PI = 3.14159265;
const TAU = 6.2831853;
// How deep the slab is, in heights: how far its back face slides as it turns.
const SLAB = 0.15;
const LUMA = vec3f(0.299, 0.587, 0.114);

// The distance field: 0.5 at the shape's edge, more inside.
fn field(uv: vec2f) -> f32 { return textureSampleLevel(sdf, sdfSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).r; }
// How far inside the edge, in heights; negative outside.
fn depthAt(uv: vec2f) -> f32 { return (field(uv) - 0.5) * 2.0 * u.spread; }

// One beam of the pinwheel: sharp along its axis at angle 'axis', fading
// counter-clockwise over about 'width' radians. 'edge' softens the sharp
// side, in heights.
fn beam(angle: f32, r: f32, axis: f32, width: f32, edge: f32) -> f32 {
	let turn = angle - axis + PI;
	let s = turn - TAU * floor(turn / TAU) - PI;
	let e = edge / max(r, 1e-3);
	return smoothstep(-e, e, s) * exp(-max(s, 0.0) / width);
}

// The light behind the glass, 0 dark to about 1: four beams turning out from
// where they cross. 'soft' (0 sharp, 1 through thick glass) blurs their edges.
fn light(uv: vec2f, soft: f32) -> f32 {
	let d = (uv - u.cross) * vec2f(u.res.x / u.res.y, 1.0);
	let r = length(d);
	let a = atan2(d.y, d.x);
	let edge = mix(1.5 / u.res.y, 0.05, soft);
	let spread = 1.0 + soft * 0.6;
	// Right and up are the main beams; down and left are their echoes.
	var b = beam(a, r, 0.0, 0.24 * spread, edge) * 1.0
		+ beam(a, r, 1.5708, 0.22 * spread, edge) * 0.85
		+ beam(a, r, -1.5708, 0.18 * spread, edge) * 0.24
		+ beam(a, r, 3.14159, 0.16 * spread, edge) * 0.18;
	// Brighter away from the crossing, and a haze round it.
	b *= smoothstep(0.0, 0.6, r) * 0.8 + 0.2;
	b += exp(-r * r * 12.0) * 0.06;
	return b * u.glow;
}

// The light as the smoked glass shows it: its colour, muted, going pale where it is brightest.
fn lit(uv: vec2f, soft: f32) -> vec3f {
	let b = light(uv, soft);
	return u.glass * b + vec3f(pow(clamp(b, 0.0, 1.0), 3.0) * 0.15);
}

// The ground outside the glass: near black, the light only a dim trace of
// itself (u.ambient), dithered into dots with u.halftone.
fn groundAt(uv: vec2f) -> vec3f {
	var b = light(uv, 0.0);
	// Dots on a fine grid, as big as the light is bright, mixed in where it fades.
	let cell = fract(uv * u.res / (4.0 * max(u.res.y / 760.0, 1.0))) - 0.5;
	let spot = 1.0 - smoothstep(-0.08, 0.08, length(cell) - sqrt(clamp(b, 0.0, 1.0)) * 0.62);
	let fade = smoothstep(0.02, 0.2, b) * (1.0 - smoothstep(0.35, 0.8, b));
	b = mix(b, spot * min(b * 1.6, 1.0), fade * u.halftone * 0.5);
	return u.ground + u.glowColor * b * u.ambient;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = vec2f(pos.x, u.res.y - pos.y) / u.res;
	let aspect = u.res.x / u.res.y;
	let pxH = 1.0 / u.res.y;
	let toUv = vec2f(1.0 / aspect, 1.0);
	let d = depthAt(uv);
	// The light the slab gathers and carries through its body, broad and soft.
	let carry = light(uv, 1.0);

	// Outside: the dark ground, and a faint haze where the lit glass glows into it.
	let back = groundAt(uv) + u.glass * carry * exp(min(d, 0.0) / 0.01) * 0.08;

	// The back face: the shape slid against the turn, a slab's depth behind.
	// Between it and the front are the side walls.
	let slide = -u.tilt * SLAB * toUv;
	let dBack = depthAt(uv - slide);
	let wall = max(max(dBack, depthAt(uv - slide * 0.5)), d);
	if (wall < -pxH * 2.0) { return vec4f(back, 1.0); }

	let soft = clamp(0.4 + u.frost, 0.0, 1.0);
	let rimTone = mix(vec3f(1.0), u.glass, 0.3);
	let L = normalize(vec3f(u.lightDir, 0.9));
	// The smoked glass itself: near black, warmed by the light it carries.
	let smoke = u.ground + u.glass * (0.01 + carry * 0.04);

	// The side walls: glass seen edge on, carrying the light and lit where
	// they face it, with the back face's edge as a fainter line.
	let wallCover = clamp(wall / (pxH * 1.2), 0.0, 1.0);
	let wallLit = clamp(dot(normalize(u.tilt + 1e-5), u.lightDir) * 0.5 + 0.5, 0.0, 1.0);
	var side = smoke + lit(uv + slide * 2.0, soft) * 0.5 + u.glass * carry * 0.2;
	side += rimTone * (0.05 + 0.18 * wallLit) * u.highlight;
	let backLine = clamp(1.0 - abs(dBack - pxH) / (pxH * 1.3), 0.0, 1.0);
	side += rimTone * backLine * (0.25 + carry) * 0.5 * u.highlight;
	let col = mix(back, side, wallCover);

	// The front face.
	let t = u.sdfTexel * 3.0;
	let grad = vec2f(field(uv + vec2f(t.x, 0.0)) - field(uv - vec2f(t.x, 0.0)), field(uv + vec2f(0.0, t.y)) - field(uv - vec2f(0.0, t.y)));
	let inward = grad / max(length(grad), 1e-5);
	// The bevel: steepest at the lip, a steady slope across, and flat past the crease.
	let s = clamp(d / max(u.bevel, 0.002), 0.0, 1.0);
	let crease = 1.0 - smoothstep(1.0 - (pxH * 2.0) / max(u.bevel, 0.002), 1.0, s);
	let slope = (0.9 + 1.6 * pow(1.0 - s, 4.0)) * crease;
	let n = normalize(vec3f(-inward * slope + u.tilt, 1.0));

	// Through the glass: the light at full strength, refracted by the surface,
	// magnified about the crossing, softened, and split into colour.
	let r = refract(vec3f(0.0, 0.0, -1.0), n, 0.67);
	let offset = r.xy / max(-r.z, 0.2) * 0.12 * u.refraction * toUv;
	let lens = u.cross + (uv - u.cross) / u.zoom + offset;
	let split = offset * u.aberration * 0.18;
	let thick = mix(soft, 1.0, (1.0 - s) * 0.2);
	let through = vec3f(lit(lens + split, thick).r, lit(lens, thick).g, lit(lens - split, thick).b) * 1.35;
	// Tinted, keeping its brightness.
	let tinted = mix(through, u.tintColor * dot(through, LUMA) / max(dot(u.tintColor, LUMA), 1e-3), u.tint);

	// The bevels catch the light: they mirror it from along the reflected ray,
	// and the light trapped in the slab glows out of them.
	let edge = 1.0 - s;
	let fres = pow(1.0 - n.z, 1.5) * u.fresnel * 2.2;
	let m = reflect(vec3f(0.0, 0.0, -1.0), n);
	let mirrored = lit(uv + m.xy * 0.45 * toUv, 0.4) * 1.3 + u.glass * carry * 0.3 + vec3f(0.02);
	var face = smoke + tinted * (1.0 - fres * 0.35) + mirrored * fres + u.glass * carry * edge * edge * 0.12;

	// The rim at the lip, the crease where the bevel meets the face, and the
	// glints on the slope; brightest where they face the light or the beams.
	let facing = clamp(dot(-inward, u.lightDir) * 0.5 + 0.5, 0.0, 1.0);
	let rim = clamp(1.0 - abs(d - pxH * 1.2) / (pxH * 1.4), 0.0, 1.0);
	let seam = clamp(1.0 - abs(d - u.bevel) / (pxH * 1.4), 0.0, 1.0);
	let h = normalize(L + vec3f(0.0, 0.0, 1.0));
	let glint = pow(max(dot(n, h), 0.0), 70.0) * (1.0 - s * 0.6);
	let catchLight = 0.5 + min(carry, 1.0) * 0.9;
	face += rimTone * u.highlight * catchLight * (rim * (0.7 + 0.9 * facing) + seam * (0.12 + 0.4 * facing) + glint * 1.4);

	let inside = clamp(d / (pxH * 1.5), 0.0, 1.0);
	return vec4f(mix(col, face, smoothstep(0.0, 1.0, inside)), 1.0);
}
`;

/**
 * Starts glass on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./glass-glyph.js').GlassGlyphConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassGlyph(el, config) {
	const c = withDefaults(GLYPH_DEFAULTS, config);
	let colors = startColors(config);
	const motion = glyphMotion(el, config);
	const start = frameNow();
	/** The shape drawn for the size there is now. */
	const shape = latest();
	/** Its field on the device there is now: empty, all of it outside, until it is drawn. */
	let sdf = /** @type {import('./gpu-texture.js').Bytes | null} */ (null);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { sdf: 'linear' },
		alpha: false,
		setup({ gpu, set, bind, keep }) {
			set({
				ground: parseColor(c.background),
				refraction: c.refraction,
				bevel: c.thickness,
				zoom: c.zoom,
				aberration: c.aberration,
				frost: c.frost,
				tint: c.tint,
				highlight: c.highlight,
				fresnel: c.fresnel,
				lightDir: lightVector(c.lightAngle),
				glow: c.glow,
				ambient: c.ambient,
				halftone: c.halftone ? 1 : 0,
			});
			sdf = keep(gpuBytes(gpu, { channels: 1 }));
			bind({ sdf: sdf.view });
			return shape.drop;
		},
		resize({ set, bind, canvas }) {
			const size = glyphFieldSize(canvas);
			const { width, height, reach } = size;
			set({ sdfTexel: [1 / width, 1 / height], spread: reach / height });
			shape.take(glyphField(config, size), (field) => {
				if (sdf?.write(field, width, height)) bind({ sdf: sdf.view });
				if (stage?.still) stage.redraw();
			});
		},
		frame({ set, still }, now) {
			set({ ...motion(still ? null : (now - start) / 1000), glowColor: colors.glow, glass: colors.glass, tintColor: colors.tint });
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
