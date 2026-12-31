/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's dot orbit shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, textureRandomizerR, textureRandomizerGB, premultiply, steppedColors } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Dot orbit: a field of dots, each circling the middle of its own cell, in a colour of its own.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const dotOrbit = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The dots' colours, how many there are, and how many tones each runs through to the next. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		stepsPerColor: 'f32',
		/** How large the dots are, 0–1, and how much smaller some of them. */
		size: 'f32',
		sizeRange: 'f32',
		/** How wide they circle, 0–1. */
		spreading: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${rotation2}
${textureRandomizerR}
${textureRandomizerGB}
${premultiply}
${steppedColors(maxColorCount)}

fn voronoiShape(uv: vec2f, time: f32) -> vec3f {
  let i_uv = floor(uv);
  let f_uv = fract(uv);

  let spreading = .25 * clamp(u.spreading, 0., 1.);

  var minDist = 1.;
  var randomizer = vec2f(0.);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let tileOffset = vec2f(f32(x), f32(y));
      let rand = randomGB(i_uv + tileOffset);
      var cellCenter = vec2f(.5 + 1e-4);
      cellCenter += spreading * cos(time + TWO_PI * rand);
      cellCenter -= .5;
      cellCenter = rotate(cellCenter, randomR(rand) + .1 * time);
      cellCenter += .5;
      let dist = length(tileOffset + cellCenter - f_uv);
      if (dist < minDist) {
        minDist = dist;
        randomizer = rand;
      }
    }
  }

  return vec3f(minDist, randomizer);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.patternUV * vec3f(pos.xy, 1.);
  shape_uv *= 1.5;

  const firstFrameOffset = -10.;
  let t = u.time + firstFrameOffset;

  let voronoi = voronoiShape(shape_uv, t) + 1e-4;

  let radius = .25 * clamp(u.size, 0., 1.) - .5 * clamp(u.sizeRange, 0., 1.) * voronoi.z;
  let dist = voronoi.x;
  let edgeWidth = fwidth(dist);
  let dots = 1. - smoothstep(radius - edgeWidth, radius + edgeWidth, dist);

  let shape = voronoi.y;

  let gradient = steppedColor(shape);

  var color = gradient.rgb * dots;
  var opacity = gradient.a * dots;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u.colorBack.a * (1. - opacity);

  return vec4f(color, opacity);
}
`,
};
