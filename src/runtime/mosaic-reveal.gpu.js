/**
 * @module @arraypress/effects-astro/mosaic-reveal.gpu
 *
 * Draws the slideshow of ./mosaic-reveal.js: one picture becoming the next
 * as tiles flip over, columns melt into sorted streaks, blocks coarsen and
 * refine, or a glowing edge eats through. The slideshow itself, the image
 * elements and what is on show are in that file (`mosaicShow`); here are the
 * shader and what feeds it.
 *
 * It sleeps between changes: the canvas is drawn only while one runs and
 * after a resize. Without WebGPU, with reduced motion, or when a picture
 * can't be loaded, the images crossfade instead.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes, gpuImage } from './gpu-texture.js';
import { MODES, MOSAIC_DEFAULTS, mosaicShow, tileGrid } from './mosaic-reveal.js';
import { parseColor } from './color.js';
import { prefersReducedMotion } from './device.js';
import { coverScale } from './image.js';
import { WGSL_COVER, WGSL_NOISE, WGSL_OKLAB } from './wgsl.js';

export { glowUniform, tileGrid } from './mosaic-reveal.js';

/** What the shader reads, as `u.name`. */
const UNIFORMS = {
	oldScale: 'vec2f', // how the picture going is cropped to cover (`coverScale`)
	newScale: 'vec2f', // and the one coming in
	progress: 'f32', // how far through the change, 0–1
	mode: 'f32', // `transition` (`MODES`)
	dir: 'f32', // which way it goes, 1 or -1
	grid: 'vec2f', // tiles across and down (`tileGrid`)
	px: 'f32', // device pixels to a CSS pixel
	seed: 'f32', // what this change's chances are taken from
	ground: 'vec3f', // `background`, sRGB
	glow: 'array<vec3f, 2>', // the dissolve's edge, outer colour and core, Oklab (`glowUniform`)
};

