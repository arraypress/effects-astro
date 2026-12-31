/**
 * @module @arraypress/effects-astro/points
 *
 * Particles drawn as soft round dots: a buffer of per-particle data, a
 * function the effect writes to place, size and colour each one, and dots
 * added together so where they crowd they glow.
 *
 * Every particle is a square of its size facing the viewer: an instance of
 * four corners, spread out in the vertex shader. Drawn once, or three times
 * with the red, green and blue a little apart (`aberration`), so every dot
 * fringes like light through a cheap lens.
 */

import { createPass } from './pass.js';
import { vertexBuffer } from './gpu.js';

/**
 * GLSL_PROJECT's rotations and perspective in JavaScript, for placing
 * things over a point (a tracker box) where the shader draws it.
 *
 * @param {[number, number, number]} v The point in the scene.
 * @param {number} turnY Rotation about the vertical axis, radians (applied first).
 * @param {number} turnX Rotation about the horizontal axis, radians.
 * @param {number} aspect The canvas's width over height.
 * @returns {{ x: number, y: number }} Where it lands, 0–1 from the top left.
 */
export function projectPoint([x, y, z], turnY, turnX, aspect) {
	const cy = Math.cos(turnY);
	const sy = Math.sin(turnY);
	const x1 = cy * x + sy * z;
	const z1 = -sy * x + cy * z;
	const cx = Math.cos(turnX);
	const sx = Math.sin(turnX);
	const y2 = cx * y - sx * z1;
	const z2 = sx * y + cx * z1;
	const w = 1 + z2 * 0.45;
	return { x: (x1 / aspect / w) * 0.5 + 0.5, y: 0.5 - (y2 / w) * 0.5 };
}

/**
 * @typedef {object} Points
 * @property {import('./gl.js').Program} program The points' program.
 * @property {(aberration: number, draw: () => void) => void} passes
 *   Draws the points: once, or with `aberration` > 0 three times, red,
 *   green and blue that many canvas pixels apart. `draw` sets the
 *   uniforms (the program is bound) before each pass.
 * @property {(data: Float32Array) => void} upload Replaces the particle data (four floats a particle);
 *   data the same size as before is written in place, so it can change every frame.
 * @property {() => number} count How many particles there are.
 * @property {() => void} bind Binds the buffer to attribute 0.
 */

/**
 * WGSL: `rotateX(v, a)`, `rotateY(v, a)` and `project(v, aspect)`, rotations and a gentle perspective for points in a
 * small 3D scene centred on the origin (`projectPoint`, ./points.js, is the same in JavaScript).
 */
export const WGSL_PROJECT = `
fn rotateX(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
fn rotateY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
// A point in the scene to clip space: x scaled to the canvas's aspect, nearer points larger.
fn project(v: vec3f, aspect: f32) -> vec4f {
	let w = 1.0 + v.z * 0.45;
	return vec4f(v.x / aspect, v.y, 0.0, w);
}
`;

/** What the effect's `particle` gives and its sprite is handed, and the square between them. */
const SQUARE = `
// Where a particle is (clip space), how wide it is (px), its colour and how strong it is.
struct Particle { pos: vec4f, size: f32, colour: vec3f, alpha: f32 }
// A place on a particle's square: 0 to 1 across and down it, and what the particle is.
struct Sprite {
	@builtin(position) pos: vec4f,
	@location(0) at: vec2f,
	@location(1) @interpolate(flat) colour: vec3f,
	@location(2) @interpolate(flat) alpha: f32,
	@location(3) @interpolate(flat) size: f32,
}
@vertex fn vs(@location(0) p: vec4f, @builtin(vertex_index) i: u32) -> Sprite {
	let q = particle(p);
	let corner = vec2f(f32(i & 1u), f32(i >> 1u));
	// at least a pixel wide, or it could fall between pixels and flicker
	let size = max(q.size, 1.0);
	let off = (corner - 0.5) * size + vec2f(u.shift, 0.0);
	return Sprite(q.pos + vec4f(off * 2.0 / u.res * q.pos.w, 0.0, 0.0), vec2f(corner.x, 1.0 - corner.y), q.colour * u.channel, q.alpha, q.size);
}
`;

/** The sprite the point effects share: a soft round dot, in its colour. */
const DOT = `
@fragment fn fs(dot: Sprite) -> @location(0) vec4f {
	let d = length(dot.at - 0.5);
	let a = (1.0 - smoothstep(0.15, 0.5, d)) * dot.alpha;
	return vec4f(dot.colour * a, a);
}
`;

/** One draw of everything, or a draw for each colour channel: what it keeps of the colour, and which way it is moved. */
/** @type {[number[], number][]} */
const WHOLE = [[[1, 1, 1], 0]];
/** @type {[number[], number][]} */
const APART = [[[1, 0, 0], -1], [[0, 1, 0], 0], [[0, 0, 1], 1]];

/** Numbers a particle: the effect's own four. */
const FLOATS = 4;

/**
 * @typedef {object} PointsOptions
 * @property {string} code WGSL with `fn particle(p: vec4f) -> Particle`: what each particle's four numbers mean. It gives
 *   `Particle(pos, size, colour, alpha)`: clip space, px across, 0–1 a channel, and a strength.
 * @property {Record<string, string>} [uniforms] What it reads as `u.name`, with their WGSL types. `u.res`, the target's size in pixels, is
 *   always there and has to be set; `shift` and `channel` are taken.
 * @property {string} [sprite] A fragment entry `fs(sprite: Sprite)` of its own in place of the soft round dot: it reads `sprite.at` (0–1 across
 *   and down the square), `sprite.colour`, `sprite.alpha` and `sprite.size`.
 * @property {'add' | 'max'} [blend='add'] Whether dots that overlap add up, or the brighter shows.
 * @property {GPUTextureFormat} [format] The target's format; default the canvas's.
 *
 * @typedef {object} Points
 * @property {(values: Record<string, import('./uniforms.js').UniformValue>) => void} set Sets some of the uniforms; they keep until changed.
 * @property {(data: Float32Array) => void} upload Replaces the particles, four numbers each. It may be called every frame, before `draw`.
 * @property {() => number} count How many particles there are.
 * @property {(render: GPURenderPassEncoder, aberration?: number) => void} draw Draws them into an open render pass: once, or with
 *   `aberration` over 0 three times, red, green and blue that many pixels apart.
 * @property {() => void} destroy Frees its buffers.
 */

/**
 * Makes a point renderer.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {PointsOptions} options What a particle is, and what it is drawn into.
 * @returns {Promise<Points>} The renderer, with no particles yet.
 * @throws {Error} When the shader does not compile.
 */
export async function createPoints(gpu, { code, uniforms, sprite = DOT, blend = 'add', format }) {
	const pass = await createPass(gpu, {
		code: `${SQUARE}${code}${sprite}`,
		uniforms: { res: 'vec2f', shift: 'f32', channel: 'vec3f', ...uniforms },
		buffers: [{ arrayStride: FLOATS * 4, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }],
		topology: 'triangle-strip',
		blend,
		format,
	});
	const particles = vertexBuffer(gpu);
	let count = 0;
	return {
		set: pass.set,
		upload(data) {
			particles.write(data);
			count = data.length / FLOATS;
		},
		count: () => count,
		draw(render, aberration = 0) {
			if (!count) return;
			for (const [channel, way] of aberration > 0 ? APART : WHOLE) {
				pass.set({ channel, shift: way * aberration });
				pass.draw(render, { vertices: 4, instances: count, buffers: [particles.buffer()] });
			}
		},
		destroy() {
			pass.destroy();
			particles.destroy();
		},
	};
}
