/**
 * @module @arraypress/effects-astro/iso-city/shaders.gpu
 *
 * The city's shaders in WGSL. One draws everything: the static city (as one
 * instance at rest), the cars and people instanced, and the pin, ring and
 * route. Light is flat: an ambient, a sky term that favours faces turned
 * up, and one sun, so every material shows three tones (roof, lit wall,
 * shaded wall). The ground takes soft shadows from a baked map, walls
 * darken towards their feet, windows are drawn from each wall's window-cell
 * uv, and everything fades into the background towards the edges of the
 * city, and behind copy (`quiet`).
 */

import { WGSL_OKLAB, WGSL_QUIET } from '../wgsl.js';
import { STRIDE } from '../mesh.js';
import { INSTANCE } from './figures.js';
import { MAT } from './scene.js';
import { SLAB, STOREY } from './plan.js';

/** WGSL: `backdrop(pos)`, the ground behind the city at a pixel (from the top), shared so the fog meets it exactly. */
const BACKDROP = `
fn backdrop(pos: vec2f) -> vec3f {
	let q = vec2f(pos.x, u.res.y - pos.y) / u.res - vec2f(0.5, 0.62);
	return u.background * (1.0 + 0.035 * (1.0 - smoothstep(0.0, 0.7, length(q * vec2f(u.res.x / u.res.y, 1.0)))));
}
`;

/** The full-screen pass under the city: the backdrop. It reads `background`. */
export const BACKGROUND = `
${BACKDROP}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f { return vec4f(backdrop(pos.xy), 1.0); }
`;

/** What `CITY` reads, as `u.name`. */
export const UNIFORMS = {
	res: 'vec2f',
	view: 'mat4x4f',
	background: 'vec3f',
	accent: 'vec3f',
	sun: 'vec3f',
	sunColor: 'vec3f',
	ambient: 'vec3f',
	sky: 'vec3f',
	eye: 'vec3f',
	window: 'vec3f',
	night: 'f32',
	time: 'f32',
	pixel: 'f32',
	shadowShift: 'vec2f',
	shadowRect: 'vec3f',
	fog: 'vec4f',
	quiet: 'vec4f',
	route: 'vec3f',
	pulse: 'f32',
};

/** What `CITY` is drawn from: a mesh's vertices (../mesh.js), and an instance for each place it is drawn (./figures.js). */
/** @type {GPUVertexBufferLayout[]} */
export const BUFFERS = [
	{
		arrayStride: STRIDE * 4,
		attributes: [
			{ shaderLocation: 0, offset: 0, format: 'float32x3' },
			{ shaderLocation: 1, offset: 12, format: 'float32x3' },
			{ shaderLocation: 2, offset: 24, format: 'float32x3' },
			{ shaderLocation: 3, offset: 36, format: 'float32x2' },
			{ shaderLocation: 4, offset: 44, format: 'float32x2' },
		],
	},
	{
		arrayStride: INSTANCE * 4,
		stepMode: 'instance',
		attributes: [
			{ shaderLocation: 5, offset: 0, format: 'float32x4' },
			{ shaderLocation: 6, offset: 16, format: 'float32x4' },
			{ shaderLocation: 7, offset: 32, format: 'float32x4' },
		],
	},
];

