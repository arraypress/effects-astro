/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's dot grid shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, simplexNoise } from '../wgsl.js';

/**
 * Dot grid: rows of circles, diamonds, squares or triangles, each its own size and strength if wanted. It stands still.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const dotGrid = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** The ground, the dots, and the line round them. */
		colorBack: 'vec4f',
		colorFill: 'vec4f',
		colorStroke: 'vec4f',
		/** A dot's size from its middle, CSS pixels. */
		dotSize: 'f32',
		/** From one dot to the next, across and down, CSS pixels. */
		gapX: 'f32',
		gapY: 'f32',
		/** The line's width, CSS pixels: it is drawn outside the dot. */
		strokeWidth: 'f32',
		/** How much the dots differ in size, 0–1, and in strength. */
		sizeRange: 'f32',
		opacityRange: 'f32',
		/** The shape: 0 circle, 1 diamond, 2 square, 3 triangle. */
		shape: 'f32',
	},
	shader: `
${declarePI}
${simplexNoise}

fn polygon(p: vec2f, N: f32, rot: f32) -> f32 {
  let a = atan2(p.x, p.y) + rot;
  let r = TWO_PI / N;

  return cos(floor(.5 + a / r) * r - a) * length(p);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // the pattern's coordinates are in hundredths of a CSS pixel
  let shape_uv = 100. * (u.patternUV * vec3f(pos.xy, 1.));

  let gap = max(abs(vec2f(u.gapX, u.gapY)), vec2f(1e-6));
  let grid = fract(shape_uv / gap) + 1e-4;
  let grid_idx = floor(shape_uv / gap);
  let sizeRandomizer = .5 + .8 * snoise(2. * vec2f(grid_idx.x * 100., grid_idx.y));
  let opacity_randomizer = .5 + .7 * snoise(2. * vec2f(grid_idx.y, grid_idx.x));

  let center = vec2f(0.5) - 1e-3;
  var p = (grid - center) * vec2f(u.gapX, u.gapY);

  let baseSize = u.dotSize * (1. - sizeRandomizer * u.sizeRange);
  var strokeWidth = u.strokeWidth * (1. - sizeRandomizer * u.sizeRange);

  var dist = 0.;
  if (u.shape < 0.5) {
    // Circle
    dist = length(p);
  } else if (u.shape < 1.5) {
    // Diamond
    strokeWidth *= 1.5;
    dist = polygon(1.5 * p, 4., .25 * PI);
  } else if (u.shape < 2.5) {
    // Square
    dist = polygon(1.03 * p, 4., 1e-3);
  } else {
    // Triangle
    strokeWidth *= 1.5;
    p = p * 2. - 1.;
    p *= .9;
    p.y = 1. - p.y;
    p.y -= .75 * baseSize;
    dist = polygon(p, 3., 1e-3);
  }

  let edgeWidth = fwidth(dist);
  let shapeOuter = 1. - smoothstep(baseSize - edgeWidth, baseSize + edgeWidth, dist - strokeWidth);
  var shapeInner = 1. - smoothstep(baseSize - edgeWidth, baseSize + edgeWidth, dist);
  var stroke = shapeOuter - shapeInner;

  let dotOpacity = max(0., 1. - opacity_randomizer * u.opacityRange);
  stroke *= dotOpacity;
  shapeInner *= dotOpacity;

  stroke *= u.colorStroke.a;
  shapeInner *= u.colorFill.a;

  var color = vec3f(0.);
  color += stroke * u.colorStroke.rgb;
  color += shapeInner * u.colorFill.rgb;
  color += (1. - shapeInner - stroke) * u.colorBack.rgb * u.colorBack.a;

  var opacity = 0.;
  opacity += stroke;
  opacity += shapeInner;
  opacity += (1. - opacity) * u.colorBack.a;

  return vec4f(color, opacity);
}
`,
};
