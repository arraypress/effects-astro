/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's neuro noise shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { rotation2, premultiply, colorBandingFix } from '../wgsl.js';
import { rotation2, colorBandingFix } from '../shader-utils.js';

/**
 * Neuro noise: a web of glowing lines, waves laid over waves that turn and shrink.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const neuroNoise = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The brightest lines, the web between them, and the ground. */
		colorFront: 'vec4f',
		colorMid: 'vec4f',
		colorBack: 'vec4f',
		/** How bright the lines are, 0–1. */
		brightness: 'f32',
		/** How sharply they stand out, 0–1. */
		contrast: 'f32',
	},
	shader: `
${rotation2}
${premultiply}
${colorBandingFix}

fn neuroShape(point: vec2f, t: f32) -> f32 {
  var uv = point;
  var sine_acc = vec2f(0.);
  var res = vec2f(0.);
  var scale = 8.;

  for (var j = 0; j < 15; j++) {
    uv = rotate(uv, 1.);
    sine_acc = rotate(sine_acc, 1.);
    let layer = uv * scale + f32(j) + sine_acc - t;
    sine_acc += sin(layer);
    res += (.5 + .5 * cos(layer)) / scale;
    scale *= (1.2);
  }
  return res.x + res.y;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.patternUV * vec3f(pos.xy, 1.);
  shape_uv *= .13;

  let t = .5 * u.time;

  var noise = neuroShape(shape_uv, t);

  noise = (1. + u.brightness) * noise * noise;
  noise = pow(noise, .7 + 6. * u.contrast);
  noise = min(1.4, noise);

  let blend = smoothstep(0.7, 1.4, noise);

  let frontC = premultiply(u.colorFront);
  let midC = premultiply(u.colorMid);
  let blendFront = mix(midC, frontC, blend);

  let safeNoise = max(noise, 0.0);
  var color = blendFront.rgb * safeNoise;
  var opacity = clamp(blendFront.a * safeNoise, 0., 1.);

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u.colorBack.a * (1. - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
