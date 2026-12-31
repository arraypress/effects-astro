/**
 * @module @arraypress/effects-astro/glass-stack
 *
 * A logo as a stack of tinted glass discs: the logo is cut into horizontal
 * slices, and every stretch of logo in a slice becomes a flat disc of
 * glass, seen a little from below so its underside and its front edge
 * show, in front of a lit card. The discs are tinted along a gradient from
 * the top slice to the bottom one; through them the card is bent at their
 * rounded rims, darkened where the glass is thickest, and their edges
 * mirror a small studio (./glass-optics.js). The gaps in the logo stay
 * open. On first show the discs grow from the bottom up; after that the
 * stack leans gently on its own and toward the pointer.
 *
 * Our own construction after the idea of a logo as stacked glass slabs
 * (see docs/credits.md): a 2.5D stack drawn in one pass, the slices'
 * runs read from a small texture (./slab-runs.js), nearer discs drawn over
 * farther ones.
 *
 * Over a `backdrop` photo each disc is a thick lens: the photo shows
 * through it magnified toward its middle and bent hard at its rim, the
 * colours parting there, tinted by the glass, deeper where it is thicker.
 *
 * Opaque: it paints its `background` everywhere. Without WebGPU the canvas
 * goes and the element's background shows. With reduced motion it is one
 * still frame, every disc grown.
 */

import { createStage } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { WGSL_COVER } from './wgsl.js';
import { WGSL_STUDIO, loadBackdrop, lightVector } from './glass-optics.js';
import { glassPlates } from './glass-plates.js';
import { parseColor, mixOklab } from './color.js';
import { coverScale } from './image.js';
import { latest } from './latest.js';
import { frameNow } from './loop.js';
import { drawShape } from './shape.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { sliceRuns, runsTexture, slabGrowth } from './slab-runs.js';

/**
 * @typedef {import('./glass-stack.js').GlassStackConfig} GlassStackConfig
 */

/**
 * The defaults: our "lagoon" glass, aqua to deep blue, on white.
 *
 * @type {Readonly<Required<Omit<GlassStackConfig, 'src' | 'text' | 'font' | 'area' | 'form' | 'backdrop'>>>}
 */
const STACK_DEFAULTS = Object.freeze({
	colors: ['#bff3ff', '#5ad1f0', '#1f8fe0', '#2140c8'],
	background: '#ffffff',
	light: '#ffffff',
	slabs: 22,
	phase: 0.5,
	band: 0.35,
	depth: 0.55,
	thickness: 0.35,
	ior: 1.45,
	reflectivity: 0.3,
	density: 0.9,
	opacity: 0.92,
	exposure: 1.1,
	ambient: 0.05,
	cardSize: 1.15,
	logoScale: 0.73,
	lightAngle: 115,
	tilt: 1,
	sway: 0.5,
	intro: true,
	introDuration: 1.6,
	delay: 0,
	speed: 1,
	dim: 0.78,
	dispersion: 0.35,
	soften: 0,
});

/** The most slices. */
const MAX_SLICES = 64;

/** The finest the logo is sliced, in columns. */
const COLUMNS = 1024;

/**
 * Fills the settings in: the defaults, a whole number of slices in range, and at least two colours.
 *
 * @param {GlassStackConfig} config The settings given.
 * @returns {typeof STACK_DEFAULTS & GlassStackConfig} The settings to draw with.
 */
function stackSettings(config) {
	const c = { ...STACK_DEFAULTS, ...config };
	const colors = c.colors?.length ? c.colors : STACK_DEFAULTS.colors;
	return { ...c, slabs: Math.max(4, Math.min(MAX_SLICES, Math.round(c.slabs))), colors: colors.length > 1 ? colors : [colors[0], colors[0]] };
}

/**
 * Slices the logo for a box this many pixels across, as the shader reads it (`runsTexture`).
 *
 * @param {ReturnType<typeof stackSettings>} settings The settings, filled in.
 * @param {number} edge The logo's box, pixels.
 * @returns {Promise<{ width: number, bytes: Uint8Array }>} How many columns, and the texture's bytes, a row a slice.
 * @throws {Error} When the logo's image cannot be loaded.
 */
async function stackRuns(settings, edge) {
	const { text, font, src, slabs, phase, band } = settings;
	const width = Math.max(64, Math.min(COLUMNS, Math.round(edge)));
	const mask = await drawShape({ text, font, src, padding: 0 }, width, width);
	return { width, bytes: runsTexture(sliceRuns(mask, slabs, { phase, band, min: Math.max(2, Math.round(width * 0.025)) }), width) };
}

