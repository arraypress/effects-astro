/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's simplex noise shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { movingSimplexNoise, premultiply, colorBandingFix } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Simplex noise: slow, rounded shapes, their colours stepped or run together from one to the next and round again.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const simplexNoise = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The colours, from the noise's low to its high, how many there are, and how many tones each runs through to the next. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		stepsPerColor: 'f32',
		/** How soft the steps between the tones are: 0 hard, 1 a gradient. */
		softness: 'f32',
	},
	shader: `
${movingSimplexNoise}
${premultiply}
${colorBandingFix}

// m in so many even steps; width is how far m goes from one pixel to the next
fn steppedSmooth(m: f32, width: f32, steps: f32, softness: f32) -> f32 {
  let stepT = floor(m * steps) / steps;
  let f = m * steps - floor(m * steps);
  let fw = steps * width;
  let smoothed = smoothstep(.5 - softness, min(1., .5 + softness + fw), f);
  return stepT + smoothed / steps;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.patternUV * vec3f(pos.xy, 1.);
  shape_uv *= .1;

  let t = .2 * u.time;

  let shape = .5 + .5 * getSimplexNoise(shape_uv, t);

  let mixer = (shape - .5 / u.colorsCount) * u.colorsCount;
  let mixerWidth = fwidth(mixer);

  let steps = max(1., u.stepsPerColor);

  var gradient = premultiply(u.colors[0]);
  for (var i = 1; i < ${maxColorCount}; i++) {
    if (i >= i32(u.colorsCount)) { break; }

    var localM = clamp(mixer - f32(i - 1), 0., 1.);
    localM = steppedSmooth(localM, fwidth(localM), steps, .5 * u.softness);

    gradient = mix(gradient, premultiply(u.colors[i]), localM);
  }

  // before the first colour and past the last, the last runs round to the first
  if ((mixer < 0.) || (mixer > (u.colorsCount - 1.))) {
    var localM = mixer + 1.;
    if (mixer > (u.colorsCount - 1.)) {
      localM = mixer - (u.colorsCount - 1.);
    }
    localM = steppedSmooth(localM, mixerWidth, steps, .5 * u.softness);
    let cFst = premultiply(u.colors[0]);
    let cLast = premultiply(u.colors[i32(u.colorsCount - 1.)]);
    gradient = mix(cLast, cFst, localM);
  }

  let color = gradient.rgb + colorBandingFix(pos);
  let opacity = gradient.a;

  return vec4f(color, opacity);
}
`,
};
