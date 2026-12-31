/**
 * @module @arraypress/effects-astro/halo-ring.gpu
 *
 * A ring of light on a dark ground, drawn with WebGPU: the shader and what
 * feeds it. The settings, the outline and the ring's motion are in
 * ./halo-ring.js.
 */

import { createGpuStage } from './gpu-stage.js';
import { BACKGROUND, COLORS, CORNERS, ringMotion, ringSize } from './halo-ring.js';
import { WGSL_NOISE, WGSL_PALETTE, WGSL_QUIET, paletteList } from './wgsl.js';
import { parseColor } from './color.js';
import { paletteUniform, quietUniform } from './glsl.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';

/** What the shader reads, as `u.name`. Places are canvas px from the bottom left. */
const UNIFORMS = {
	/** The ring's clock, seconds. */
	time: 'f32',
	/** The ground, sRGB. */
	ground: 'vec3f',
	/** The outline's corners from its centre, two to a vector. */
	corners: `array<vec4f, ${CORNERS / 2}>`,
	/** A circle's radius, or 0 for the outline through the corners. */
	circle: 'f32',
	/** How far the outline is rounded, px. */
	corner: 'f32',
	/** The ring's centre, from the canvas's. */
	centre: 'vec2f',
	/** How far it is turned, radians. */
	turn: 'f32',
	/** The core line's width, px. */
	width: 'f32',
	/** How far and how strongly the light spreads. */
	glow: 'f32',
	/** The pointer as the ring follows it, and how strongly (0–1). */
	ptr: 'vec3f',
	/** The colours looped around it, Oklab. */
	pal: 'array<vec3f, 3>',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: the distance to the outline, and the light a pixel gets at that distance and place around it. */
const SHADER = `
${WGSL_PALETTE}
${WGSL_NOISE}
${WGSL_QUIET}

// A corner of the outline: two are packed in each vector.
fn cornerAt(i: i32) -> vec2f {
	let pair = u.corners[i / 2];
	return select(pair.xy, pair.zw, i % 2 == 1);
}

// Signed distance to the polygon through the corners (negative inside), px.
fn polygon(p: vec2f) -> f32 {
	var last = cornerAt(${CORNERS - 1});
	var d = dot(p - cornerAt(0), p - cornerAt(0));
	var side = 1.0;
	for (var i = 0; i < ${CORNERS}; i++) {
		let v = cornerAt(i);
		let e = last - v;
		let w = p - v;
		let off = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
		d = min(d, dot(off, off));
		// Crossings of a ray to the right: odd is inside.
		let up = p.y >= v.y;
		let down = p.y < last.y;
		let left = e.x * w.y > e.y * w.x;
		if ((up && down && left) || (!up && !down && !left)) { side = -side; }
		last = v;
	}
	return side * sqrt(d);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// The ring's sums run counter-clockwise, so y counts up from the bottom.
	let at = vec2f(pos.x, u.res.y - pos.y);
	let p = at - 0.5 * u.res - u.centre;
	let s = sin(u.turn);
	let co = cos(u.turn);
	let q = mat2x2f(co, s, -s, co) * p;

	// Signed distance to the outline, px: negative inside.
	var d = 0.0;
	if (u.circle > 0.0) { d = length(q) - u.circle; } else { d = polygon(q) - u.corner; }

	// Around the ring, 0–1: colour travels one way, brightness drifts the other.
	let around = atan2(p.y, p.x) / 6.2831853;
	let a = around * 6.2831853;
	let t = u.time;
	let shorter = min(u.res.x, u.res.y);
	let tint = oklabToLinear(pal(around - t * 0.07 + d / shorter * 0.4, u.pal));
	let swell = 0.5 + 0.5 * sin(2.0 * a + t * 0.45 + 0.9 * sin(a - t * 0.27));
	var bright = 0.05 + 1.2 * swell * swell * swell + 0.35 * pow(0.5 + 0.5 * sin(3.0 * a - t * 0.6), 3.0);

	// Near the pointer, the ring burns hotter.
	let toPtr = at - u.ptr.xy;
	bright *= 1.0 + u.ptr.z * 1.4 * exp(-dot(toPtr, toPtr) / (shorter * shorter * 0.1));

	// The light: a crisp core line with a short bleed inward, then a glow
	// outward that hands over to a long, soft bloom.
	let w = u.width;
	let g = u.glow * shorter;
	let core = exp(-(d * d) / (w * w));
	let inner = exp(min(d, 0.0) / (w * 1.6));
	let outer = select(inner, exp(-d / max(g * 0.07, w)), d > 0.0);
	let bloom = select(exp(d / max(g * 0.045, w)), exp(-d / max(g * 0.1, w)), d > 0.0);
	var light = bright * (core * 0.7 + outer * 1.2 + bloom * 0.38 * min(u.glow, 1.0)) * 3.0;

	// Kept dim behind copy.
	let uv = (at - 0.5 * u.res) / u.res.y;
	light *= mix(1.0 - u.quiet.w, 1.0, quietOpen(uv, u.quiet));

	let lin = oklabToLinear(u.ground) + (1.0 - exp(-tint * light));
	var col = oklabToSrgb(lin);
	// A breath of dither, so the long glows do not band.
	col += (hash(at + fract(t)) - 0.5) / 255.0;
	return vec4f(col, 1.0);
}
`;

/**
 * Starts a halo ring on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./halo-ring.js').HaloRingConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function haloRing(el, config) {
	const shape = config.shape ?? 'morph';
	let pal = paletteList(paletteUniform(pickColors(config, COLORS)));
	const motion = ringMotion(el, config);
	/** The ring's sizes, from the last resize. */
	let size = ringSize(1, 1, shape, 0, 0);

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		setup({ set }) {
			set({ ground: parseColor(config.background ?? BACKGROUND), glow: Math.max(0, config.glow ?? 1) });
		},
		resize({ set, canvas, ratio }) {
			size = ringSize(canvas.width, canvas.height, shape, config.margin ?? 0.05, config.corner ?? 0.3);
			set({
				circle: shape === 'circle' ? size.circle : 0,
				corner: size.corner,
				width: Math.max(0.5, config.thickness ?? 10) * ratio,
				quiet: quietUniform(config.quiet, canvas.width / canvas.height),
			});
		},
		frame({ set, canvas }, _now, dt) {
			if (dt > 0) motion.step(dt);
			set({ ...motion.pose(size, canvas.width, canvas.height), pal });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		pal = paletteList(paletteUniform(next.colors));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