/**
 * How far each disc has grown at a moment.
 *
 * @param {ReturnType<typeof stackSettings>} settings The settings, filled in.
 * @param {number | null} seconds Seconds since the stack started; null for a still frame, every disc grown.
 * @returns {number[]} A size for each slice, the top one first: 0 none to 1 whole (a little over while it settles).
 */
function stackGrowth(settings, seconds) {
	const { slabs, intro, introDuration, delay, speed } = settings;
	const t = ((seconds ?? 0) - delay) * speed;
	const whole = seconds === null || !intro || t >= introDuration + 0.1;
	return Array.from({ length: slabs }, (_, i) => (whole ? 1 : slabGrowth(i, slabs, t, introDuration)));
}

/**
 * How the stack leans: slowly on its own, and toward the pointer, easing after both.
 *
 * @param {HTMLElement} el The element the pointer is followed over.
 * @param {ReturnType<typeof stackSettings>} settings The settings, filled in.
 * @returns {(seconds: number | null) => { x: number, y: number }} Moves it on a frame, given the seconds since the stack
 *   started (null for a still frame, leaning a little), and gives the lean, right and up.
 */
function stackLean(el, { sway, tilt }) {
	const lean = { x: 0, y: 0 };
	return (seconds) => {
		const p = seconds !== null && canHover() ? pointerIn(el) : null;
		const toward = p?.inside ? { x: (p.x - 0.5) * 2, y: (p.y - 0.5) * 2 } : { x: 0, y: 0 };
		const drift = seconds === null ? { x: 0.35, y: 0 } : { x: Math.sin(seconds * 0.37) * 0.8 + Math.sin(seconds * 0.17 + 1) * 0.2, y: Math.sin(seconds * 0.29 + 2) };
		const ease = seconds === null ? 1 : 0.05;
		lean.x += ((drift.x * sway + toward.x * tilt) * 0.12 - lean.x) * ease;
		lean.y += ((drift.y * sway + toward.y * tilt) * 0.12 - lean.y) * ease;
		return lean;
	};
}

/**
 * The tint of each slice: the colours as a gradient from the top slice to the bottom one, blended in Oklab.
 *
 * @param {string[]} colors Two to six colours, top first.
 * @param {number} slices How many slices.
 * @returns {Array<[number, number, number]>} RGB 0–1, a slice each.
 */
export function sliceTints(colors, slices) {
	const rgb = colors.map(parseColor);
	return Array.from({ length: slices }, (_, i) => {
		const x = (slices > 1 ? i / (slices - 1) : 0) * (rgb.length - 1);
		const a = Math.min(Math.floor(x), rgb.length - 1);
		const b = Math.min(a + 1, rgb.length - 1);
		return /** @type {[number, number, number]} */ (mixOklab(rgb[a], rgb[b], x - a));
	});
}

/**
 * Where the stack sits: a square box `logoScale` of the area's shorter
 * side, centred in it. The logo fills the box as an image fills a square
 * (an SVG logo's viewBox), so a still drawn in the same box lines up.
 *
 * @param {{ area?: { x: number, y: number, width: number, height: number }, logoScale?: number }} config The settings.
 * @param {number} aspect The element's width over its height.
 * @returns {{ centre: { x: number, y: number }, edge: number }} Its middle (0–1 from the top left) and its edge, a share of the height.
 */
export function stackLayout(config, aspect) {
	const area = config.area ?? { x: 0, y: 0, width: 1, height: 1 };
	return {
		centre: { x: area.x + area.width / 2, y: area.y + area.height / 2 },
		edge: Math.min(area.width * aspect, area.height) * (config.logoScale ?? STACK_DEFAULTS.logoScale),
	};
}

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
 * @param {GlassStackConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassStack(el, config) {
	// `form: 'plates'`: the logo cut from sheets of thick glass laid one over another (./glass-plates.js)
	if (config.form === 'plates') return glassPlates(el, config);
	const c = stackSettings(config);
	const tints = sliceTints(c.colors, c.slabs);
	const lean = stackLean(el, c);
	const start = frameNow();
	/** The logo sliced for the size there is now. */
	const logo = latest();
	/** The slices on the device there is now. */
	let runs = /** @type {import('./texture.js').Bytes | null} */ (null);
	/** The backdrop, loaded once whatever happens to the device; null without one, or when it can't be loaded. */
	/** @type {Promise<HTMLImageElement | null> | null} */
	let backdrop = null;
	let photoAspect = 1;

	const { stage, stop } = createStage(el, {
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
