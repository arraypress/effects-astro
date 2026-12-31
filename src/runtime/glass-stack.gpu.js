/**
 * @module @arraypress/effects-astro/glass-stack.gpu
 *
 * Draws the logo as a stack of glass discs of ./glass-stack.js. The settings,
 * the slices, the tints, how the discs grow and how the stack leans are in
 * that file; here are the shader and what feeds it.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { WGSL_COVER } from './wgsl.js';
import { WGSL_STUDIO, loadBackdrop } from './glass-optics.gpu.js';
import { MAX_SLICES, sliceTints, stackGrowth, stackLayout, stackLean, stackRuns, stackSettings } from './glass-stack.js';
import { glassPlates } from './glass-plates.gpu.js';
import { lightVector } from './glass-optics.js';
import { parseColor } from './color.js';
import { coverScale } from './image.js';
import { latest } from './latest.js';
import { frameNow } from './loop.js';

export { sliceTints, stackLayout } from './glass-stack.js';

/**
 * What the shader reads, as `u.name`. Those named after a setting are that setting; colours are sRGB, and lengths
 * shares of the element's height, y up.
 */
const UNIFORMS = {
	centre: 'vec2f', // the stack's middle
	edge: 'f32', // the logo's box
	slices: 'f32', // `slabs`
	discs: `array<vec4f, ${MAX_SLICES}>`, // each slice's tint (`sliceTints`) and how far its disc has grown (`stackGrowth`), the top first
	face: 'f32', // `depth`: how open each disc is
	wall: 'f32', // `thickness`: how much of its front edge shows
	tilt: 'vec2f', // how the stack leans, right and up (`stackLean`)
	ground: 'vec3f', // `background`
	light: 'vec3f',
	cardSize: 'f32',
	exposure: 'f32',
	ambient: 'f32',
	ior: 'f32',
	density: 'f32',
	reflectivity: 'f32',
	opacity: 'f32',
	lightDir: 'vec2f', // `lightAngle`, as a unit vector
	hasPhoto: 'f32', // 1 with a backdrop
	aspect: 'f32', // the element's width over its height
	cover: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	dim: 'f32',
	soft: 'f32', // `soften`
	disperse: 'f32', // how much more red bends than green, and blue less
};

