/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's warp shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, textureRandomizerG, valueNoise, premultiply, colorBandingFix } from '../wgsl.js';
import { declarePI, colorBandingFix } from '../shader-utils.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Warp: a pattern (checks, stripes, or one edge) bent by noise and by swirls within swirls, its colours run along it.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const warp = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The colours, along the pattern, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** Which of them has more room, 0–1: even at 0.5. */
		proportion: 'f32',
		/** How soft the steps between them are: 0 hard, 1 a gradient. */
		softness: 'f32',
		/** The pattern: 0 checks, 1 stripes, 2 an edge. */
		shape: 'f32',
		/** Its size, 0–1. */
		shapeScale: 'f32',
		/** How far noise bends it, 0–1. */
		distortion: 'f32',
		/** How far the swirls do, 0–1, and how many there are, up to 20. */
		swirl: 'f32',
		swirlIterations: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${textureRandomizerG}
${valueNoise('randomG')}
${premultiply}
${colorBandingFix}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = u.patternUV * vec3f(pos.xy, 1.);
  uv *= .5;

  const firstFrameOffset = 118.;
  let t = 0.0625 * (u.time + firstFrameOffset);

  let n1 = valueNoise(uv * 1. + t);
  let n2 = valueNoise(uv * 2. - t);
  let angle = n1 * TWO_PI;
  uv.x += 4. * u.distortion * n2 * cos(angle);
  uv.y += 4. * u.distortion * n2 * sin(angle);

  let swirl = u.swirl;
  for (var i = 1; i <= 20; i++) {
    if (i >= i32(u.swirlIterations)) { break; }
    let iFloat = f32(i);
    uv.x += swirl / iFloat * cos(t + iFloat * 1.5 * uv.y);
    uv.y += swirl / iFloat * cos(t + iFloat * 1. * uv.x);
  }

  let proportion = clamp(u.proportion, 0., 1.);

  var shape = 0.;
  if (u.shape < .5) {
    let checksShape_uv = uv * (.5 + 3.5 * u.shapeScale);
    shape = .5 + .5 * sin(checksShape_uv.x) * cos(checksShape_uv.y);
    shape += .48 * sign(proportion - .5) * pow(abs(proportion - .5), .5);
  } else if (u.shape < 1.5) {
    let stripesShape_uv = uv * (2. * u.shapeScale);
    let f = fract(stripesShape_uv.y);
    shape = smoothstep(.0, .55, f) * (1.0 - smoothstep(.45, 1., f));
    shape += .48 * sign(proportion - .5) * pow(abs(proportion - .5), .5);
  } else {
    let shapeScaling = 5. * (1. - u.shapeScale);
    let e0 = 0.45 - shapeScaling;
    let e1 = 0.55 + shapeScaling;
    shape = smoothstep(min(e0, e1), max(e0, e1), 1.0 - uv.y + 0.3 * (proportion - 0.5));
  }

  let mixer = shape * (u.colorsCount - 1.);
  var gradient = premultiply(u.colors[0]);
  let aa = fwidth(shape);
  for (var i = 1; i < ${maxColorCount}; i++) {
    if (i >= i32(u.colorsCount)) { break; }
    var m = clamp(mixer - f32(i - 1), 0.0, 1.0);

    let localMixerStart = floor(m);
    let softness = .5 * u.softness + fwidth(m);
    let smoothed = smoothstep(max(0., .5 - softness - aa), min(1., .5 + softness + aa), m - localMixerStart);
    let stepped = localMixerStart + smoothed;

    m = mix(stepped, m, u.softness);

    gradient = mix(gradient, premultiply(u.colors[i]), m);
  }

  let color = gradient.rgb + colorBandingFix(pos);
  let opacity = gradient.a;

  return vec4f(color, opacity);
}
`,
};
