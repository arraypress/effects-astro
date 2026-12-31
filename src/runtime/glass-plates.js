/**
 * @module @arraypress/effects-astro/glass-plates
 *
 * A logo cut from thick sheets of glass, laid one over another: the logo's
 * shape as two to four plates of clear or tinted glass, each a little down
 * and across from the one behind, over a photo. Every plate shows its edge
 * (the green-blue band real glass shows through its thickness, brightest
 * along the top), bends and magnifies the photo through its face, its
 * colour deepening where plates overlap, a hairline lip and a dark band
 * inside its rim, and a soft streak of reflected light across it. The
 * stack casts a shadow on the photo. On first show the plates slide apart
 * from one; after that they drift slowly, so the refraction shifts.
 *
 * Over the shared studio of the glass logos (./glass-optics.js); the logo's
 * field is read from a small distance field, so each plate is one texture
 * read per sample.
 *
 * Opaque: it paints its photo (or its `background`) everywhere. Without
 * WebGPU the canvas goes and the element's background shows. With reduced
 * motion it is one still frame, the plates apart.
 */

import { createStage } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { WGSL_COVER } from './wgsl.js';
import { WGSL_STUDIO, loadBackdrop, lightVector } from './glass-optics.js';
import { parseColor, mixOklab } from './color.js';
import { coverScale } from './image.js';
import { frameNow } from './loop.js';
import { drawShape, distanceField, blurField } from './shape.js';

/** The most plates. */
const MAX_PLATES = 4;

/**
 * The defaults: three plates of clear glass with a green-blue edge, over the ground.
 *
 * @type {Readonly<Required<Omit<import('./glass-plates.js').GlassPlatesConfig, 'src' | 'text' | 'font' | 'area' | 'backdrop'>>>}
 */
const PLATE_DEFAULTS = Object.freeze({
	colors: ['#E8F6FF', '#CFEAF7', '#B6DCF0'],
	edge: '#5FD6B8',
	background: '#0b0b0b',
	light: '#ffffff',
	plates: 3,
	spread: 0.07,
	thickness: 0.045,
	bevel: 0.035,
	density: 0.6,
	bend: 0.022,
	dispersion: 0.35,
	streak: 1,
	shadow: 0.6,
	dim: 0.75,
	soften: 2,
	lightAngle: 120,
	drift: 1,
	intro: true,
	introDuration: 1.4,
	delay: 0,
	logoScale: 0.7,
});

/** The logo's field, in pixels across. */
const PLATE_FIELD = 360;

/** How far from the logo's edge its field reaches, in the field's pixels, and as a share of its box. */
const FIELD_REACH = Math.round(PLATE_FIELD / 9);
const PLATE_FIELD_SPREAD = FIELD_REACH / PLATE_FIELD;

/**
 * Draws the logo's signed distance, one byte a pixel, rows from the top: 0.5 at its edge, more inside,
 * `PLATE_FIELD_SPREAD` of the box to either end.
 *
 * @param {import('./glass-plates.js').GlassPlatesConfig} config The settings.
 * @returns {Promise<Uint8Array>} The field, `PLATE_FIELD` pixels square.
 * @throws {Error} When the logo's image cannot be loaded.
 */
async function plateField(config) {
	const mask = await drawShape({ text: config.text, font: config.font, src: config.src, padding: 0 }, PLATE_FIELD, PLATE_FIELD);
	return blurField(distanceField(mask, FIELD_REACH), PLATE_FIELD, PLATE_FIELD, PLATE_FIELD / 200);
}

/**
 * Hermite ease.
 *
 * @param {number} x How far along, clamped to 0–1.
 * @returns {number} It, eased, 0–1.
 */
const ease = (x) => {
	const t = Math.min(1, Math.max(0, x));
	return t * t * (3 - 2 * t);
};

/**
 * Where the plates and the light are at a moment: the plates slide apart from one, then both drift slowly, so the
 * refraction shifts.
 *
 * @param {typeof PLATE_DEFAULTS} settings The settings, filled with the defaults.
 * @param {number | null} seconds Seconds since it started; null for a still frame, the plates apart.
 * @returns {{ step: [number, number], light: [number, number] }} The step from each plate to the one before it, in shares
 *   of the box, and where the light comes from, a unit vector; both y up.
 */
function plateMotion(settings, seconds) {
	const { spread, drift, lightAngle, intro, introDuration, delay } = settings;
	const apart = seconds === null || !intro ? 1 : ease((seconds - delay) / introDuration);
	const t = seconds ?? 0;
	const sway = seconds === null ? 0 : Math.sin(t * 0.31) * 0.35 + Math.sin(t * 0.17 + 1.2) * 0.2;
	const k = spread * apart * (1 + sway * 0.25 * drift);
	// each plate down and across from the one behind
	const turn = -0.785 + Math.sin(t * 0.23) * 0.18 * drift;
	return { step: [k * Math.cos(turn), k * Math.sin(turn)], light: lightVector(lightAngle + Math.sin(t * 0.2) * 14 * drift) };
}

/**
 * The plates' tints: the colours as a gradient from the back plate to the front one, blended in Oklab.
 *
 * @param {string[]} colors One to six colours, back first.
 * @param {number} plates How many plates.
 * @returns {Array<[number, number, number]>} RGB 0–1, a plate each.
 */
export function plateTints(colors, plates) {
	const rgb = (colors?.length ? colors : PLATE_DEFAULTS.colors).map(parseColor);
	return Array.from({ length: plates }, (_, i) => {
		const x = (plates > 1 ? i / (plates - 1) : 0) * (rgb.length - 1);
		const a = Math.min(Math.floor(x), rgb.length - 1);
		const b = Math.min(a + 1, rgb.length - 1);
		return /** @type {[number, number, number]} */ (mixOklab(rgb[a], rgb[b], x - a));
	});
}

/**
 * Where plate `k` of `n` sits, as an offset from the stack's middle in shares of its box: each plate a `spread` down and
 * across from the one behind, the stack centred.
 *
 * @param {number} k The plate, 0 the back one.
 * @param {number} n How many.
 * @param {number} spread The step between plates, a share of the box.
 * @returns {{ x: number, y: number }} The offset, x right and y down.
 */
export function plateOffset(k, n, spread) {
	const t = k - (n - 1) / 2;
	return { x: t * spread, y: t * spread };
}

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

	return createStage(el, {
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
