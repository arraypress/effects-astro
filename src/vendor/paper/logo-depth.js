/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * How Paper's gem smoke and liquid metal shaders prepare a logo, changed by this package (@arraypress/effects-astro)
 * into one function for both, under the Apache License 2.0 (LICENSE and NOTICE in this folder).
 */

/** The logo's shorter side while its depth is worked out, px; the depth is then drawn back up to the logo's size. */
const SOLVED = 512;

/** An SVG's longer side, px: it has no size of its own to keep to, and this keeps its edge sharp. */
const SVG_SIZE = 4096;

/** How fast the depth rises from the edge. Only its shape matters: it is scaled to 0–1 at the end. */
const RISE = 0.01;

/** How far each pass overshoots, which settles the depth in far fewer of them (successive over-relaxation). */
const OVERSHOOT = 1.9;

/**
 * Whether a picture is an SVG.
 *
 * @param {string} src Its URL.
 * @returns {Promise<boolean>} True when it is one.
 */
async function isSvg(src) {
	if (src.startsWith('blob:')) return (await fetch(src)).headers.get('Content-Type') === 'image/svg+xml';
	return src.endsWith('.svg') || src.startsWith('data:image/svg+xml');
}

/**
 * A picture drawn at a size, on a canvas of its own.
 *
 * @param {CanvasImageSource} picture The picture.
 * @param {number} width The canvas's width, px.
 * @param {number} height Its height, px.
 * @param {number} [padding=0] The empty border round the picture, a share of each side.
 * @returns {CanvasRenderingContext2D} The canvas's context.
 */
function drawnAt(picture, width, height, padding = 0) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	const [x, y] = [Math.ceil(width * padding), Math.ceil(height * padding)];
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(picture, x, y, width - 2 * x, height - 2 * y);
	return ctx;
}

/**
 * The pixels inside a shape that touch neither its edge nor the picture's, each with the four beside it.
 *
 * @param {Uint8Array} shape 1 where the shape is.
 * @param {number} width The picture's width, px.
 * @param {number} height Its height, px.
 * @returns {{ inside: number[], even: number[], odd: number[] }} Where they are, and the same in two lots, like a
 *   chessboard's squares: no pixel is beside another of its lot.
 */
function insideOf(shape, width, height) {
	/** @type {{ inside: number[], even: number[], odd: number[] }} */
	const found = { inside: [], even: [], odd: [] };
	for (let y = 1; y < height - 1; y++) {
		for (let x = 1; x < width - 1; x++) {
			const at = y * width + x;
			const [above, below] = [at - width, at + width];
			const whole = shape[at] && shape[at - 1] && shape[at + 1] && shape[above] && shape[below]
				&& shape[above - 1] && shape[above + 1] && shape[below - 1] && shape[below + 1];
			if (!whole) continue;
			found.inside.push(at);
			((x + y) % 2 ? found.odd : found.even).push(at);
		}
	}
	return found;
}

/**
 * How deep inside a shape each pixel is: 0 at its edge, rising smoothly to the middle of its widest part (Poisson's
 * equation, solved a chessboard's colour at a time).
 *
 * @param {Uint8Array} shape 1 where the shape is.
 * @param {number} width The picture's width, px.
 * @param {number} height Its height, px.
 * @param {{ passes: number, smoothing: number }} options How many passes it takes, and how many more smooth it after.
 * @returns {Float32Array} The depth at each pixel, 0–1: 1 everywhere in a shape too thin to have an inside.
 */
function depthOf(shape, width, height, { passes, smoothing }) {
	const { inside, even, odd } = insideOf(shape, width, height);
	const depth = new Float32Array(width * height);
	for (let pass = 0; pass < passes; pass++) {
		for (const lot of [even, odd]) {
			for (const at of lot) {
				const beside = depth[at + 1] + depth[at - 1] + depth[at - width] + depth[at + width];
				depth[at] = OVERSHOOT * ((RISE + beside) / 4) + (1 - OVERSHOOT) * depth[at];
			}
		}
	}
	const last = new Float32Array(depth.length);
	for (let pass = 0; pass < smoothing; pass++) {
		last.set(depth);
		for (const at of inside) {
			const beside = last[at + 1] + last[at - 1] + last[at - width] + last[at + width];
			depth[at] = (last[at] + beside / 4) * 0.5;
		}
	}
	let deepest = 0;
	for (const at of inside) deepest = Math.max(deepest, depth[at]);
	return deepest ? depth.map((d) => d / deepest) : depth.fill(1);
}

/**
 * A logo as gem smoke and liquid metal read it: red falls from 255 at the logo's edge to 0 at its deepest, and is 255
 * outside; green is how opaque the logo is. All of it is opaque, so nothing is lost on the way to the GPU.
 *
 * @param {HTMLImageElement} logo The logo, loaded: what is opaque in it is its shape.
 * @param {object} options How the shader takes it.
 * @param {number} options.passes How many passes the depth takes: more reach further into a wide shape.
 * @param {number} [options.smoothing=0] How many more smooth it after.
 * @param {number} [options.padding=0] The empty border round it, a share of each side.
 * @returns {Promise<HTMLCanvasElement>} The picture.
 */
export async function logoDepth(logo, { passes, smoothing = 0, padding = 0 }) {
	let { naturalWidth: width, naturalHeight: height } = logo;
	if (await isSvg(logo.src)) {
		const larger = SVG_SIZE / Math.max(width, height);
		[width, height] = [Math.floor(width * larger), Math.floor(height * larger)];
	}

	const smaller = SOLVED / Math.min(width, height);
	const [w, h] = [Math.round(width * smaller), Math.round(height * smaller)];
	const solved = drawnAt(logo, w, h, padding);
	const picture = solved.getImageData(0, 0, w, h);
	const shape = new Uint8Array(w * h);
	for (let at = 0; at < shape.length; at++) shape[at] = picture.data[at * 4 + 3] ? 1 : 0;
	const depth = depthOf(shape, w, h, { passes, smoothing });
	for (let at = 0; at < shape.length; at++) {
		picture.data.fill(shape[at] ? 255 * (1 - depth[at]) : 255, at * 4, at * 4 + 3);
		picture.data[at * 4 + 3] = shape[at] * 255;
	}
	solved.putImageData(picture, 0, 0);

	const ctx = drawnAt(solved.canvas, width, height);
	const out = ctx.getImageData(0, 0, width, height);
	const own = drawnAt(logo, width, height, padding).getImageData(0, 0, width, height).data;
	for (let at = 0; at < own.length; at += 4) {
		const alpha = own[at + 3];
		// at the edge the logo reaches a little past its depth, drawn smaller: there it counts as deep
		if (!alpha) out.data[at] = 255;
		else if (!out.data[at + 3]) out.data[at] = 0;
		out.data[at + 1] = alpha;
		out.data[at + 2] = 255;
		out.data[at + 3] = 255;
	}
	ctx.putImageData(out, 0, 0);
	return ctx.canvas;
}
