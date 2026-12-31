/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's dithering shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { simplexNoise, declarePI, proceduralHash11, proceduralHash21, bayer, fragCoord } from '../wgsl.js';
import { simplexNoise, declarePI, proceduralHash11, proceduralHash21 } from '../shader-utils.js';

/**
 * Dithering: one of seven moving shapes in two colours, printed in square dots.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const dithering = {
	uniforms: {
		/** Where a point is in the object and in the pattern (../sizing.js): the first three shapes are patterns, the others one object. */
		objectUV: 'mat3x2f',
		ditherUV: 'mat3x2f',
		/** Canvas pixels to a CSS one. */
		pixelRatio: 'f32',
		/** Seconds. */
		time: 'f32',
		/** A dot's size, CSS pixels. */
		pxSize: 'f32',
		/** The ground, and the dots. */
		colorBack: 'vec4f',
		colorFront: 'vec4f',
		/** The shape: 1 simplex, 2 warp, 3 dots, 4 wave, 5 ripple, 6 swirl, 7 sphere. */
		shape: 'f32',
		/** How the dots are placed: 1 at random, 2 to 4 by a Bayer matrix, of 2, 4 or 8 a side. */
		kind: 'f32',
	},
	shader: `
${simplexNoise}
${declarePI}
${proceduralHash11}
${proceduralHash21}
${bayer}
${fragCoord}

fn getSimplexNoise(uv: vec2f, t: f32) -> f32 {
  var noise = .5 * snoise(uv - vec2f(0., .3 * t));
  noise += .5 * snoise(2. * uv + vec2f(0., .32 * t));

  return noise;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let t = .5 * u.time;

  let pxSize = u.pxSize * u.pixelRatio;
  var pxSizeUV = fromBottom(pos) - .5 * u.res;
  pxSizeUV /= pxSize;
  let canvasPixelizedUV = (floor(pxSizeUV) + .5) * pxSize;
  // the middle of this pixel's dot, from the top left
  let dotPos = vec3f(.5 * u.res + vec2f(canvasPixelizedUV.x, -canvasPixelizedUV.y), 1.);

  let ditheringNoiseUV = canvasPixelizedUV;
  var shapeUV = vec2f(0.);

  if (u.shape > 3.5) {
    shapeUV = u.objectUV * dotPos;
  } else {
    shapeUV = 100. * (u.ditherUV * dotPos);
    shapeUV += .5;
  }

  var shape = 0.;
  if (u.shape < 1.5) {
    // Simplex noise
    shapeUV *= .001;

    shape = 0.5 + 0.5 * getSimplexNoise(shapeUV, t);
    shape = smoothstep(0.3, 0.9, shape);

  } else if (u.shape < 2.5) {
    // Warp
    shapeUV *= .003;

    for (var i = 1.0; i < 6.0; i += 1.0) {
      shapeUV.x += 0.6 / i * cos(i * 2.5 * shapeUV.y + t);
      shapeUV.y += 0.6 / i * cos(i * 1.5 * shapeUV.x + t);
    }

    shape = .15 / max(0.001, abs(sin(t - shapeUV.y - shapeUV.x)));
    shape = smoothstep(0.02, 1., shape);

  } else if (u.shape < 3.5) {
    // Dots
    shapeUV *= .05;

    let stripeIdx = floor(2. * shapeUV.x / TWO_PI);
    var rand = hash11(stripeIdx * 10.);
    rand = sign(rand - .5) * pow(.1 + abs(rand), .4);
    shape = sin(shapeUV.x) * cos(shapeUV.y - 5. * rand * t);
    shape = pow(abs(shape), 6.);

  } else if (u.shape < 4.5) {
    // Sine wave
    shapeUV *= 4.;

    let wave = cos(.5 * shapeUV.x - 2. * t) * sin(1.5 * shapeUV.x + t) * (.75 + .25 * cos(3. * t));
    shape = 1. - smoothstep(-1., 1., shapeUV.y + wave);

  } else if (u.shape < 5.5) {
    // Ripple

    let dist = length(shapeUV);
    let waves = sin(pow(dist, 1.7) * 7. - 3. * t) * .5 + .5;
    shape = waves;

  } else if (u.shape < 6.5) {
    // Swirl

    let l = length(shapeUV);
    let angle = 6. * atan2(shapeUV.y, shapeUV.x) + 4. * t;
    let twist = 1.2;
    let offset = 1. / pow(max(l, 1e-6), twist) + angle / TWO_PI;
    let mid = smoothstep(0., 1., pow(l, twist));
    shape = mix(0., fract(offset), mid);

  } else {
    // Sphere
    shapeUV *= 2.;

    let d = 1. - pow(length(shapeUV), 2.);
    let position = vec3f(shapeUV, sqrt(max(0., d)));
    let lightPos = normalize(vec3f(cos(1.5 * t), .8, sin(1.25 * t)));
    shape = .5 + .5 * dot(lightPos, position);
    shape *= step(0., d);
  }

  var dithering = 0.0;

  switch (i32(floor(u.kind))) {
    case 1: {
      dithering = step(hash21(ditheringNoiseUV), shape);
    }
    case 2: {
      dithering = getBayerValue(pxSizeUV, 2.);
    }
    case 3: {
      dithering = getBayerValue(pxSizeUV, 4.);
    }
    default: {
      dithering = getBayerValue(pxSizeUV, 8.);
    }
  }

  dithering -= .5;
  let res = step(.5, shape + dithering);

  let fgColor = u.colorFront.rgb * u.colorFront.a;
  let fgOpacity = u.colorFront.a;
  let bgColor = u.colorBack.rgb * u.colorBack.a;
  let bgOpacity = u.colorBack.a;

  var color = fgColor * res;
  var opacity = fgOpacity * res;

  color += bgColor * (1. - opacity);
  opacity += bgOpacity * (1. - opacity);

  return vec4f(color, opacity);
}
`,
};