/** The fragment shader: the card or the photo, then the discs that reach the pixel, the farthest first. */
const SHADER = `
// The photo is read through a disc only where there is one, its mipmap picked from how far the glass bends it between
// neighbouring pixels: WGSL refuses that unless told it is meant.
diagnostic(off, derivative_uniformity);
${WGSL_COVER}
${WGSL_STUDIO}

// The lit card behind the stack, and the ground round it; or the photo, read at a mip bias: soft round the glass, sharp
// through it (a lens brings what is behind into focus).
fn backdrop(p: vec2f, bias: f32) -> vec3f {
	if (u.hasPhoto > 0.5) {
		// a photo behind the stack, covering the element, dimmed so the glass reads over it
		let uv = coverUv(vec2f(p.x / u.aspect, 1.0 - p.y), u.cover);
		return textureSampleBias(photo, photoSampler, clamp(uv, vec2f(0.001), vec2f(0.999)), bias).rgb * u.dim;
	}
	let hs = vec2f(u.edge * 0.5 * u.cardSize);
	let q = abs(p - u.centre) - hs + u.edge * 0.06;
	let d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - u.edge * 0.06;
	let on = 1.0 - smoothstep(-u.edge * 0.012, u.edge * 0.012, d);
	// Brighter toward its top, as a card lit from above is.
	let fall = 0.94 + 0.06 * clamp((p.y - u.centre.y) / (u.edge * u.cardSize) + 0.5, 0.0, 1.0);
	let card = u.light * u.exposure * fall;
	let ground = u.ground + u.light * u.ambient * exp(-max(d, 0.0) / (u.edge * 0.12));
	return mix(ground, card, on);
}

// A slice's run at x: where along it x is (−1 left edge … 1 right edge), and whether x is in one.
fn runAt(x: f32, slice: f32) -> vec2f {
	let across = (x - (u.centre.x - u.edge * 0.5)) / u.edge;
	if (across < 0.0 || across > 1.0) { return vec2f(0.0, 0.0); }
	let t = textureSampleLevel(runs, runsSampler, vec2f(across, (slice + 0.5) / u.slices), 0.0);
	let along = (t.r * 255.0 * 256.0 + t.g * 255.0) / 65535.0;
	return vec2f(along * 2.0 - 1.0, step(0.5, t.b));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let p = vec2f(pos.x, u.res.y - pos.y) / u.res.y;
	let px = 1.0 / u.res.y;
	var col = backdrop(p, u.soft);
	let pitch = u.edge / u.slices;
	let top = u.centre.y + u.edge * 0.5;
	let here = floor((top - p.y) / pitch);
	let view = vec3f(0.0, 0.0, -1.0);

	// The slices that can reach this pixel, the farthest (highest) first, so nearer discs cover them.
	for (var k = -2; k <= 2; k++) {
		let slice = here + f32(k);
		if (slice < 0.0 || slice >= u.slices) { continue; }
		let disc = u.discs[i32(slice)];
		let grow = disc.a;
		if (grow <= 0.001) { continue; }
		let yc = top - (slice + 0.5) * pitch;
		// The stack leans: each slice slides with its height, and the discs open or close a little.
		let shift = u.tilt.x * (yc - u.centre.y) * 0.45;
		let run = runAt(p.x - shift, slice);
		if (run.y < 0.5) { continue; }
		let q = run.x / grow;
		if (abs(q) >= 1.0) { continue; }
		let vr = pitch * u.face * (1.0 + u.tilt.y * 0.3) * min(grow, 1.0);
		let wall = pitch * u.wall * min(grow, 1.0);
		let halfH = vr * sqrt(1.0 - q * q);
		let dy = p.y - yc;

		let c = disc.rgb;
		if (abs(dy) <= halfH + px) {
			// The underside: a flat disc whose rim rounds over, so the card bends at its edge.
			let r = sqrt(q * q + (dy * dy) / (vr * vr));
			let roll = pow(clamp(r, 0.0, 1.0), 4.0);
			let n = normalize(vec3f(vec2f(q, dy / vr) * roll * 1.6, 1.0));
			// over a photo the disc is a thick lens: it magnifies what is behind toward its middle and bends it hard at
			// the rim, the colours parting as far as it bends
			let bend = n.xy * (u.ior - 1.0) * pitch * mix(1.4, 3.2, u.hasPhoto);
			let lensed = p + (vec2f(q * pitch * 2.2, dy) * -0.18) * u.hasPhoto;
			let path = 1.0 + 1.1 * roll;
			let split = vec3f(1.0 + u.disperse, 1.0, 1.0 - u.disperse);
			let behind = vec3f(backdrop(lensed - bend * split.x, 0.0).r, backdrop(lensed - bend, 0.0).g, backdrop(lensed - bend * split.z, 0.0).b);
			let through = behind * pow(c, vec3f(u.density * path)) * (1.0 + 0.25 * u.hasPhoto);
			let fres = schlick(n.z, 0.04);
			let mirrored = studio(reflect(view, n), u.lightDir, u.light);
			var face = through * (1.0 - fres * 0.5) + mirrored * (fres * 1.4 + 0.05) * (0.4 + u.reflectivity);
			// A darker band just inside the rim gives the disc its edge; a bright hairline at the very lip.
			face *= 1.0 - 0.16 * smoothstep(0.8, 0.96, r) * (1.0 - smoothstep(0.96, 1.0, r));
			face += u.light * 0.35 * smoothstep(0.955, 0.995, r) * (0.5 + u.reflectivity);
			// Light carried through the disc gathers toward its far (lower) edge.
			face += through * 0.22 * smoothstep(0.1, 0.85, -dy / vr) * (1.0 - q * q);
			let cover = clamp((halfH - abs(dy)) / px + 0.5, 0.0, 1.0);
			col = mix(col, face, cover * u.opacity);
		} else if (dy > halfH && dy <= halfH + wall + px) {
			// The front edge: glass seen through its thickness, deeper in colour, rounder toward the middle,
			// with light caught along the line where it meets the top.
			let h = (dy - halfH) / max(wall, 1e-5);
			let shade = 0.5 + 0.5 * (1.0 - q * q);
			var edge = backdrop(p, 0.0) * pow(c, vec3f(u.density * 2.6)) * shade;
			edge += u.light * (0.45 * smoothstep(0.65, 1.0, h) + 0.12 * (1.0 - smoothstep(0.0, 0.35, h))) * (0.5 + u.reflectivity);
			let cover = clamp((halfH + wall - dy) / px + 0.5, 0.0, 1.0);
			col = mix(col, edge, cover * min(1.0, u.opacity + 0.1));
		}
	}
	return vec4f(col, 1.0);
}
`;

