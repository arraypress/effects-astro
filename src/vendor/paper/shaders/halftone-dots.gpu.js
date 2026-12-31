/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's halftone dots shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { rotation2, proceduralHash21, valueNoise, linearStep, uvFrame, grainOverlay, premultiply } from '../wgsl.js';

/**
 * Halftone dots: a picture in dots of one colour, or its own, larger where it is darker.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const halftoneDots = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** The dots, and the ground. */
		colorFront: 'vec4f',
		colorBack: 'vec4f',
		/** How large the grid is, 0–1. */
		size: 'f32',
		/** How large the dots are in it, 0–2. */
		radius: 'f32',
		/** The picture's contrast, 0–1. */
		contrast: 'f32',
		/** 1 to give each dot the picture's colour. */
		originalColors: 'f32',
		/** 1 for dots that grow where it is lighter. */
		inverted: 'f32',
		/** How much grain eats into the dots, how much black and white grain lies over them, and its size, 0–1. */
		grainMixer: 'f32',
		grainOverlay: 'f32',
		grainSize: 'f32',
		/** How the dots are set out: 0 in a square grid, 1 in a hexagonal one. */
		grid: 'f32',
		/** The dots: 0 classic, 1 gooey, which run together, 2 holes, which turn inside out as they grow, 3 soft. */
		kind: 'f32',
	},
	textures: { image: 'linear' },
	shader: `
${rotation2}
${proceduralHash21}
${valueNoise('hash21')}
${linearStep}
${uvFrame}
${grainOverlay}
${premultiply}

fn getCircle(uv: vec2f, lum: f32, baseR: f32) -> f32 {
  let r = mix(.25 * baseR, 0., lum);
  let d = length(uv - .5);
  let aa = fwidth(d);
  return 1. - smoothstep(r - aa, r + aa, d);
}

fn getCell(uv: vec2f) -> f32 {
  let insideX = step(0.0, uv.x) * (1.0 - step(1.0, uv.x));
  let insideY = step(0.0, uv.y) * (1.0 - step(1.0, uv.y));
  return insideX * insideY;
}

fn getCircleWithHole(uv: vec2f, lum: f32, baseR: f32) -> f32 {
  let cell = getCell(uv);

  let r = mix(.75 * baseR, 0., lum);
  let rMod = r % .5;

  let d = length(uv - .5);
  let aa = fwidth(d);
  let circle = 1. - smoothstep(rMod - aa, rMod + aa, d);
  return select(cell - circle, circle, r < .5);
}

fn getGooeyBall(uv: vec2f, lum: f32, baseR: f32) -> f32 {
  var d = length(uv - .5);
  let sizeRadius = select(.3, .42, u.grid == 1.);
  d = 1. - smoothstep(0., max(1e-4, mix(sizeRadius * baseR, 0., lum)), d);

  d = pow(d, 2. + baseR);
  return d;
}

fn getSoftBall(uv: vec2f, lum: f32, baseR: f32) -> f32 {
  var d = length(uv - .5);
  let sizeRadius = clamp(baseR, 0., 1.);
  d = 1. - lst(0., max(1e-4, mix(.5 * sizeRadius, 0., lum)), d);
  let powRadius = 1. - lst(0., 2., baseR);
  d = pow(d, 4. + 3. * powRadius);
  return d;
}

fn sigmoid(x: f32, k: f32) -> f32 {
  return 1.0 / (1.0 + exp(-k * (x - 0.5)));
}

fn getLum(picture: vec4f, contrast: f32) -> f32 {
  let color = vec3f(
  sigmoid(picture.r, contrast),
  sigmoid(picture.g, contrast),
  sigmoid(picture.b, contrast)
  );
  var lum = dot(vec3f(0.2126, 0.7152, 0.0722), color);
  lum = mix(1., lum, picture.a);
  return select(lum, 1. - lum, u.inverted > .5);
}

// One dot at a point: the picture's colour under its centre, and how much of the point it covers.
fn getLumBall(point: vec2f, pad: vec2f, inCellOffset: vec2f, contrast: f32, baseR: f32, stepSize: f32) -> vec4f {
  let p = point + inCellOffset;
  let uv_i = floor(p);
  let uv_f = fract(p);
  let samplingUV = (uv_i + .5 - inCellOffset) * pad + vec2f(.5);
  let outOfFrame = getUvFrame(samplingUV, pad * stepSize);

  let picture = textureSampleLevel(image, imageSampler, samplingUV, 0.);
  let lum = getLum(picture, contrast);
  let ballColor = premultiply(picture).rgb * outOfFrame;

  var ball = 0.;
  if (u.kind == 0.) {
    // classic
    ball = getCircle(uv_f, lum, baseR);
  } else if (u.kind == 1.) {
    // gooey
    ball = getGooeyBall(uv_f, lum, baseR);
  } else if (u.kind == 2.) {
    // holes
    ball = getCircleWithHole(uv_f, lum, baseR);
  } else if (u.kind == 3.) {
    // soft
    ball = getSoftBall(uv_f, lum, baseR);
  }

  return vec4f(ballColor, ball * outOfFrame);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {

  // how many dots across a cell are near enough to cover a point
  var steps = 1;
  if (u.kind == 0.) {
    // classic
    steps = 2;
  } else if (u.kind == 1. || u.kind == 3.) {
    // gooey & soft
    steps = 6;
  }
  let stepSize = 1. / f32(steps);

  let cellsPerSide = mix(300., 7., pow(u.size, .7)) / f32(steps);
  let cellSizeY = 1. / cellsPerSide;
  var pad = cellSizeY * vec2f(1. / u.imageAspectRatio, 1.);
  if (u.kind == 1. && u.grid == 1.) {
    // gooey diagonal grid works differently
    pad *= .7;
  }

  let imageUV = u.imageUV * vec3f(pos.xy, 1.);
  var uv = imageUV;
  uv -= vec2f(.5);
  uv /= pad;

  var contrast = mix(0., 15., pow(u.contrast, 1.5));
  var baseRadius = u.radius;
  if (u.originalColors > .5) {
    contrast = mix(.1, 4., u.contrast * u.contrast);
    baseRadius = 2. * pow(.5 * u.radius, .3);
  }

  var totalShape = 0.;
  var totalColor = vec3f(0.);
  var totalOpacity = 0.;

  for (var column = 0; column < steps; column++) {
    for (var row = 0; row < steps; row++) {
      var offset = vec2f(f32(column), f32(row)) * stepSize - .5;

      if (u.grid == 1.) {
        if (u.kind == 1.) {
          // every other dot, as on a chessboard
          if ((row + column) % 2 == 1) { continue; }
        } else {
          // every other row, half a dot along; with one dot to a cell, the rows are the cells'
          let rowIndex = select(f32(row), floor(uv.y + .5), steps == 1);
          if (fract(.5 * rowIndex) == .5) {
            offset.x += .5 * stepSize;
          }
        }
      }

      let ball = getLumBall(uv, pad, offset, contrast, baseRadius, stepSize);
      let shape = ball.a;
      totalColor   += ball.rgb * shape;
      totalShape   += shape;
      totalOpacity += shape;
    }
  }

  let eps = 1e-4;

  totalColor /= max(totalShape, eps);
  totalOpacity /= max(totalShape, eps);

  var finalShape = 0.;
  if (u.kind == 0.) {
    finalShape = min(1., totalShape);
  } else if (u.kind == 1.) {
    let aa = fwidth(totalShape);
    let th = .5;
    finalShape = smoothstep(th - aa, th + aa, totalShape);
  } else if (u.kind == 2.) {
    finalShape = min(1., totalShape);
  } else if (u.kind == 3.) {
    finalShape = totalShape;
  }

  let grainSize = mix(2000., 200., u.grainSize) * vec2f(1., 1. / u.imageAspectRatio);
  var grainUV = imageUV - .5;
  grainUV *= grainSize;
  grainUV += .5;
  if (u.grainMixer > 0.) {
    var grain = valueNoise(grainUV);
    grain = smoothstep(.55, .7 + .2 * u.grainMixer, grain);
    grain *= u.grainMixer;
    finalShape = mix(finalShape, 0., grain);
  }

  var color = vec3f(0.);
  var opacity = 0.;

  if (u.originalColors > .5) {
    color = totalColor * finalShape;
    opacity = totalOpacity * finalShape;
  } else {
    color = u.colorFront.rgb * u.colorFront.a * finalShape;
    opacity = u.colorFront.a * finalShape;
  }
  color += u.colorBack.rgb * u.colorBack.a * (1. - opacity);
  opacity += u.colorBack.a * (1. - opacity);

  if (u.grainOverlay > 0.) {
    let grain = getGrainOverlay(grainUV, u.grainOverlay);
    color = mix(color, vec3f(grain.x), .5 * grain.y);
    opacity += .5 * grain.y;
  }
  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
