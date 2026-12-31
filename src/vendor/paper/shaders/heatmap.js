/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's heatmap shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, linearStep, proceduralHash21, blurEdge3x3, premultiply } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/** The logo's longer side in the picture, px. */
const LOGO_SIZE = 1000;

/** How far round each pixel the wide blur averages, the narrow one and the outline, px. */
const WIDE = 150;
const NARROW = 18;
const OUTLINE = 5;

/** The room round the logo, px, for the wide blur to fade out in. */
const ROOM = 375;

/**
 * One channel blurred: each pixel the mean of the square round it, as many times over as asked.
 *
 * @param {Uint8ClampedArray} grey The channel, a byte a pixel.
 * @param {number} width The picture's width, px.
 * @param {number} height Its height, px.
 * @param {number} radius How far the square reaches from the pixel, px.
 * @param {number} [times=1] How many times: three look like a Gaussian blur.
 * @returns {Uint8ClampedArray} It, blurred.
 */
function blurred(grey, width, height, radius, times = 1) {
	// each entry the sum of all that is above and to the left of it: any square's sum is then four reads
	const across = width + 1;
	const sums = new Uint32Array(across * (height + 1));
	const out = new Uint8ClampedArray(grey.length);
	for (let y = 0; y < height; y++) {
		let row = 0;
		for (let x = 0; x < width; x++) {
			row += grey[y * width + x];
			sums[(y + 1) * across + x + 1] = sums[y * across + x + 1] + row;
		}
	}
	for (let y = 0; y < height; y++) {
		const [top, bottom] = [Math.max(0, y - radius) * across, Math.min(height, y + radius + 1) * across];
		for (let x = 0; x < width; x++) {
			const [left, right] = [Math.max(0, x - radius), Math.min(width, x + radius + 1)];
			const sum = sums[bottom + right] - sums[bottom + left] - sums[top + right] + sums[top + left];
			out[y * width + x] = Math.round(sum / ((right - left) * ((bottom - top) / across)));
		}
	}
	return times > 1 ? blurred(out, width, height, radius, times - 1) : out;
}

/**
 * A logo as the shader reads it: its shape, whatever its colours, dark on light and blurred three ways, with room
 * round it for the glow.
 *
 * @param {HTMLImageElement} logo The logo, loaded: what is opaque in it is its shape.
 * @returns {HTMLCanvasElement} The picture.
 */
function logoHeat(logo) {
	const { naturalWidth, naturalHeight } = logo;
	const larger = LOGO_SIZE / Math.max(naturalWidth, naturalHeight);
	const canvas = document.createElement('canvas');
	const width = (canvas.width = Math.floor(naturalWidth * larger) + 2 * ROOM);
	const height = (canvas.height = Math.floor(naturalHeight * larger) + 2 * ROOM);
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
	ctx.drawImage(logo, ROOM, ROOM, width - 2 * ROOM, height - 2 * ROOM);

	const picture = ctx.getImageData(0, 0, width, height);
	const { data } = picture;
	const grey = new Uint8ClampedArray(width * height);
	for (let at = 0; at < grey.length; at++) grey[at] = 255 - data[at * 4 + 3];
	const channels = [blurred(grey, width, height, OUTLINE), blurred(grey, width, height, WIDE, 3), blurred(grey, width, height, NARROW, 3)];
	for (let at = 0; at < grey.length; at++) {
		channels.forEach((channel, i) => (data[at * 4 + i] = channel[at]));
		data[at * 4 + 3] = 255;
	}
	ctx.putImageData(picture, 0, 0);
	return canvas;
}