/**
 * Starts the glass stack on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./glass-stack.js').GlassStackConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassStack(el, config) {
	// `form: 'plates'`: the logo cut from sheets of thick glass laid one over another (./glass-plates.gpu.js)
	if (config.form === 'plates') return glassPlates(el, config);
	const c = stackSettings(config);
	const tints = sliceTints(c.colors, c.slabs);
	const lean = stackLean(el, c);
	const start = frameNow();
	/** The logo sliced for the size there is now. */
	const logo = latest();
	/** The slices on the device there is now. */
	let runs = /** @type {import('./gpu-texture.js').Bytes | null} */ (null);
	/** The backdrop, loaded once whatever happens to the device; null without one, or when it can't be loaded. */
	/** @type {Promise<HTMLImageElement | null> | null} */
	let backdrop = null;
	let photoAspect = 1;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { runs: 'nearest', photo: 'linear' },
		alpha: false,
		async setup({ gpu, set, bind, keep }) {
			set({
				slices: c.slabs,
				// The camera's height sets how open the discs are and how much of their front edge shows.
				face: Math.max(0.05, Math.min(1.4, c.depth)),
				wall: Math.max(0, Math.min(1, c.thickness)),
				ground: parseColor(c.background),
				light: parseColor(c.light),
				cardSize: c.cardSize,
				exposure: c.exposure,
				ambient: c.ambient,
				ior: c.ior,
				density: c.density,
				reflectivity: c.reflectivity,
				opacity: Math.max(0, Math.min(1, c.opacity)),
				lightDir: lightVector(c.lightAngle),
				dim: c.dim,
				soft: Math.max(0, Math.min(5, c.soften)),
				disperse: Math.max(0, Math.min(1, c.dispersion)) * 0.25,
			});
			runs = keep(gpuBytes(gpu));
			const image = await (backdrop ??= loadBackdrop(c.backdrop));
			if (image) photoAspect = image.naturalWidth / image.naturalHeight;
			const photo = keep(image ? await gpuImage(gpu, image, { mipmap: true }) : gpuBytes(gpu));
			set({ hasPhoto: !!image });
			bind({ runs: runs.view, photo: photo.view });
			return logo.drop;
		},
		resize({ set, bind, canvas }) {
			const aspect = canvas.width / canvas.height;
			const { centre, edge } = stackLayout(c, aspect);
			set({ aspect, cover: coverScale(photoAspect, aspect), centre: [centre.x * aspect, 1 - centre.y], edge });
			logo.take(stackRuns(c, edge * canvas.height), ({ width, bytes }) => {
				if (runs?.write(bytes, width, c.slabs)) bind({ runs: runs.view });
				if (stage?.still) stage.redraw();
			});
		},
		frame({ set, still }, now) {
			const seconds = still ? null : (now - start) / 1000;
			const { x, y } = lean(seconds);
			const growth = stackGrowth(c, seconds);
			set({ tilt: [x, y], discs: Array.from({ length: MAX_SLICES }, (_, i) => (i < c.slabs ? [...tints[i], growth[i]] : [0, 0, 0, 0])) });
		},
	});
	return stop;
}
