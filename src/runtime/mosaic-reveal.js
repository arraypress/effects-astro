/**
 * @module @arraypress/effects-astro/mosaic-reveal
 *
 * A slideshow whose pictures change through a GPU transition: a grid of
 * tiles flipping over in a diagonal wave, the picture melting into sorted
 * streaks that settle as the next, blocks coarsening and refining into the
 * next, or a noise dissolve with a glowing, scorching edge. One fragment
 * shader with the two pictures as textures and the change's progress.
 *
 * The pictures are real `<img>` elements, so they are read out, shown
 * without WebGPU, and shown before the canvas has drawn: the canvas lies
 * over them once it has. With prefers-reduced-motion, or without WebGPU,
 * the images change with a short crossfade (or at once) instead.
 *
 * It sleeps between changes: the canvas is drawn only while one runs and
 * after a resize. When to change (the timer, keys, swipes, dots) is
 * src/runtime/slideshow.js.
 */

import { createStage } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { parseColor, toOklab } from './color.js';
import { prefersReducedMotion } from './device.js';
import { coverScale, loadImage } from './image.js';
import { WGSL_COVER, WGSL_NOISE, WGSL_OKLAB } from './wgsl.js';
import { animate, frameNow } from './loop.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { slideshow, wrap } from './slideshow.js';

/**
 * @typedef {'tiles' | 'pixel-sort' | 'pixelate' | 'dissolve'} MosaicTransition
 */

/**
 * @typedef {object} MosaicRevealConfig
 * @property {MosaicTransition} [transition='tiles'] How one picture becomes the next.
 * @property {number} [interval=5] Seconds each picture stays.
 * @property {number} [duration=1.6] Seconds a change takes.
 * @property {number} [tiles=9] Tiles across the longer side; also the coarsest blocks for `pixelate`.
 * @property {boolean} [autoplay=true] Move on by itself.
 * @property {string[]} [colors] The dissolve's glowing edge: its outer colour, then its core (default amber, cream).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`.
 * @property {string} [background='#0c0b0a'] What shows between the tiles as they flip.
 * @property {'fade' | 'swap'} [reducedMotion='fade'] With prefers-reduced-motion: a short crossfade, or a swap at once.
 */

/** The settings when none are given, the glow's colours aside. */
const MOSAIC_DEFAULTS = Object.freeze({ transition: 'tiles', interval: 5, duration: 1.6, tiles: 9, autoplay: true, background: '#0c0b0a', reducedMotion: 'fade' });

/** The shader's number for each transition. */
const MODES = { tiles: 0, 'pixel-sort': 1, pixelate: 2, dissolve: 3 };

/** The default glow: amber round a cream core. */
const COLORS = ['#ff6a1a', '#ffe2b0'];

/** How long a calm crossfade takes, ms. */
const FADE = 450;

/**
 * The tile grid for a box: `tiles` across its longer side and as many
 * along the shorter as keeps them square, at least one.
 *
 * @param {number} tiles Tiles across the longer side.
 * @param {number} aspect The box's width over its height.
 * @returns {[number, number]} Tiles across and down.
 */
export function tileGrid(tiles, aspect) {
	const n = Math.max(1, Math.round(tiles));
	return aspect >= 1 ? [n, Math.max(1, Math.round(n / aspect))] : [Math.max(1, Math.round(n * aspect)), n];
}

/**
 * The dissolve's glow as the shader takes it: its outer colour and its core,
 * in Oklab, so the shader blends them there. One colour serves as both.
 *
 * @param {string[]} colors The outer colour, then the core.
 * @returns {Float32Array} Six channels.
 */
export function glowUniform(colors) {
	return new Float32Array([colors[0], colors[1] ?? colors[0]].flatMap((c) => toOklab(parseColor(c))));
}

/**
 * What draws a change: the pictures on the GPU, and the canvas.
 *
 * @template P What it keeps a picture as.
 * @typedef {object} Painter
 * @property {(img: HTMLImageElement) => P | Promise<P>} load Puts a picture on the GPU.
 * @property {(picture: P) => void} free Lets go of one.
 * @property {() => void} redraw Draws what `change()` gives now.
 * @property {() => void} retire Puts the canvas away for good.
 */

/**
 * What there is to draw at a moment: a change part way, or the picture on
 * show (as both `from` and `to`, at progress 0).
 *
 * @template P
 * @typedef {object} Change
 * @property {P} from The picture going.
 * @property {P} to The picture coming in.
 * @property {number} fromAspect The first's width over its height.
 * @property {number} toAspect The second's.
 * @property {number} progress How far through, 0–1.
 * @property {1 | -1} dir Which way it goes.
 * @property {number} seed What this change's chances are taken from.
 * @property {Float32Array} glow The dissolve's glow (`glowUniform`).
 */

