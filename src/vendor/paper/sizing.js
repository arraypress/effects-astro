/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * What Paper's vertex shader does, in JavaScript: a translation changed by this package
 * (@arraypress/effects-astro), under the Apache License 2.0 (LICENSE and NOTICE in this folder).
 */

/**
 * Where a graphic sits on its canvas. Paper's shaders work in five sets of coordinates, each from the same settings
 * (`fit`, `scale`, `rotation`, an offset, an origin and a world size):
 *
 * - `objectUV`: a square box for one shape, 0 at its centre, 1 across it, y up.
 * - `responsiveUV`: the same for a box of the canvas's (or the world's) own proportions.
 * - `patternUV`: a pattern's, in hundredths of a CSS pixel, y up: a bigger canvas shows more of it.
 * - `ditherUV`: the pattern's again, but measured from a square box where the world has no size of its own.
 * - `imageUV`: a picture's, 0–1 from its top left, y down.
 *
 * All five are a pixel's place moved, turned and scaled, the same for every pixel, so each is a matrix worked out here
 * once a size and a shader has only to multiply: `u.objectUV * vec3f(pos.xy, 1.)`. Its first two columns are how far
 * the coordinate goes from one pixel to the next across, and down.
 *
 * @typedef {[number, number]} Pair
 *
 * @typedef {object} SizingSettings Paper's sizing settings, as numbers.
 * @property {number} fit How the box is fitted to the canvas: 0 as it is, 1 inside it (contain), 2 covering it.
 * @property {number} scale How large the graphic is drawn; 1 is its own size.
 * @property {number} rotation Its turn, degrees.
 * @property {number} offsetX How far it is moved across, in boxes.
 * @property {number} offsetY How far it is moved down, in boxes.
 * @property {number} originX Which point of the canvas it is placed from, 0 (left) to 1.
 * @property {number} originY The same down it, 0 (top) to 1.
 * @property {number} worldWidth The box's width before it is fitted, CSS pixels; 0 for the canvas's.
 * @property {number} worldHeight Its height; 0 for the canvas's.
 *
 * @typedef {object} Sizing What the shaders read.
 * @property {Pair[]} objectUV The object's coordinates, as a `mat3x2f`.
 * @property {Pair} objectBoxSize The object's box, canvas pixels.
 * @property {Pair[]} responsiveUV The responsive box's coordinates.
 * @property {Pair} responsiveBoxGivenSize The responsive box before it is fitted, canvas pixels.
 * @property {Pair[]} patternUV The pattern's coordinates.
 * @property {Pair} patternBoxSize The pattern's box, canvas pixels.
 * @property {Pair[]} ditherUV The pattern's coordinates from the squarer box, as the dithering shader takes them.
 * @property {Pair[]} imageUV The picture's coordinates.
 */

/**
 * Works out the coordinates for a canvas.
 *
 * @param {SizingSettings} settings The sizing settings.
 * @param {{ width: number, height: number, pixelRatio: number, imageAspectRatio: number }} canvas The canvas's size in its own pixels, how
 *   many of them there are to a CSS pixel, and the picture's width over its height (1 without one).
 * @returns {Sizing} The matrices and the boxes.
 */