/**
 * Heatmap: a logo glowing as if warmth moved through it, in and round its shape.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const heatmap = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js). */
		imageUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The colours, from cold to hot, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** Which way the warmth moves, degrees. */
		angle: 'f32',
		/** How much grain there is in it, 0–1. */
		noise: 'f32',
		/** How strongly the shape glows inside and outside, 0–1, and its outline. */
		innerGlow: 'f32',
		outerGlow: 'f32',
		contour: 'f32',
	},
	/** The picture as its `prepare` leaves it: red the shape, green a wide blur of it, blue a narrow one. */
	textures: { image: 'linear' },
	prepare: logoHeat,
	shader: `
${declarePI}
${linearStep}
${proceduralHash21}
${blurEdge3x3('g')}
${premultiply}

fn getImgFrame(uv: vec2f, th: f32) -> f32 {
  var frame = 1.;
  frame *= smoothstep(0., th, uv.y);
  frame *= 1. - smoothstep(1. - th, 1., uv.y);
  frame *= smoothstep(0., th, uv.x);
  frame *= 1. - smoothstep(1. - th, 1., uv.x);
  return frame;
}

fn circle(uv: vec2f, c: vec2f, r: vec2f) -> f32 {
  return 1. - smoothstep(r[0], r[1], length(uv - c));
}

fn shadowShape(uv: vec2f, t: f32, contour: f32) -> f32 {
  var scaledUV = uv;

  // base shape trajectory
  let posY = mix(-1., 2., t);

  // scaleX when it's moving down
  scaledUV.y -= .5;
  let mainCircleScale = smoothstep(0., .8, posY) * lst(1.4, .9, posY);
  scaledUV *= vec2f(1., 1. + 1.5 * mainCircleScale);
  scaledUV.y += .5;

  // base shape
  let innerR = .4;
  let outerR = 1. - .3 * (smoothstep(.1, .2, t) * (1. - smoothstep(.2, .5, t)));
  var s = circle(scaledUV, vec2f(.5, posY - .2), vec2f(innerR, outerR));
  s = pow(s, 1.4);
  s *= 1.2;

  // flat gradient to take over the shadow shape
  {
    let above = posY - uv.y;
    let edge = 1.2;
    var topFlattener = lst(-.4, 0., above) * (1. - smoothstep(.0, edge, above));
    topFlattener = pow(topFlattener, 3.);
    let topFlattenerMixer = (1. - smoothstep(.0, .3, above));
    s = mix(topFlattener, s, topFlattenerMixer);
  }

  // apple right circle
  {
    let visibility = smoothstep(.6, .7, t) * (1. - smoothstep(.8, .9, t));
    let angle = -2. -t * TWO_PI;
    var rightCircle = circle(uv, vec2f(.95 - .2 * cos(angle), .4 - .1 * sin(angle)), vec2f(.15, .3));
    rightCircle *= visibility;
    s = mix(s, 0., rightCircle);
  }

  // apple top circle
  {
    var topCircle = circle(uv, vec2f(.5, .19), vec2f(.05, .25));
    topCircle += 2. * contour * circle(uv, vec2f(.5, .19), vec2f(.2, .5));
    let visibility = .55 * smoothstep(.2, .3, t) * (1. - smoothstep(.3, .45, t));
    topCircle *= visibility;
    s = mix(s, 0., topCircle);
  }

  var leafMask = circle(uv, vec2f(.53, .13), vec2f(.08, .19));
  leafMask = mix(leafMask, 0., 1. - smoothstep(.4, .54, uv.x));
  leafMask = mix(0., leafMask, smoothstep(.0, .2, uv.y));
  leafMask *= (smoothstep(.5, 1.1, posY) * (1. - smoothstep(1.3, 1.5, posY)));
  s += leafMask;

  // apple bottom circle
  {
    let visibility = smoothstep(.0, .4, t) * (1. - smoothstep(.6, .8, t));
    s = mix(s, 0., visibility * circle(uv, vec2f(.52, .92), vec2f(.09, .25)));
  }

  // random balls that are invisible if apple logo is selected
  {
    let along = smoothstep(.0, .6, t) * (1. - smoothstep(.6, 1., t));
    s = mix(s, .5, circle(uv, vec2f(.0, 1.2 - .5 * along), vec2f(.1, .3)));
    s = mix(s, .0, circle(uv, vec2f(1., .5 + .5 * along), vec2f(.1, .3)));

    let there = smoothstep(.3, .4, t) * (1. - smoothstep(.5, .7, t));
    let ball = circle(uv, vec2f(.95, .2 + .2 * there), vec2f(.07, .22));
    // twice, for a harder edge
    s = mix(s, 1., ball);
    s = mix(s, 1., ball);
    s /= max(1e-4, 1. - smoothstep(.85, 1., uv.y));
  }

  return min(1., s);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var imgUV = u.imageUV * vec3f(pos.xy, 1.);
  imgUV -= .5;
  imgUV *= 0.5714285714285714;
  imgUV += .5;
  let imgSoftFrame = getImgFrame(imgUV, .03);

  var img = textureSample(image, imageSampler, imgUV);
  let dudx = 0.5714285714285714 * u.imageUV[0];
  let dudy = 0.5714285714285714 * u.imageUV[1];

  if (img.a == 0.) {
    return premultiply(u.colorBack);
  }

  var t = .1 * u.time;
  t -= .3;

  var tCopy = t + 1. / 3.;
  var tCopy2 = t + 2. / 3.;

  t = fract(t);
  tCopy = fract(tCopy);
  tCopy2 = fract(tCopy2);

  var animationUV = imgUV - vec2f(.5);
  let angle = -u.angle * PI / 180.;
  let cosA = cos(angle);
  let sinA = sin(angle);
  animationUV = vec2f(
  animationUV.x * cosA - animationUV.y * sinA,
  animationUV.x * sinA + animationUV.y * cosA
  ) + vec2f(.5);

  let shape = img[0];

  img[1] = blurEdge3x3(imgUV, dudx, dudy, 8., img[1]);

  var outerBlur = 1. - mix(1., img[1], shape);
  let innerBlur = mix(img[1], 0., shape);
  let contour = mix(img[2], 0., shape);

  outerBlur *= imgSoftFrame;

  let shadow = shadowShape(animationUV, t, innerBlur);
  let shadowCopy = shadowShape(animationUV, tCopy, innerBlur);
  let shadowCopy2 = shadowShape(animationUV, tCopy2, innerBlur);

  var inner = .8 + .8 * innerBlur;
  inner = mix(inner, 0., shadow);
  inner = mix(inner, 0., shadowCopy);
  inner = mix(inner, 0., shadowCopy2);

  inner *= mix(0., 2., u.innerGlow);

  inner += (u.contour * 2.) * contour;
  inner = min(1., inner);
  inner *= (1. - shape);

  var outer = 0.;
  {
    t *= 3.;
    t = fract(t - .1);

    outer = .9 * pow(outerBlur, .8);
    let y = fract(animationUV.y - t);
    var animatedMask = smoothstep(.3, .65, y) * (1. - smoothstep(.65, 1., y));
    animatedMask = .5 + animatedMask;
    outer *= animatedMask;
    outer *= mix(0., 5., u.outerGlow * u.outerGlow);
    outer *= imgSoftFrame;
  }

  inner = pow(inner, 1.2);
  var heat = clamp(inner + outer, 0., 1.);

  // a grain to each pixel, and another against banding
  let pixel = floor(pos.xy);
  heat += (.005 + .35 * u.noise) * (hash21(pixel) - .5);

  let mixer = heat * u.colorsCount;
  var gradient = premultiply(u.colors[0]);
  var outerShape = 0.;
  for (var i = 1; i < ${maxColorCount + 1}; i++) {
    if (i > i32(u.colorsCount)) { break; }
    let m = clamp(mixer - f32(i - 1), 0., 1.);
    if (i == 1) {
      outerShape = m;
    }
    gradient = mix(gradient, premultiply(u.colors[i - 1]), m);
  }

  var color = gradient.rgb * outerShape;
  var opacity = gradient.a * outerShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1.0 - opacity);
  opacity = opacity + u.colorBack.a * (1.0 - opacity);

  color += .02 * (hash21(pixel + vec2f(57., 131.)) - .5);

  return vec4f(color, opacity);
}
`,
};
