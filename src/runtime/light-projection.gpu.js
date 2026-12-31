/**
 * @module @arraypress/effects-astro/light-projection.gpu
 *
 * Draws the mark projected onto a face of ./light-projection.js. The
 * projector's cycle, the settings, the grid's cell and the still are in that
 * file; here are the shader and what feeds it.
 *
 * The canvas stays clear until the photo, its depth map and the shape are on
 * the GPU, so the element's own still shows until there is something to draw,
 * and stays if one of them can't be loaded.
 */

import { createGpuStage, SLOW_FPS } from './gpu-stage.js';
import { gpuImage } from './gpu-texture.js';
import { projectionSettings, projectionCell, beamAt } from './light-projection.js';
import { WGSL_COVER, WGSL_OKLAB, WGSL_QUIET } from './wgsl.js';
import { parseColor, toOklab } from './color.js';
import { quietUniform } from './glsl.js';
import { loadImage, coverScale } from './image.js';
import { frameNow } from './loop.js';
import { prefersReducedMotion } from './device.js';

export { projectionStill } from './light-projection.js';

/** What the shader reads, as `u.name`. Those named after a setting are that setting. */
const UNIFORMS = {
	scale: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	tiles: 'f32',
	bend: 'f32',
	cut: 'f32',
	ambient: 'f32',
	grey: 'f32',
	glow: 'f32',
	phase: 'f32', // how far the grid has drifted, rows (`beamAt`)
	on: 'f32', // how bright the projector is, 1 steady (`beamAt`)
	light: 'vec3f', // the light's colour, Oklab
	quiet: 'vec4f', // `quietUniform`
};

/** The fragment shader: the grid of shapes bent over the depth map, lit on the photo in Oklab. */
const SHADER = `
${WGSL_OKLAB}
${WGSL_QUIET}
${WGSL_COVER}

fn depthAt(uv: vec2f, bias: f32) -> f32 { return textureSampleBias(depth, depthSampler, uv, bias).r; }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = pos.xy;
	let aspect = u.res.x / u.res.y;
	let uv = px / u.res;
	let puv = coverUv(uv, u.scale);
	let skin = textureSample(photo, photoSampler, puv).rgb;
	let d = depthAt(puv, 1.0);

	// the surface's slope from the depth map, a few pixels either side, smoothed
	let e = 3.0 / u.res * u.scale;
	let dx = (depthAt(puv + vec2f(e.x, 0.0), 2.0) - depthAt(puv - vec2f(e.x, 0.0), 2.0)) / (2.0 * e.x);
	let dy = (depthAt(puv + vec2f(0.0, e.y), 2.0) - depthAt(puv - vec2f(0.0, e.y), 2.0)) / (2.0 * e.y);
	let n = normalize(vec3f(-dx * 0.25, -dy * 0.25, 1.0));
	let person = smoothstep(u.cut - 0.05, u.cut + 0.05, d);

	// the grid, square cells across the width, shifted by how near the surface is so it bends round the face
	var c = vec2f(uv.x * aspect, uv.y) * (u.tiles / aspect);
	let near = d - u.cut;
	c += vec2f(near * u.bend * 1.2, near * u.bend * 0.3 - u.phase);
	// the mask is one whole cell and repeats, so the grid has no seams
	let shape = textureSample(mark, markSampler, c).a;
	let halo = textureSampleBias(mark, markSampler, c, 3.5).a;
	var light = (shape + u.glow * halo * 0.7) * person * (0.2 + 0.8 * clamp(n.z, 0.0, 1.0)) * u.on;
	light *= mix(1.0 - u.quiet.w, 1.0, quietOpen(vec2f((uv.x - 0.5) * aspect, 0.5 - uv.y), u.quiet));

	// the room: the photo dim and grey; the light takes the skin's own tone
	let lum = dot(skin, vec3f(0.2126, 0.7152, 0.0722));
	let base = toOklab(mix(skin, vec3f(lum), u.grey) * u.ambient);
	let lit = vec3f(u.light.x * (0.55 + 0.6 * lum), u.light.yz);
	let col = fromOklab(mix(base, lit, clamp(light, 0.0, 1.0)));
	return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

/**
 * Clamps a number to 0–1.
 *
 * @param {number} x The number.
 * @returns {number} It, clamped.
 */
const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * Starts the projection on an element: a canvas inside it (its first), the photo, its depth map and the shape loaded.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./light-projection.js').LightProjectionConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function lightProjection(el, config) {
	const o = projectionSettings(config);
	const frozen = o.speed <= 0 || prefersReducedMotion();
	const start = frameNow();
	let imageAspect = 1;
	/** The photo, its depth map and the grid's cell: loaded once, whatever happens to the device. */
	/** @type {Promise<[HTMLImageElement, HTMLImageElement, HTMLCanvasElement]> | null} */
	let pictures = null;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { photo: 'linear', depth: 'linear', mark: 'repeat' },
		alpha: true,
		still: frozen,
		fps: SLOW_FPS, // a slow drift and a stutter: every other frame is enough
		async setup({ gpu, set, bind, keep }) {
			set({
				tiles: Math.max(1, o.tiles),
				bend: clamp01(o.bend),
				cut: clamp01(o.cut),
				ambient: clamp01(o.ambient),
				grey: clamp01(o.grey),
				glow: clamp01(o.glow),
				light: toOklab(parseColor(o.color)),
			});
			const [photo, depth, cell] = await (pictures ??= Promise.all([loadImage(config.photo), loadImage(config.depth), projectionCell(config)]));
			imageAspect = photo.naturalWidth / photo.naturalHeight;
			const [a, b, c] = await Promise.all([photo, depth, cell].map(async (source) => keep(await gpuImage(gpu, source, { mipmap: true })).view));
			bind({ photo: a, depth: b, mark: c });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			set({ scale: coverScale(imageAspect, aspect), quiet: quietUniform(config.quiet, aspect) });
		},
		frame({ set }, now) {
			const beam = beamAt(o, frozen ? 0 : ((now - start) / 1000) * Math.max(0, o.speed));
			set({ phase: beam.phase, on: beam.on });
		},
	});
	if (!stage) return stop;
	// it repeats exactly: a recording takes one whole cycle (./export/field-video.js)
	if (!frozen) el.dataset.effectCycle = String(Math.max(0.5, o.loop) / o.speed);
	return () => {
		delete el.dataset.effectCycle;
		stop();
	};
}
