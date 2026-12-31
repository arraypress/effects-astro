/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's waves shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI } from '../wgsl.js';

/**
 * Waves: stripes in two colours along a zigzag, a wave or an uneven line. They stand still.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const waves = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** The two colours. */
		colorFront: 'vec4f',
		colorBack: 'vec4f',
		/** The line: 0 a zigzag, 1 a wave, 2 and 3 uneven ones; in between, one runs into the next. */
		shape: 'f32',
		/** How many turns it has, 0–2. */
		frequency: 'f32',
		/** How tall they are, 0–1. */
		amplitude: 'f32',
		/** How far apart the stripes are, 0–2. */
		spacing: 'f32',
		/** Which colour has more room, 0–1: even at 0.5, more of the front above it. */
		proportion: 'f32',
		/** How soft the step between them is: 0 hard, 1 a gradient. */
		softness: 'f32',
	},
	shader: `
${declarePI}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.patternUV * vec3f(pos.xy, 1.);
  shape_uv *= 4.;

  let wave = .5 * cos(shape_uv.x * u.frequency * TWO_PI);
  let zigzag = 2. * abs(fract(shape_uv.x * u.frequency) - .5);
  let irregular = sin(shape_uv.x * .25 * u.frequency * TWO_PI) * cos(shape_uv.x * u.frequency * TWO_PI);
  let irregular2 = .75 * (sin(shape_uv.x * u.frequency * TWO_PI) + .5 * cos(shape_uv.x * .5 * u.frequency * TWO_PI));

  var offset = mix(zigzag, wave, smoothstep(0., 1., u.shape));
  offset = mix(offset, irregular, smoothstep(1., 2., u.shape));
  offset = mix(offset, irregular2, smoothstep(2., 3., u.shape));
  offset *= 2. * u.amplitude;

  let spacing = (.001 + u.spacing);
  let shape = .5 + .5 * sin((shape_uv.y + offset) * PI / spacing);

  let aa = .0001 + fwidth(shape);
  let dc = 1. - clamp(u.proportion, 0., 1.);
  let e0 = dc - u.softness - aa;
  let e1 = dc + u.softness + aa;
  let res = smoothstep(min(e0, e1), max(e0, e1), shape);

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
