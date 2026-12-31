/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's swirl shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { simplexNoise, declarePI, premultiply, colorBandingFix } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Swirl: bands of colour turning about a point, straight as rays or twisted into it.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const swirl = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The colours, from a band's edges to its middle, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How many bands there are: 0 for rings. */
		bandCount: 'f32',
		/** How far they are twisted: 0 straight rays, 1 the most. */
		twist: 'f32',
		/** How far the middle fades into the ground, 0–1. */
		center: 'f32',
		/** Which of the colours have more room, 0–1: the last below 0.5, the first and the ground above. */
		proportion: 'f32',
		/** How soft the steps between them are: 0 hard, 1 a gradient. */
		softness: 'f32',
		/** How far noise moves the bands' edges, 0–1, and how fine that noise is. */
		noise: 'f32',
		noiseFrequency: 'f32',
	},
	shader: `
${declarePI}
${simplexNoise}
${premultiply}
${colorBandingFix}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let shape_uv = u.objectUV * vec3f(pos.xy, 1.);

  var l = length(shape_uv);
  l = max(1e-4, l);

  let t = u.time;

  let angle = ceil(u.bandCount) * atan2(shape_uv.y, shape_uv.x) + t;
  let angle_norm = angle / TWO_PI;

  let twist = 3. * clamp(u.twist, 0., 1.);
  let offset = pow(l, -twist) + angle_norm;

  var shape = fract(offset);
  shape = 1. - abs(2. * shape - 1.);
  if (u.noise > 0.) {
    shape += u.noise * snoise(15. * pow(u.noiseFrequency, 2.) * shape_uv);
  }

  let mid = smoothstep(.2, .2 + .8 * u.center, pow(l, twist));
  shape = mix(0., shape, mid);

  let proportion = clamp(u.proportion, 0., 1.);
  var exponent = mix(.25, 1., proportion * 2.);
  exponent = mix(exponent, 10., max(0., proportion * 2. - 1.));
  // noise can take it below 0, where a power is not defined
  shape = pow(max(shape, 0.), exponent);

  let mixer = shape * u.colorsCount;
  var gradient = premultiply(u.colors[0]);

  var outerShape = 0.;
  for (var i = 1; i < ${maxColorCount + 1}; i++) {
    if (i > i32(u.colorsCount)) { break; }

    var m = clamp(mixer - f32(i - 1), 0., 1.);
    let aa = fwidth(m);
    m = smoothstep(.5 - .5 * u.softness - aa, .5 + .5 * u.softness + aa, m);

    if (i == 1) {
      outerShape = m;
    }

    gradient = mix(gradient, premultiply(u.colors[i - 1]), m);
  }

  let midAA = .1 * fwidth(pow(l, -twist));
  let outerMid = smoothstep(.2, .2 + midAA, pow(l, twist));
  outerShape = mix(0., outerShape, outerMid);

  var color = gradient.rgb * outerShape;
  var opacity = gradient.a * outerShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1.0 - opacity);
  opacity = opacity + u.colorBack.a * (1.0 - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