/** The fragment shader: the change at its progress, in whichever of the four ways. */
const SHADER = `
// The pictures are read through tiles, streaks and blocks, and each only
// where it shows, its mipmap picked from how the reading moves between
// neighbouring pixels: WGSL refuses that unless told it is meant.
diagnostic(off, derivative_uniformity);
${WGSL_NOISE}
${WGSL_OKLAB}
${WGSL_COVER}

const PI = 3.14159265;

// A picture at a 0–1 box coordinate (y up), cropped to cover the box.
fn pic(t: texture_2d<f32>, s: sampler, scale: vec2f, uv: vec2f) -> vec3f {
	let c = coverUv(uv, scale);
	return textureSample(t, s, vec2f(c.x, 1.0 - c.y)).rgb;
}
fn was(uv: vec2f) -> vec3f { return pic(oldPic, oldPicSampler, u.oldScale, uv); }
fn next(uv: vec2f) -> vec3f { return pic(newPic, newPicSampler, u.newScale, uv); }

// Tiles flipping over in a wave from one corner: the old picture on their
// fronts, the new on their backs, each lifting off the ground as it turns.
fn tiles(uv: vec2f, p: f32) -> vec3f {
	let g = uv * u.grid;
	let cell = floor(g);
	let local = fract(g) - 0.5;
	var d = (cell.x + u.grid.y - 1.0 - cell.y) / max(u.grid.x + u.grid.y - 2.0, 1.0);
	d = select(1.0 - d, d, u.dir > 0.0);
	d = d * 0.8 + hash(cell + u.seed) * 0.2;
	var lp = clamp((p - d * 0.58) / 0.42, 0.0, 1.0);
	if (lp <= 0.0) { return was(uv); }
	if (lp >= 1.0) { return next(uv); }
	lp = select(1.0 - pow(-2.0 * lp + 2.0, 3.0) * 0.5, 4.0 * lp * lp * lp, lp < 0.5);
	let a = lp * PI;
	let c = cos(a);
	let s = sin(a);
	// Turning about its vertical axis, in perspective: the near edge grows.
	let lift = 1.0 - 0.14 * s;
	let q = local / lift;
	let den = c + q.x * s * 0.36;
	let xs = q.x / den;
	let ys = q.y * (1.0 - xs * s * 0.36);
	let px = u.grid.y / u.res.y / lift;
	var cover = select(clamp(min((0.5 - abs(xs)) * abs(den), 0.5 - abs(ys)) / px, 0.0, 1.0), 0.0, abs(den) < 1e-4);
	// Barely lifted, a tile still fills its cell: no seam round it.
	cover = mix(1.0, cover, smoothstep(0.0, 0.3, s));
	let centre = (cell + 0.5) / u.grid;
	let ground = u.ground * (0.85 + 0.15 * s) + 0.12 * mix(was(centre), next(centre), lp);
	if (cover <= 0.0) { return ground; }
	let front = c > 0.0;
	let at = (cell + 0.5 + vec2f(select(-xs, xs, front), ys)) / u.grid;
	var col: vec3f;
	if (front) { col = was(at); } else { col = next(at); }
	let n = select(vec3f(s, 0.0, -c), vec3f(-s, 0.0, c), front);
	let shade = mix(0.5, 1.0, abs(c));
	let glint = pow(max(dot(n, normalize(vec3f(-0.55, 0.3, 1.0))), 0.0), 16.0) * s * 0.4;
	return mix(ground, col * shade + glint, cover);
}

// Puts two taps in order, the darker (its lightness is w) first.
fn order(a: ptr<function, vec4f>, b: ptr<function, vec4f>) {
	if ((*a).w > (*b).w) {
		let t = *a;
		*a = *b;
		*b = t;
	}
}
// Off the top or bottom, a melt reads the picture mirrored rather than smearing its edge.
fn mirrorY(uv: vec2f) -> vec2f {
	return vec2f(uv.x, 1.0 - abs(1.0 - abs(uv.y)));
}
fn tap(t: texture_2d<f32>, s: sampler, scale: vec2f, uv: vec2f) -> vec4f {
	let c = pic(t, s, scale, mirrorY(uv));
	return vec4f(c, dot(c, vec3f(0.2126, 0.7152, 0.0722)));
}
// Six taps down a span of a column, sorted dark to light, and the colour
// at t (0 at the span's foot, 1 at its head) along the sorted run.
fn sortedRun(t: texture_2d<f32>, s: sampler, scale: vec2f, x: f32, foot: f32, len: f32, at: f32) -> vec3f {
	let k = len / u.res.y;
	let y = foot / u.res.y;
	var s0 = tap(t, s, scale, vec2f(x, y + k * 0.0833));
	var s1 = tap(t, s, scale, vec2f(x, y + k * 0.25));
	var s2 = tap(t, s, scale, vec2f(x, y + k * 0.4167));
	var s3 = tap(t, s, scale, vec2f(x, y + k * 0.5833));
	var s4 = tap(t, s, scale, vec2f(x, y + k * 0.75));
	var s5 = tap(t, s, scale, vec2f(x, y + k * 0.9167));
	order(&s0, &s5); order(&s1, &s3); order(&s2, &s4); order(&s1, &s2); order(&s3, &s4); order(&s0, &s3);
	order(&s2, &s5); order(&s0, &s1); order(&s2, &s3); order(&s4, &s5); order(&s1, &s2); order(&s3, &s4);
	let i = clamp(at, 0.0, 1.0) * 5.0;
	var c = mix(s0.rgb, s1.rgb, clamp(i, 0.0, 1.0));
	c = mix(c, s2.rgb, clamp(i - 1.0, 0.0, 1.0));
	c = mix(c, s3.rgb, clamp(i - 2.0, 0.0, 1.0));
	c = mix(c, s4.rgb, clamp(i - 3.0, 0.0, 1.0));
	return mix(c, s5.rgb, clamp(i - 4.0, 0.0, 1.0));
}

// One picture melted into sorted streaks: its columns slide down and break
// into spans whose colours run dark to light. melted 0 is the picture.
fn melt(t: texture_2d<f32>, s: sampler, scale: vec2f, frag: vec2f, melted: f32, fall: f32) -> vec3f {
	let w = 2.0 * u.px;
	let col = floor(frag.x / w);
	let x = (col + 0.5) * w / u.res.x;
	// Neighbouring columns move together in bands, each a little its own way,
	// so the spans line up into runs with ragged ends.
	let band = noise(vec2f(col * 0.035, u.seed));
	let grain = hash(vec2f(col, u.seed));
	let y = frag.y + fall * melted * melted * u.res.y * 0.3 * (0.25 + 0.75 * band) * u.dir;
	let len = max(1.0, melted * u.res.y * (0.1 + 0.45 * band) * (0.85 + 0.3 * grain));
	let off = (noise(vec2f(col * 0.02, u.seed + 5.0)) + 0.1 * grain) * len;
	let foot = floor((y + off) / len) * len - off;
	let sorted = sortedRun(t, s, scale, x, foot, len, (y - foot) / len);
	let plain = pic(t, s, scale, mirrorY(vec2f(frag.x, y) / u.res));
	return mix(plain, sorted, smoothstep(0.0, 0.2, melted));
}

// Each column melts until its own moment, turns to the next picture's
// streaks, and those settle.
fn pixelSort(frag: vec2f, p: f32) -> vec3f {
	let w = 2.0 * u.px;
	let col = floor(frag.x / w);
	let turn = 0.5 + (noise(vec2f(col * 0.06, u.seed + 3.0)) - 0.5) * 0.36;
	var e = select((1.0 - p) / (1.0 - turn), p / turn, p < turn);
	e = e * e * (3.0 - 2.0 * e);
	if (p < turn) { return melt(oldPic, oldPicSampler, u.oldScale, frag, e, 1.0); }
	return melt(newPic, newPicSampler, u.newScale, frag, e, -1.0);
}

// Blocks that coarsen in steps to the tile grid and refine again, the
// coarsest blocks turning to the next picture one by one at the peak.
fn pixelate(pixel: vec2f, p: f32) -> vec3f {
	var m = 1.0 - abs(2.0 * p - 1.0);
	m = m * m * (3.0 - 2.0 * m);
	let steps = floor(log2(max(max(u.res.x, u.res.y) / max(u.grid.x, u.grid.y), 2.0)) + 0.5);
	let coarsest = exp2(steps);
	let block = exp2(floor(m * steps + 0.5));
	let frag = pixel - u.res * 0.5;
	let at = ((floor(frag / block) + 0.5) * block + u.res * 0.5) / u.res;
	let turn = 0.5 + (hash(floor(frag / coarsest) + u.seed) - 0.5) * 0.22;
	if (p < turn) { return was(at); }
	return next(at);
}

// The new picture eating through the old along noise, the old scorching
// just ahead of a glowing edge.
fn dissolve(uv: vec2f, p: f32) -> vec3f {
	let a = vec2f(uv.x * u.res.x / u.res.y, uv.y);
	var n = fbm(a * 2.2 + u.seed) * 0.82 + noise(a * 26.0 - u.seed) * 0.18;
	n = (n - 0.3) / 0.4;
	let w = 0.05;
	let t = mix(-0.5, 1.5, p);
	let d = n - t;
	let fresh = 1.0 - smoothstep(-0.004, 0.004, d);
	let old = was(uv) * mix(1.0, 0.18, 1.0 - smoothstep(0.0, 2.5 * w, d));
	let col = mix(old, next(uv), fresh);
	let g = select(exp(d / w * 9.0), exp(-d / w * 2.6), d > 0.0);
	let glow = fromOklab(mix(u.glow[0], u.glow[1], smoothstep(0.35, 1.0, g)));
	return col + glow * g * 1.6;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let frag = vec2f(pos.x, u.res.y - pos.y);
	let uv = frag / u.res;
	let p = u.progress;
	var col: vec3f;
	if (p <= 0.0) { col = was(uv); }
	else if (p >= 1.0) { col = next(uv); }
	else if (u.mode < 0.5) { col = tiles(uv, p); }
	else if (u.mode < 1.5) { col = pixelSort(frag, p); }
	else if (u.mode < 2.5) { col = pixelate(frag, p); }
	else { col = dissolve(uv, p); }
	return vec4f(col, 1.0);
}
`;