/**
 * The slideshow behind the effect: which picture is on show, its `<img>`
 * elements, the pictures on the GPU and how far a change has got. Whatever
 * draws the changes is handed to it with `paint`; until then, and again
 * whenever there is nothing to draw with, the image elements crossfade.
 *
 * @template P What the painter keeps a picture as.
 * @param {HTMLElement} el The element, with at least two `img[data-slide]`.
 * @param {MosaicRevealConfig} config The settings.
 * @returns {{ paint: (next: Painter<P> | null) => void, change: () => Change<P> | null, stop: () => void }}
 *   `paint` hands over what draws, or null when it has gone; `change` is what to draw now (null: nothing yet); `stop`
 *   ends it all.
 */
function mosaicShow(el, config) {
	const slides = /** @type {HTMLImageElement[]} */ ([...el.querySelectorAll('img[data-slide]')]);
	const duration = Math.max(0.1, config.duration ?? MOSAIC_DEFAULTS.duration) * 1000;
	/** How long the image elements' own crossfade takes, ms; 0 swaps them. */
	const calm = prefersReducedMotion() && config.reducedMotion === 'swap' ? 0 : FADE;
	let glow = glowUniform(pickColors(config, COLORS, (palette) => [palette.colors[0], palette.glint]));
	/** The picture on show, or coming in. */
	let current = 0;
	let stopped = false;
	/** What draws the changes; null while the image elements do it. */
	/** @type {Painter<P> | null} */
	let painter = null;
	/** @typedef {{ picture: P, aspect: number }} Loaded */
	/** The pictures on the GPU or on their way there, by slide: `ready` gives each once it is there (null: it could not be loaded). */
	/** @type {Map<number, { ready: Promise<Loaded | null>, loaded: Loaded | null }>} */
	const pictures = new Map();
	/** The picture the canvas shows between changes; null while the canvas does not cover the images. */
	/** @type {Loaded | null} */
	let shown = null;
	/** The change being drawn. */
	/** @type {{ from: Loaded, to: Loaded, dir: 1 | -1, start: number, seed: number, done: () => void } | null} */
	let run = null;

	/**
	 * Shows one image element, laid over any other left showing, and hides
	 * the rest from sight and from assistive technology.
	 *
	 * @param {number} i The slide.
	 * @param {number} [keep] A slide to leave showing beneath it.
	 */
	const present = (i, keep = -1) => {
		slides.forEach((img, k) => {
			img.hidden = k !== i && k !== keep;
			img.classList.toggle('is-front', k === i);
		});
	};

	/**
	 * Loads an image element's picture ahead of time, for a crossfade.
	 *
	 * @param {number} i The slide.
	 */
	const warm = (i) => {
		loadImage(slides[wrap(i, slides.length)].src).catch(() => {});
	};

	/**
	 * A change made with the image elements alone: a crossfade, or a swap.
	 *
	 * @param {number} to The slide coming in.
	 * @param {number} from The slide going.
	 * @param {1 | -1} dir Which way it went.
	 * @returns {Promise<void>} Settles when it is done.
	 */
	const crossfade = async (to, from, dir) => {
		current = to;
		warm(to + dir);
		const img = slides[to];
		present(to, from);
		await img.decode().catch(() => {});
		if (calm > 0 && !stopped) await img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: calm, easing: 'ease' }).finished.catch(() => {});
		if (!stopped && current === to) present(to);
	};

	/**
	 * A slide's picture on the GPU, loaded once and kept until it is let go of.
	 *
	 * @param {number} i The slide.
	 * @returns {Promise<Loaded | null>} The picture, or null when it cannot be loaded or is no longer wanted.
	 */
	const picture = (i) => {
		const by = painter;
		if (!by) return Promise.resolve(null);
		const k = wrap(i, slides.length);
		const there = pictures.get(k);
		if (there) return there.ready;
		/** @type {{ ready: Promise<Loaded | null>, loaded: Loaded | null }} */
		const held = { ready: Promise.resolve(null), loaded: null };
		held.ready = loadImage(slides[k].src)
			.then(async (img) => {
				if (pictures.get(k) !== held) return null;
				const made = await by.load(img);
				// let go of while it was on its way
				if (pictures.get(k) !== held) {
					by.free(made);
					return null;
				}
				held.loaded = { picture: made, aspect: img.naturalWidth / img.naturalHeight };
				return held.loaded;
			})
			.catch(() => null);
		pictures.set(k, held);
		return held.ready;
	};

	/**
	 * Lets go of the pictures but for some; one still on its way goes when it arrives.
	 *
	 * @param {Set<number>} [keep] The slides to keep (default none).
	 */
	const letGo = (keep = new Set()) => {
		for (const [k, { loaded }] of pictures) {
			if (keep.has(k)) continue;
			pictures.delete(k);
			if (loaded) painter?.free(loaded.picture);
		}
	};

	/**
	 * Lays the canvas over the images once the picture on show is on the
	 * GPU (a change made before then is a crossfade, and tries again).
	 */
	const reveal = () => {
		const i = current;
		const by = painter;
		picture(i).then((first) => {
			if (!first || stopped || painter !== by || current !== i || shown) return;
			shown = first;
			by?.redraw();
			el.classList.add('is-drawn');
			picture(i + 1);
		});
	};

	/**
	 * Takes on what draws the changes, or does without it.
	 *
	 * @param {Painter<P> | null} next It, or null when it has gone: the image elements show again, and a change part way ends.
	 */
	const paint = (next) => {
		letGo();
		painter = next;
		shown = null;
		el.classList.remove('is-drawn');
		const cut = run;
		run = null;
		cut?.done();
		if (stopped) return;
		if (next) reveal();
		else warm(current + 1);
	};

	/**
	 * A change drawn on the GPU, once both pictures are there. One that
	 * cannot be loaded ends the drawing: the images crossfade from then on.
	 *
	 * @param {number} to The slide coming in.
	 * @param {number} from The slide going.
	 * @param {1 | -1} dir Which way it went.
	 * @returns {Promise<void>} Settles when it is done.
	 */
	const transition = async (to, from, dir) => {
		const by = painter;
		current = to;
		present(to);
		const [a, b] = await Promise.all([picture(from), picture(to)]);
		if (stopped) return;
		if (painter !== by || !a || !b) {
			if (painter === by) {
				paint(null);
				by?.retire();
			}
			return crossfade(to, from, dir);
		}
		picture(to + dir);
		await new Promise((done) => {
			run = { from: a, to: b, dir, start: frameNow(), seed: Math.random() * 100, done: () => done(undefined) };
		});
		if (painter !== by) return;
		// a long gallery keeps three on the GPU: the one on show, the next and the one before
		letGo(new Set([current, wrap(current + 1, slides.length), wrap(current - 1, slides.length)]));
	};

	/** Draws the change while one runs, and finishes it at the end. */
	const frame = () => {
		if (!run) return;
		painter?.redraw();
		if (!run || frameNow() - run.start < duration) return;
		const { to, done } = run;
		// at once, not when the change is told of it: a frame drawn in between would show the old picture
		shown = to;
		run = null;
		done();
	};

	const stopFrames = animate(el, frame);
	const show = slideshow(el, {
		count: slides.length,
		interval: config.interval ?? MOSAIC_DEFAULTS.interval,
		autoplay: config.autoplay ?? MOSAIC_DEFAULTS.autoplay,
		describe: (i) => slides[i].alt,
		show(to, from, dir) {
			if (shown) return transition(to, from, dir);
			const done = crossfade(to, from, dir);
			reveal();
			return done;
		},
	});
	const unwatch = watchColors(el, (next) => {
		glow = glowUniform(next.glint ? [next.colors[0], next.glint] : next.colors);
	});

	return {
		paint,
		change() {
			const from = run?.from ?? shown;
			const to = run?.to ?? shown;
			if (!from || !to) return null;
			return {
				from: from.picture,
				to: to.picture,
				fromAspect: from.aspect,
				toAspect: to.aspect,
				progress: run ? Math.min(1, (frameNow() - run.start) / duration) : 0,
				dir: run?.dir ?? 1,
				seed: run?.seed ?? 0,
				glow,
			};
		},
		stop() {
			stopped = true;
			show.stop();
			stopFrames();
			unwatch();
			paint(null);
		},
	};
}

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

/** @typedef {import('./texture.js').Picture} Picture */

/**
 * Starts a mosaic slideshow on an element: its `img[data-slide]` pictures,
 * a canvas laid over them, and the `[data-slide-dot]` and `[data-slide-live]` parts
 * slideshow.js runs.
 *
 * @param {HTMLElement} el The element.
 * @param {MosaicRevealConfig} config The settings.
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
	const { stage, stop } = createStage(el, {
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