export function paperSizing(settings, { width, height, pixelRatio, imageAspectRatio }) {
	const { fit, scale, rotation, offsetX, offsetY, originX, originY, worldWidth, worldHeight } = settings;
	const boxOrigin = [0.5 - originX, originY - 0.5];
	const graphicOffset = [-offsetX, offsetY];
	const cos = Math.cos((rotation * Math.PI) / 180);
	const sin = Math.sin((rotation * Math.PI) / 180);
	/** A box before it is fitted: the world's size, or the canvas's where it has none. */
	const given = /** @type {Pair} */ ([worldWidth === 0 ? width : Math.max(worldWidth, 1) * pixelRatio, worldHeight === 0 ? height : Math.max(worldHeight, 1) * pixelRatio]);

	/**
	 * A box of some proportions, fitted to the canvas.
	 *
	 * @param {number} ratio Its width over its height.
	 * @returns {{ size: Pair, noFit: number }} Its size, and its width had it not been fitted.
	 */
	const boxOf = (ratio) => {
		const noFit = ratio * Math.min(given[0] / ratio, given[1]);
		let across = noFit;
		if (fit === 1) across = ratio * Math.min(width / ratio, height);
		else if (fit === 2) across = ratio * Math.max(width / ratio, height);
		return { size: [across, across / ratio], noFit };
	};

	/**
	 * The matrix that takes a pixel's place, from the canvas's top left, where a rule takes its centred one. The rule
	 * is worked out at three corners, as a vertex shader's is, and is straight in between.
	 *
	 * @param {(x: number, y: number) => Pair} rule From -0.5 to 0.5 across the canvas, and up it, to the coordinate.
	 * @returns {Pair[]} The matrix's columns.
	 */
	const matrix = (rule) => {
		const [x, y] = rule(-0.5, 0.5);
		const [rightX, rightY] = rule(0.5, 0.5);
		const [downX, downY] = rule(-0.5, -0.5);
		return [[(rightX - x) / width, (rightY - y) / width], [(downX - x) / height, (downY - y) / height], [x, y]];
	};

	/**
	 * Turns a point by the rotation, in a box of some proportions.
	 *
	 * @param {number} x Across.
	 * @param {number} y Up.
	 * @param {number} ratio The box's width over its height.
	 * @returns {Pair} The point.
	 */
	const turned = (x, y, ratio) => [(cos * x * ratio - sin * y) / ratio, sin * x * ratio + cos * y];

	/**
	 * A point of the canvas in a box laid on it.
	 *
	 * @param {number} x Across, -0.5 to 0.5.
	 * @param {number} y Up, -0.5 to 0.5.
	 * @param {Pair} size The box's size, canvas pixels.
	 * @returns {Pair} The point: 0 at the box's centre, 1 across it.
	 */
	const inBox = (x, y, size) => {
		const boxScale = [width / size[0], height / size[1]];
		return turned(
			(x * boxScale[0] + boxOrigin[0] * (boxScale[0] - 1) + graphicOffset[0]) / scale,
			(y * boxScale[1] + boxOrigin[1] * (boxScale[1] - 1) + graphicOffset[1]) / scale,
			size[0] / size[1],
		);
	};

	const object = boxOf(1);
	const responsive = boxOf(given[0] / given[1]);
	// a picture's box takes its size from the picture alone: with no fit it is ten pixels wide, whatever the world is
	const imageWidth = fit === 1 || fit === 2 ? boxOf(imageAspectRatio).size[0] : 10;
	/** @type {Pair} */
	const image = [imageWidth, imageWidth / imageAspectRatio];

	/**
	 * A point of the canvas in the pattern: measured in CSS pixels, and moved so that it grows from the origin.
	 *
	 * @param {number} x Across, -0.5 to 0.5.
	 * @param {number} y Up, -0.5 to 0.5.
	 * @param {{ size: Pair, noFit: number }} box The pattern's box.
	 * @returns {Pair} The point.
	 */
	const inPattern = (x, y, { size, noFit }) => {
		const boxScale = [width / size[0], height / size[1]];
		const zoom = (fit > 0 ? noFit / size[0] : 1) / pixelRatio / scale;
		const moved = [x, y].map((v, i) => (v + graphicOffset[i] / boxScale[i] + boxOrigin[i] - boxOrigin[i] / boxScale[i]) * [width, height][i] * zoom);
		const [px, py] = turned(moved[0], moved[1], 1);
		// in hundredths, so a wide canvas's numbers keep their precision
		return [(px + boxOrigin[0] / boxScale[0] - boxOrigin[0]) * 0.01, (py + boxOrigin[1] / boxScale[1] - boxOrigin[1]) * 0.01];
	};
	const dither = boxOf(Math.max(worldWidth, 1) / Math.max(worldHeight, 1));

	return {
		objectUV: matrix((x, y) => inBox(x, y, object.size)),
		objectBoxSize: object.size,
		responsiveUV: matrix((x, y) => inBox(x, y, responsive.size)),
		responsiveBoxGivenSize: given,
		patternUV: matrix((x, y) => inPattern(x, y, responsive)),
		patternBoxSize: responsive.size,
		ditherUV: matrix((x, y) => inPattern(x, y, dither)),
		imageUV: matrix((x, y) => {
			const [u, v] = inBox(x, y, image);
			return [u + 0.5, 0.5 - v];
		}),
	};
}
