/**
 * @module @arraypress/effects-astro/glass-plates.gpu
 *
 * Draws the logo cut from thick sheets of glass of ./glass-plates.js, over a
 * photo. The defaults, the tints, the logo's field and the plates' motion are
 * in that file; here are the shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { WGSL_COVER } from './wgsl.js';
import { WGSL_STUDIO, loadBackdrop } from './glass-optics.gpu.js';
import { MAX_PLATES, PLATE_DEFAULTS, PLATE_FIELD, PLATE_FIELD_SPREAD, plateField, plateMotion, plateTints } from './glass-plates.js';
import { parseColor } from './color.js';
import { coverScale } from './image.js';
import { frameNow } from './loop.js';

export { plateOffset, plateTints } from './glass-plates.js';

/**
 * What the shader reads, as `u.name`. Those named after a setting are that setting; colours are sRGB, and lengths
 * shares of the element's height, y up.
 */
const UNIFORMS = {
	centre: 'vec2f', // the stack's middle
	box: 'f32', // the logo's box
	plates: 'f32',
	step: 'vec2f', // from each plate to the one in front (`plateMotion`)
	side: 'vec2f', // how far down and across from its face a plate's edge shows
	bevel: 'f32',
	tint: `array<vec3f, ${MAX_PLATES}>`, // back plate first (`plateTints`)
	edgeTint: 'vec3f', // `edge`
	ground: 'vec3f', // `background`
	light: 'vec3f',
	lightDir: 'vec2f', // `plateMotion`
	density: 'f32',
	bend: 'f32',
	disperse: 'f32', // how much more red bends than green, and blue less
	streak: 'f32',
	shadow: 'f32',
	hasPhoto: 'f32', // 1 with a backdrop
	aspect: 'f32', // the element's width over its height
	cover: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	dim: 'f32',
	soft: 'f32', // `soften`
};

/** The fragment shader: the photo, the stack's shadow on it, then each plate from the back, its edge and its face. */
const SHADER = `
// The photo is read through a plate only where there is one, its mipmap picked from how far the glass bends it between
// neighbouring pixels: WGSL refuses that unless told it is meant.
diagnostic(off, derivative_uniformity);
${WGSL_COVER}
${WGSL_STUDIO}

// How far the logo's field reaches from its edge, a share of its box.
const SPREAD = ${PLATE_FIELD_SPREAD};

// The backdrop at p (heights, origin bottom left), at a mip bias: the photo covering the element, or the ground.
fn backdrop(p: vec2f, bias: f32) -> vec3f {
	if (u.hasPhoto < 0.5) { return u.ground; }
	let uv = coverUv(vec2f(p.x / u.aspect, 1.0 - p.y), u.cover);
	return textureSampleBias(photo, photoSampler, clamp(uv, vec2f(0.001), vec2f(0.999)), bias).rgb * u.dim;
}

// The logo's signed distance at q (heights from the box's middle), positive inside.
fn field(q: vec2f) -> f32 {
	let uv = q / u.box + 0.5;
	let c = clamp(uv, vec2f(0.0), vec2f(1.0));
	let d = (textureSampleLevel(sdf, sdfSampler, vec2f(c.x, 1.0 - c.y), 0.0).r - 0.5) * 2.0 * SPREAD * u.box;
	return d - length(uv - c) * u.box;
}

// A plate's height over its face: 0 at its edge, 1 past the bevel, a quarter round so the lip is steep.
fn height(g: f32) -> f32 {
	let s = clamp(g / u.bevel, 0.0, 1.0);
	return sqrt(s * (2.0 - s));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let p = vec2f(pos.x, u.res.y - pos.y) / u.res.y;
	let px = 1.0 / u.res.y;
	var col = backdrop(p, u.soft);
	let n = u.plates;
	var trans = vec3f(1.0);

	// the stack's shadow on the photo: the front plate's shape, down and across, soft
	let front = u.centre + u.step * (n - 1.0) * 0.5;
	let sh = smoothstep(-u.box * 0.06, u.box * 0.02, field(p - front + u.side * 1.6 + u.lightDir * u.box * 0.04));
	col *= 1.0 - 0.45 * u.shadow * sh;

	for (var k = 0; k < ${MAX_PLATES}; k++) {
		if (f32(k) >= n) { break; }
		let o = u.centre + u.step * (f32(k) - (n - 1.0) * 0.5);
		let q = p - o;
		let g = field(q);
		let face = clamp(g / (px * 1.2) + 0.5, 0.0, 1.0);
		let tint = u.tint[k];

		// the edge: the plate's thickness, seen down and across from its face, where the face isn't
		let ge = max(field(q + u.side * 0.5), field(q + u.side));
		let edge = clamp(ge / (px * 1.2) + 0.5, 0.0, 1.0) * (1.0 - face);
		if (edge > 0.0) {
			// how far down the edge (0 at the face's lip, 1 at the far side), for its light: brightest along the top
			let along = select(0.75, 0.25, field(q + u.side * 0.25) > 0.0);
			let e = col * mix(vec3f(1.0), u.edgeTint, 0.85) * 0.55 + u.edgeTint * 0.28 + u.light * 0.22 * (1.0 - along);
			col = mix(col, e, edge * 0.96);
		}

		if (face > 0.0) {
			// the face: the photo bent through it (harder at the bevel, magnified toward its middle), the colours parting
			let e2 = vec2f(px * 1.5, 0.0);
			let slope = vec2f(height(field(q + e2.xy)) - height(field(q - e2.xy)), height(field(q + e2.yx)) - height(field(q - e2.yx))) / (2.0 * e2.x) * u.bevel;
			let h = height(g);
			let nrm = normalize(vec3f(-slope * 0.6, 1.0));
			let bend = nrm.xy * u.bend * (1.0 + f32(k) * 0.25) - q * 0.06 * h;
			let split = vec3f(1.0 + u.disperse, 1.0, 1.0 - u.disperse);
			let seen = vec3f(backdrop(p - bend * split.x, 0.0).r, backdrop(p - bend, 0.0).g, backdrop(p - bend * split.z, 0.0).b);
			trans *= pow(max(tint, vec3f(0.02)), vec3f(u.density));
			// what is already drawn behind (lower plates, their edges) shows through, tinted; the photo, bent, over it
			var body = mix(col * tint, seen * trans * 1.15, 0.6);
			// the room it mirrors: little head on, much at the bevel; a soft streak across the face; the lip and a dark band
			let fres = schlick(nrm.z, 0.04);
			let view = vec3f(0.0, 0.0, -1.0);
			body += studio(reflect(view, nrm), u.lightDir, u.light) * (0.06 + fres * 1.4);
			let across = vec2f(-u.lightDir.y, u.lightDir.x);
			let s = (dot(q, normalize(across + u.lightDir * 0.6)) / u.box + 0.12) / 0.07;
			body += u.light * u.streak * 0.16 * exp(-s * s) * h;
			body *= 1.0 - 0.22 * (1.0 - smoothstep(u.bevel * 0.2, u.bevel * 0.9, g)) * smoothstep(0.0, px * 2.0, g);
			let lipAt = g / (px * 1.3);
			let lip = exp(-lipAt * lipAt);
			body += u.light * lip * (0.35 + 0.5 * max(dot(-normalize(slope + 1e-6), u.lightDir), 0.0));
			col = mix(col, body, face);
		}
	}
	return vec4f(col, 1.0);
}
`;

