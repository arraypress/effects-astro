/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's heatmap shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, linearStep, proceduralHash21, blurEdge3x3, premultiply } from '../wgsl.js';
import { toProcessedHeatmap } from './heatmap.js';

/** The most colours it takes. */
const maxColorCount = 10;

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
	prepare: toProcessedHeatmap,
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
