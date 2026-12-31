/**
 * @module @arraypress/effects-astro/radiant-glass.gpu
 *
 * A cluster of frosted glass tiles, lit from behind (./radiant-glass.js),
 * drawn with WebGPU: the same settings, the same picture. The settings, the
 * lights' colours, the cluster's place and the shift with the pointer are
 * that file's; here are the shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { radiantSettings, radiantColors, radiantLights, radiantPlace, radiantPointer, RADIANT_START } from './radiant-glass.js';
import { WGSL_NOISE, WGSL_OKLAB } from './wgsl.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	time: 'f32',
	ptr: 'vec2f',
	ground: 'vec3f',
	lights: 'array<vec3f, 4>',
	hot: 'vec3f',
	center: 'vec2f',
	flip: 'f32',
	unit: 'f32',
	tiles: 'array<vec3f, 4>',
	count: 'f32',
	angle: 'f32',
	round: 'f32',
	frost: 'f32',
	glow: 'f32',
	rim: 'f32',
};

/** The fragment shader, in WGSL. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_NOISE}

// A rounded box's signed distance and its outward direction, in the box's frame.
fn roundBox(q: vec2f, b: f32, r: f32) -> vec3f {
	let s = sign(q);
	let e = abs(q) - b + r;
	let beyond = max(e, vec2f(0.0));
	let lo = length(beyond);
	var n = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), e.x > e.y);
	if (lo > 0.0) { n = beyond / lo; }
	return vec3f(lo + min(max(e.x, e.y), 0.0) - r, n * s);
}

// The lights at a point, widened by a blur: their weighted colour (Oklab) and their sum.
// Each is a long soft streak turning slowly; blurring one only widens it.
fn lights(x: vec2f, blur: f32) -> vec4f {
	var lab = vec3f(0.0);
	var total = 0.0;
	var sharp = 0.0;
	let bb = blur * blur;
	for (var i = 0; i < 5; i++) {
		let k = f32(i);
		let first = i == 0;
		// The first, the broadest and strongest, keeps to the tile nearest the copy.
		let home = vec2f(cos(k * 2.4) * u.flip, sin(k * 2.4)) * (0.2 + 0.1 * (k % 2.0));
		let drift = vec2f(sin(u.time * (0.21 + k * 0.037) + k * 1.7), cos(u.time * (0.17 + k * 0.029) + k * 2.3)) * select(0.2, 0.1, first);
		// Each leans its own way with the pointer, so the light shifts within the tiles rather than leaving them.
		let at = u.center + (home + drift + u.ptr * ((k % 2.0) - 0.5) * (0.8 + k * 0.2)) * u.unit;
		let turn = k * 1.1 + u.time * (0.05 + k * 0.013);
		let d = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn)) * (x - at);
		var v = select(vec2f(0.17 + 0.04 * (k % 3.0), 0.07 + 0.02 * (k % 2.0)), vec2f(0.2, 0.12), first) * u.unit;
		v *= v;
		let w = v + bb;
		let weight = exp(-0.5 * dot(d * d, 1.0 / w)) * sqrt(v.x * v.y / (w.x * w.y)) * select(1.0, 1.4, first);
		// Two colours, one along each long side, as a lens splits white light;
		// weighted to the strongest light more than its share, so two meet without going grey.
		let tint = mix(u.lights[i % 4], u.lights[(i + 1) % 4], smoothstep(-1.2, 1.2, d.y / sqrt(w.y)));
		lab += tint * weight * weight;
		sharp += weight * weight;
		total += weight;
	}
	return vec4f(lab / max(sharp, 1e-6), total);
}

// The lights as colour: their mix, running to the hot colour as they strengthen, at their strength.
fn shade(l: vec4f, gain: f32) -> vec3f {
	let s = l.a * gain;
	// Richer where it is dim, so a fading light glows rather than greys or browns.
	let rich = 1.0 + 0.45 * (1.0 - smoothstep(0.1, 0.9, s));
	var lab = l.rgb * vec3f(1.0, rich, rich);
	lab = mix(lab, u.hot, smoothstep(0.55, 1.5, s) * 0.9);
	// A steep curve: a light holds its colour, then falls away to dark.
	return fromOklab(lab) * (1.0 - exp(-pow(s, 1.6) * 2.6));
}

// Where the glass at a point of a tile looks: a touch magnified, and drawn
// in toward the cluster's middle, so every tile sees the lights.
fn view(x: vec2f, c: vec2f) -> vec2f { return u.center + (c - u.center) * 0.7 + (x - c) * 0.82; }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// Heights from the bottom, as the tiles, the lights and the pointer are measured.
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let p = (frag - 0.5 * u.res) / u.res.y;
	let px = 1.0 / u.res.y;
	let cs = cos(u.angle);
	let sn = sin(u.angle);
	let toTile = mat2x2f(cs, -sn, sn, cs);

	// The nearest tile: its distance, outward direction and centre; and how far the next one is.
	var d = 1e3;
	var next = 1e3;
	var n = vec2f(0.0);
	var c = u.center;
	for (var i = 0; i < 4; i++) {
		if (f32(i) >= u.count) { break; }
		let at = u.center + u.tiles[i].xy * u.unit;
		let b = 0.194 * u.unit * u.tiles[i].z;
		let t = roundBox(toTile * (p - at), b, b * u.round);
		if (t.x < d) {
			next = d;
			d = t.x;
			n = t.yz;
			c = at;
		} else {
			next = min(next, t.x);
		}
	}
	n = n * toTile;

	var col = u.ground;
	// The halo: the light just inside the nearest edge, spread and fading away
	// from it; none in the gaps, where another tile is about as near.
	if (d > 0.0) {
		let edge = p - n * d;
		let halo = shade(lights(view(edge, c), 0.16 * u.unit), 1.0);
		let open = smoothstep(0.0, 0.16 * u.unit, next - d);
		col += halo * exp(-d / (0.055 * u.unit)) * 0.38 * open * u.glow;
	}
	// Through the glass: the lights behind, frosted, and bent outward near the
	// edge, so the rim gathers light from beyond it. Only where there is glass.
	if (d < px) {
		let inner = max(-d, 0.0);
		var bend = 1.0 - clamp(inner / (0.07 * u.unit), 0.0, 1.0);
		bend *= bend;
		let look = view(p, c) + n * bend * 0.09 * u.unit;
		var glass = shade(lights(look, 0.04 * u.frost * u.unit), 1.0);
		// A dark seam just inside the rim, where the glass turns away.
		glass *= mix(0.4, 1.0, smoothstep(0.0, 0.009 * u.unit, inner));
		glass += u.ground;
		// The rim: a hairline, cool on the edges facing away from the copy, warm on
		// those facing it, and brighter where the light behind is.
		let line = 1.0 - smoothstep(0.0, 1.4 * px, abs(d + 0.8 * px));
		if (line > 0.0) {
			let face = dot(n, normalize(vec2f(u.flip, 0.45))) * 0.5 + 0.5;
			let rimCol = fromOklab(mix(u.lights[1], u.lights[0], smoothstep(0.2, 0.8, face)));
			glass += (rimCol + shade(lights(p, 0.12 * u.unit), 1.0)) * 0.7 * line * u.rim;
		}
		col = mix(col, glass, 1.0 - smoothstep(-px, px, d));
	}

	col += (hash(frag + fract(u.time * 7.0)) - 0.5) * (1.5 / 255.0);
	return vec4f(col, 1.0);
}
`;

/**
 * Starts radiant glass on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./radiant-glass.js').RadiantGlassConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function radiantGlass(el, config) {
	const o = radiantSettings(config);
	const start = frameNow();
	const shifting = radiantPointer(el);
	/**
	 * How far the lights have shifted with the pointer: worked out on the first frame, then as time passes.
	 *
	 * @type {[number, number] | null}
	 */
	let ptr = null;
	let lab = radiantLights(radiantColors(config));

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		alpha: false,
		setup({ set }) {
			set({
				ground: parseColor(o.ground),
				tiles: o.tiles,
				count: o.count,
				flip: o.flip,
				angle: o.angle,
				round: o.round,
				frost: o.frost,
				glow: o.glow,
				rim: o.rim,
			});
		},
		resize({ set, canvas }) {
			set(radiantPlace(o, canvas.width / canvas.height));
		},
		frame({ set, still }, now, dt) {
			if (!ptr || dt > 0) ptr = shifting(still);
			set({ time: RADIANT_START + (still ? 0 : ((now - start) / 1000) * o.speed), ptr, ...lab });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		lab = radiantLights(next.glint ? [...next.colors, next.glint] : next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