/** Every mesh: a vertex of its own frame, turned and placed by its instance and seen by the camera; then its material, lit, fogged, premultiplied. */
export const CITY = `
${BACKDROP}
${WGSL_OKLAB}
${WGSL_QUIET}

struct Vertex {
	@location(0) p: vec3f,
	@location(1) normal: vec3f,
	@location(2) color: vec3f,
	@location(3) uv: vec2f,
	@location(4) tag: vec2f,
	// The instance's place (x, z, heading, lift), paint (r, g, b, taxi) and state (brake, squash, scale, fade).
	@location(5) place: vec4f,
	@location(6) paint: vec4f,
	@location(7) state: vec4f,
}
// A face is flat: its light and paint are taken whole from one corner. Its tag is run across it like its uv, though every corner has
// the same: which windows are lit hangs on the last bits of the seed in it.
struct Face {
	@builtin(position) pos: vec4f,
	@location(0) world: vec3f,
	@location(1) uv: vec2f,
	@location(2) @interpolate(flat) normal: vec3f,
	@location(3) @interpolate(flat) color: vec3f,
	@location(4) tag: vec2f,
	@location(5) @interpolate(flat) paint: vec3f,
	@location(6) @interpolate(flat) brake: f32,
	@location(7) @interpolate(flat) fade: f32,
}

@vertex fn vs(v: Vertex) -> Face {
	var l = v.p * v.state.z;
	// A squash for the pickup bounce: shorter and a little wider, or taller and slimmer.
	let wide = 1.0 + (1.0 - v.state.y) * 0.6;
	l *= vec3f(wide, v.state.y, wide);
	// Only taxis wear the roof sign.
	if (abs(v.tag.x - ${MAT.sign}.0) < 0.5 && v.paint.w < 0.5) { l = vec3f(0.0); }
	let c = cos(v.place.z);
	let s = sin(v.place.z);
	var w = vec3f(c * l.x - s * l.z, l.y + v.place.w, s * l.x + c * l.z) + vec3f(v.place.x, 0.0, v.place.y);
	if (abs(v.tag.x - ${MAT.blob}.0) < 0.5) {
		// Shadows stay on the ground, fall away from the sun, and shrink as their caster rises.
		let away = u.shadowShift * (0.08 + v.place.w);
		w = vec3f(w.x + away.x, l.y, w.z + away.y);
	}
	let normal = vec3f(c * v.normal.x - s * v.normal.z, v.normal.y, s * v.normal.x + c * v.normal.z);
	var pos = u.view * vec4f(w, 1.0);
	// The camera's depth runs from -1 to 1, a depth buffer's from 0.
	pos.z = (pos.z + pos.w) * 0.5;
	return Face(pos, w, v.uv, normal, v.color, v.tag, v.paint.rgb, v.state.x, v.state.w);
}

fn hash(q: vec2f) -> f32 { return fract(sin(dot(q, vec2f(127.1, 311.7))) * 43758.5453); }

// Flat light: ambient, sky (more for faces turned up), and the sun unless shadowed.
fn lit(base: vec3f, n: vec3f, shade: f32) -> vec3f {
	let sun = max(dot(n, u.sun), 0.0) * (1.0 - shade);
	return base * (u.ambient * (1.0 - 0.22 * shade) + u.sky * (0.55 + 0.45 * n.y) + u.sunColor * sun);
}

// 1 inside a box of a cell (lo to hi), softened by about a pixel.
fn pane(f: vec2f, lo: vec2f, hi: vec2f, soft: vec2f) -> f32 {
	let a = smoothstep(lo - soft, lo + soft, f) * (1.0 - smoothstep(hi - soft, hi + soft, f));
	return a.x * a.y;
}

@fragment fn fs(v: Face) -> @location(0) vec4f {
	let mat = floor(v.tag.x + 0.5);
	let n = normalize(v.normal);
	var shade = 0.0;
	if (v.world.y < 0.1 && mat < 1.5) {
		shade = textureSampleLevel(shadow, shadowSampler, (v.world.xz - u.shadowRect.xy) * u.shadowRect.z, 0.0).r * (1.0 - smoothstep(0.06, 0.1, v.world.y));
	}
	var col: vec3f;
	var alpha = 1.0;
	if (mat == ${MAT.plain}.0) {
		col = lit(v.color, n, shade);
	} else if (mat == ${MAT.wall}.0) {
		// Walls darken a little towards the pavement.
		let ao = mix(0.8, 1.0, smoothstep(${SLAB}, ${SLAB + 0.32}, v.world.y));
		let wall = lit(v.color, n, shade) * ao;
		let style = floor(v.tag.y);
		let seed = fract(v.tag.y);
		let f = fract(v.uv);
		let cell = floor(v.uv);
		let soft = vec2f(u.pixel / 0.19, u.pixel / ${STOREY}) * 0.9;
		let shop = v.world.y < ${SLAB + STOREY};
		var w: f32;
		if (shop) { w = pane(f, vec2f(0.07, 0.12), vec2f(0.93, 0.8), soft); }
		else if (style < 0.5) { w = pane(f, vec2f(0.24, 0.3), vec2f(0.76, 0.8), soft); }
		else if (style < 1.5) { w = pane(vec2f(0.5, f.y), vec2f(0.0, 0.32), vec2f(1.0, 0.78), soft); }
		else { w = pane(f, vec2f(0.05, 0.08), vec2f(0.95, 0.94), soft); }
		w *= step(0.0, v.uv.y);
		// Too small to draw sharply: an even tone instead of shimmering panes.
		let size = min(0.19, ${STOREY}) / u.pixel;
		let sharp = smoothstep(2.5, 4.5, size);
		w = mix(0.3, w, sharp);
		var glass = lit(mix(v.color, vec3f(0.5, 0.6, 0.68), 0.45), n, shade) * (0.84 + 0.1 * f.y);
		if (u.night > 0.5) {
			let on = step(hash(cell + seed * 61.0 + n.xz * 7.0), select(0.2 + seed * 0.45, 0.55, shop));
			let warm = u.window * (0.75 + 0.35 * hash(cell * 1.7 + seed));
			glass = mix(glass * 0.6, warm, on * mix(0.5, 1.0, sharp));
		}
		col = mix(wall, glass, w);
	} else if (mat == ${MAT.glass}.0) {
		let r = reflect(-u.sun, n);
		let spec = pow(max(dot(r, u.eye), 0.0), 14.0);
		let rim = pow(1.0 - max(dot(n, u.eye), 0.0), 2.0);
		col = lit(v.color, n, 0.0) + spec * 0.5 * (1.0 - u.night * 0.7) + rim * u.sky * 0.6;
	} else if (mat == ${MAT.body}.0) {
		let r = reflect(-u.sun, n);
		col = lit(v.paint, n, 0.0) + pow(max(dot(r, u.eye), 0.0), 10.0) * 0.12;
	} else if (mat == ${MAT.head}.0) {
		col = mix(lit(vec3f(0.96), n, 0.0), vec3f(1.4, 1.35, 1.25), u.night);
	} else if (mat == ${MAT.tail}.0) {
		col = mix(lit(v.color, n, 0.0), v.color * 1.4, max(u.night * 0.8, v.brake));
	} else if (mat == ${MAT.sign}.0) {
		col = mix(lit(v.color, n, 0.0), vec3f(1.25, 1.2, 1.05), u.night);
	} else if (mat == ${MAT.accent}.0) {
		col = lit(u.accent, n, 0.0) + u.accent * 0.15 * u.night;
	} else if (mat == ${MAT.lamp}.0) {
		col = mix(lit(v.color, n, 0.0), vec3f(1.3, 1.1, 0.8), u.night);
	} else if (mat == ${MAT.water}.0) {
		let ripple = sin(v.world.x * 9.0 + u.time * 0.9) * sin(v.world.z * 7.0 - u.time * 0.7);
		col = lit(v.color, n, shade) * (1.0 + 0.04 * ripple) + smoothstep(0.75, 1.0, ripple) * 0.08;
	} else if (mat == ${MAT.route}.0) {
		// A dashed line flowing towards the pin, shown from the taxi (route.x) to as far as it has been drawn (route.y).
		let d = v.uv.x;
		let edge = 1.0 - smoothstep(0.55, 1.0, abs(v.uv.y));
		let along = fract((d - u.time * 0.55) / 0.26);
		let dash = smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.55, 0.63, along));
		let shown = smoothstep(u.route.x, u.route.x + 0.25, d) * (1.0 - smoothstep(u.route.y - 0.15, u.route.y, d));
		alpha = edge * shown * mix(0.35, 1.0, dash) * u.route.z;
		col = u.accent * alpha;
	} else if (mat == ${MAT.blob}.0) {
		alpha = (1.0 - smoothstep(0.25, 1.0, length(v.uv))) * mix(0.32, 0.55, u.night) * (1.0 - v.fade);
		col = vec3f(0.0);
	} else if (mat == ${MAT.glow}.0) {
		// Light is added to what is there: it covers nothing.
		let g = pow(max(0.0, 1.0 - length(v.uv)), 2.2) * u.night;
		col = v.color * g * 0.55;
		alpha = 0.0;
	} else if (mat == ${MAT.beam}.0) {
		let g = pow(max(0.0, 1.0 - v.uv.x), 1.6) * (1.0 - smoothstep(0.35, 1.0, abs(v.uv.y))) * u.night;
		col = v.color * g * 0.7;
		alpha = 0.0;
	} else {
		// The pin's ring: one pulse spreading out, and a faint resting circle.
		let r = length(v.uv);
		let wave = 1.0 - smoothstep(0.0, 0.06, abs(r - u.pulse * 0.95));
		let rest = 1.0 - smoothstep(0.0, 0.035, abs(r - 0.42));
		alpha = (wave * (1.0 - u.pulse) * 0.8 + rest * 0.5) * u.route.z;
		col = u.accent * alpha;
	}

	// Fog towards the city's edges, and behind copy.
	let e = abs(v.world.xz - u.fog.xy);
	let far = pow(pow(e.x, 4.0) + pow(e.y, 4.0), 0.25);
	var fog = smoothstep(u.fog.z, u.fog.w, far);
	let up = 1.0 - v.pos.y / u.res.y;
	let q = (vec2f(v.pos.x / u.res.x, up) - 0.5) * vec2f(u.res.x / u.res.y, 1.0);
	fog = max(fog, (1.0 - quietOpen(q, u.quiet)) * u.quiet.w);
	// Haze towards the top of the screen, which is further away.
	fog = max(fog, smoothstep(0.6, 1.08, up) * 0.4);
	if (mat >= ${MAT.route}.0) { return vec4f(col, alpha) * (1.0 - fog); }
	return vec4f(oklabMix(clamp(col, vec3f(0.0), vec3f(1.0)), backdrop(v.pos.xy), fog), 1.0);
}
`;