/** @typedef {import('./gpu-texture.js').Picture} Picture */

/**
 * Starts a mosaic slideshow on an element: its `img[data-slide]` pictures,
 * a canvas laid over them, and the `[data-slide-dot]` and `[data-slide-live]` parts
 * slideshow.js runs.
 *
 * @param {HTMLElement} el The element.
 * @param {import('./mosaic-reveal.js').MosaicRevealConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function mosaicReveal(el, config) {
	if (el.querySelectorAll('img[data-slide]').length < 2) return () => {};
	const show = /** @type {ReturnType<typeof mosaicShow<Picture>>} */ (mosaicShow(el, config));
	// With reduced motion the images do it all: no canvas, no device.
	if (prefersReducedMotion()) {
		el.querySelector('canvas')?.remove();
		show.paint(null);
		return show.stop;
	}
	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { oldPic: 'linear', newPic: 'linear' },
		alpha: false,
		still: true,
		setup({ gpu, canvas, set, bind, keep }) {
			set({ mode: MODES[config.transition ?? MOSAIC_DEFAULTS.transition] ?? 0, ground: parseColor(config.background ?? MOSAIC_DEFAULTS.background) });
			// what a frame drawn before the first picture is there reads: an empty one, at rest
			const none = keep(gpuBytes(gpu));
			bind({ oldPic: none.view, newPic: none.view });
			set({ progress: 0, dir: 1, seed: 0, glow: [0, 0, 0, 0, 0, 0], oldScale: [1, 1], newScale: [1, 1], grid: [1, 1], px: 1 });
			show.paint({
				load: (img) => gpuImage(gpu, img, { mipmap: true }),
				free: (picture) => picture.destroy(),
				redraw: () => stage?.redraw(),
				retire() {
					stop();
					canvas.remove();
				},
			});
			return () => show.paint(null);
		},
		frame({ set, bind, canvas, ratio }) {
			const change = show.change();
			if (!change) return;
			const { from, to, fromAspect, toAspect, progress, dir, seed, glow } = change;
			const box = canvas.width / canvas.height;
			bind({ oldPic: from.view, newPic: to.view });
			set({ progress, dir, seed, glow, oldScale: coverScale(fromAspect, box), newScale: coverScale(toAspect, box), grid: tileGrid(config.tiles ?? MOSAIC_DEFAULTS.tiles, box), px: ratio });
		},
		giveUp: () => show.paint(null),
	});
	return () => {
		show.stop();
		stop();
	};
}