/**
 * Starts the glass plates on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./glass-plates.js').GlassPlatesConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassPlates(el, config) {
	const c = { ...PLATE_DEFAULTS, ...config };
	const plates = Math.max(2, Math.min(MAX_PLATES, Math.round(c.plates)));
	const tints = plateTints(c.colors, plates);
	const start = frameNow();
	/** The logo's field and the backdrop (null without one), made once whatever happens to the device. */
	/** @type {Promise<[Uint8Array, HTMLImageElement | null]> | null} */
	let pictures = null;
	let photoAspect = 1;
	/** The logo's box, a share of the element's height, from the last resize. */
	let box = 0.5;

	return createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { sdf: 'linear', photo: 'linear' },
		alpha: false,
		async setup({ gpu, set, bind, keep }) {
			set({
				plates,
				tint: Array.from({ length: MAX_PLATES }, (_, i) => tints[i] ?? [0, 0, 0]),
				edgeTint: parseColor(c.edge),
				ground: parseColor(c.background),
				light: parseColor(c.light),
				density: c.density,
				bend: c.bend,
				disperse: Math.max(0, Math.min(1, c.dispersion)) * 0.25,
				streak: c.streak,
				shadow: c.shadow,
				dim: c.dim,
				soft: Math.max(0, Math.min(5, c.soften)),
			});
			const [field, image] = await (pictures ??= Promise.all([plateField(c), loadBackdrop(c.backdrop)]));
			const sdf = keep(gpuBytes(gpu, { channels: 1 }));
			sdf.write(field, PLATE_FIELD, PLATE_FIELD);
			if (image) photoAspect = image.naturalWidth / image.naturalHeight;
			const photo = keep(image ? await gpuImage(gpu, image, { mipmap: true }) : gpuBytes(gpu));
			set({ hasPhoto: !!image });
			bind({ sdf: sdf.view, photo: photo.view });
		},
		resize({ set, canvas }) {
			const aspect = canvas.width / canvas.height;
			const area = c.area ?? { x: 0, y: 0, width: 1, height: 1 };
			box = Math.min(area.width * aspect, area.height) * c.logoScale;
			set({
				aspect,
				cover: coverScale(photoAspect, aspect),
				centre: [(area.x + area.width / 2) * aspect, 1 - (area.y + area.height / 2)],
				box,
				bevel: c.bevel * box,
				// the edge shows down and across from each face, as glass seen from a little above and to the left
				side: [-c.thickness * box * 0.55, c.thickness * box],
			});
		},
		frame({ set, still }, now) {
			const { step, light } = plateMotion(c, still ? null : (now - start) / 1000);
			set({ step: [step[0] * box, step[1] * box], lightDir: light });
		},
	}).stop;
}
