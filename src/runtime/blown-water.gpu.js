/**
 * @module @arraypress/effects-astro/blown-water.gpu
 *
 * Flat water blown along the edges (./blown-water.js), drawn with WebGPU:
 * the same settings, the same picture. The water itself (the simulation, its
 * geometry, its still) is that file's; here are the shaders and what feeds
 * them.
 *
 * Every body is a soft sprite added into a field at half size, the field is
 * blurred a little (so shapes meet in fillets), and where it passes a
 * threshold there is water; the shape that makes is blurred again for the
 * glint, which runs just inside an edge that faces the light. The field holds
 * two numbers, the field itself (x) and the finished shape (y).
 */

import { createGpuStage } from './gpu-stage.js';
import { createPass } from './gpu-pass.js';
import { createGpuFeedback } from './gpu-feedback.js';
import { vertexBuffer } from './gpu.js';
import { createWater, waterMesh, waterSettings, WATER_DRAWING } from './blown-water.js';
import { parseColor } from './color.js';
import { watchColors } from './mount.js';

export { blownStill, blownStillSvg } from './blown-water.js';

/** What the field is kept in: two half floats. */
const FIELD = 'rg16float';

/** The bodies, added into the field: a corner's place on the sprite, and the sprite, (1 − s²)². */
const SPRITES = `
struct Corner { @builtin(position) pos: vec4f, @location(0) k: vec3f }
@vertex fn vs(@location(0) p: vec2f, @location(1) k: vec3f) -> Corner {
	let q = p / u.frame * 2.0 - 1.0;
	return Corner(vec4f(q.x * u.flip, -q.y, 0.0, 1.0), k);
}
@fragment fn fs(corner: Corner) -> @location(0) vec4f {
	let k = corner.k;
	let v = k.y / max(k.z, 0.0001);
	let s = max(0.0, 1.0 - k.x * k.x - v * v);
	return vec4f(s * s);
}
`;

/** One direction of a small Gaussian blur, its sigma two taps: of the field, or (soft 1) of the shape, the field kept. */
const BLUR = `
// the field at a place, no more than full
fn at(uv: vec2f) -> f32 {
	let c = textureSampleLevel(field, fieldSampler, uv, 0.0);
	return min(1.0, mix(c.r, c.g, u.soft));
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / vec2f(textureDimensions(field));
	var c = at(uv) * 0.2042;
	c += (at(uv + u.tap) + at(uv - u.tap)) * 0.1802;
	c += (at(uv + u.tap * 2.0) + at(uv - u.tap * 2.0)) * 0.1238;
	c += (at(uv + u.tap * 3.0) + at(uv - u.tap * 3.0)) * 0.0663;
	c += (at(uv + u.tap * 4.0) + at(uv - u.tap * 4.0)) * 0.0276;
	return vec4f(mix(c, textureLoad(field, vec2i(pos.xy), 0).r, u.soft), c, 0.0, 1.0);
}
`;

/** How far a place is inside the water, px: the field over the threshold by its slope. `size` is what a px is measured in. */
const WGSL_DEPTH = `
fn both(uv: vec2f) -> vec2f { return textureSampleLevel(field, fieldSampler, uv, 0.0).rg; }
fn depthAt(uv: vec2f, size: vec2f) -> f32 {
	let texel = 1.0 / vec2f(textureDimensions(field));
	let x = vec2f(texel.x, 0.0);
	let y = vec2f(0.0, texel.y);
	let g = vec2f(both(uv + x).x - both(uv - x).x, both(uv + y).x - both(uv - y).x);
	return (both(uv).x - u.threshold) / max(length(g * 0.5 / (texel * size)), 0.0006);
}
`;

/** The finished shape, beside its field, for the glint's own blur. */
const SHAPE = `
${WGSL_DEPTH}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let size = vec2f(textureDimensions(field));
	let uv = pos.xy / size;
	return vec4f(both(uv).x, clamp(depthAt(uv, size) + 0.5, 0.0, 1.0), 0.0, 1.0);
}
`;

/** The water, and the glint a set depth inside an edge that faces the light: the blurred shape says how deep, and which way the edge faces. */
const WATER = `
${WGSL_DEPTH}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / u.res;
	let cover = clamp(depthAt(uv, u.res) + 0.5, 0.0, 1.0);
	var water = u.color;
	if (u.spec.z > 0.0 && cover > 0.0) {
		let texel = 1.0 / vec2f(textureDimensions(field));
		let x = vec2f(texel.x, 0.0);
		let y = vec2f(0.0, texel.y);
		let g = vec2f(both(uv + x).y - both(uv - x).y, both(uv + y).y - both(uv - y).y) / (texel * u.res);
		let facing = dot(-g / max(length(g), 0.0001), u.spec.xy);
		// thickest facing the light, running out to points
		let w = u.spec.z * smoothstep(u.spread, 1.0, facing);
		// the depth inside a straight edge that this much blur gives
		let m = clamp(both(uv).y, 0.01, 0.995);
		let depth = u.sigma * log(m / (1.0 - m)) / 1.7;
		water = mix(u.color, u.glint, clamp(w * 0.5 - abs(depth - u.spec.w) + 0.5, 0.0, 1.0) * min(1.0, w));
	}
	return vec4f(mix(u.bg, water, cover), 1.0);
}
`;

/**
 * Starts the water on an element: a canvas inside it (its first), at the
 * stage's capped pixel ratio.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./blown-water.js').BlownWaterConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function blownWater(el, config) {
	const o = waterSettings(config);
	const { floats, fieldScale, threshold, fillet, glintWidth, glintInset, glintSoft, glintSpread } = WATER_DRAWING;
	const rgb = (/** @type {string} */ c) => parseColor(c).slice(0, 3);
	let color = rgb(o.color);
	const turn = (o.light * Math.PI) / 180;
	/** @type {import('./blown-water.js').Water | null} */
	let water = null;
	let corners = new Float32Array(16384);
	/** Room for the geometry: a bigger array when it has outgrown this one. */
	const room = (/** @type {number} */ size) => {
		if (size <= corners.length) return corners;
		const more = new Float32Array(size);
		more.set(corners);
		return (corners = more);
	};
	/** What draws the field, made for each device. */
	/** @type {{ field: import('./gpu-feedback.js').GpuFeedback, mesh: import('./gpu.js').RoomyBuffer, sprites: import('./gpu-pass.js').Pass, blur: import('./gpu-pass.js').Pass, shape: import('./gpu-pass.js').Pass }} */
	let tools;

	const { stage, stop } = createGpuStage(el, {
		shader: WATER,
		uniforms: { color: 'vec3f', threshold: 'f32', bg: 'vec3f', spread: 'f32', glint: 'vec3f', sigma: 'f32', spec: 'vec4f' /* toward the light (x, y down), the glint's width and its depth, px */ },
		textures: { field: 'linear' },
		alpha: false,
		still: o.speed <= 0,
		async setup({ gpu, set, keep }) {
			set({ bg: rgb(o.background), glint: rgb(o.glint || '#ffffff'), threshold, spread: glintSpread });
			const [field, sprites, blur, shape] = await Promise.all([
				createGpuFeedback(gpu, { scale: fieldScale, format: FIELD }),
				createPass(gpu, {
					code: SPRITES,
					uniforms: { frame: 'vec2f', flip: 'f32' },
					buffers: [{ arrayStride: floats * 4, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }, { shaderLocation: 1, offset: 8, format: 'float32x3' }] }],
					format: FIELD,
					blend: 'add',
				}),
				createPass(gpu, { code: BLUR, uniforms: { tap: 'vec2f', soft: 'f32' }, textures: { field: 'linear' }, format: FIELD }),
				createPass(gpu, { code: SHAPE, uniforms: { threshold: 'f32' }, textures: { field: 'linear' }, format: FIELD }),
			]);
			shape.set({ threshold });
			tools = { field: keep(field), sprites: keep(sprites), blur: keep(blur), shape: keep(shape), mesh: keep(vertexBuffer(gpu)) };
		},
		resize({ canvas }) {
			tools.field.resize(canvas.width, canvas.height);
			const aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
			// the same water at another size; new water only for another shape
			if (!water || Math.abs(water.width / water.height / aspect - 1) > 0.02) water = createWater(config, aspect);
		},
		update({ canvas, encoder }, _now, dt) {
			if (!water) return;
			const { field, mesh, sprites, blur, shape } = tools;
			if (dt > 0) water.step(dt * Math.max(0, o.speed));
			const px = canvas.height / water.height;
			const count = waterMesh(water, room, 1 / px);
			mesh.write(corners.subarray(0, count * floats));
			sprites.set({ frame: [water.width, water.height], flip: o.flip ? -1 : 1 });
			field.draw(encoder, 0, (render) => sprites.draw(render, { vertices: count, buffers: [mesh.buffer()] }));
			/** Draws a pass over the last one, reading it. */
			const over = (/** @type {import('./gpu-pass.js').Pass} */ pass) => {
				pass.bind({ field: field.view() });
				field.draw(encoder, 0, (render) => pass.draw(render));
			};
			/** Blurs the field or the shape both ways, its sigma in the simulation's units (two taps). */
			const soften = (/** @type {number} */ sigma, /** @type {number} */ soft) => {
				const tap = (sigma / 2) * px;
				for (const along of [[tap / canvas.width, 0], [0, tap / canvas.height]]) {
					blur.set({ tap: along, soft });
					over(blur);
				}
			};
			soften(fillet, 0); // fillets where shapes meet
			if (!o.glint) return;
			over(shape);
			soften(glintSoft, 1);
		},
		frame({ set, bind, canvas }) {
			if (!water) return;
			const px = canvas.height / water.height;
			bind({ field: tools.field.view() });
			set({ color, sigma: glintSoft * px, spec: [Math.cos(turn), -Math.sin(turn), o.glint ? Math.max(1.2, glintWidth * px) : 0, glintInset * px] });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		if (next.colors?.[0]) color = rgb(next.colors[0]);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
