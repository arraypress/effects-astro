/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's metaballs shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, textureRandomizerR, premultiply, colorBandingFix } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 8;
/** The most balls it draws. */
const maxBallsCount = 20;

/**
 * Metaballs: balls that wander about the middle and run together where they meet.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const metaballs = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The balls' colours, taken in turn, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How large they are, 0–1. */
		size: 'f32',
		/** How many balls there are, up to 20: with a fraction, the last is part grown. */
		count: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${textureRandomizerR}
${premultiply}
${colorBandingFix}

fn noise(x: f32) -> f32 {
  let i = floor(x);
  let f = fract(x);
  let w = f * f * (3.0 - 2.0 * f);
  let p0 = vec2f(i, 0.0);
  let p1 = vec2f(i + 1.0, 0.0);
  return mix(randomR(p0), randomR(p1), w);
}

fn getBallShape(uv: vec2f, c: vec2f, p: f32) -> f32 {
  var s = .5 * length(uv - c);
  s = 1. - clamp(s, 0., 1.);
  s = pow(s, p);
  return s;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.objectUV * vec3f(pos.xy, 1.);

  shape_uv += .5;

  const firstFrameOffset = 2503.4;
  let t = .2 * (u.time + firstFrameOffset);

  var totalColor = vec3f(0.);
  var totalShape = 0.;
  var totalOpacity = 0.;

  for (var i = 0; i < ${maxBallsCount}; i++) {
    if (i >= i32(ceil(u.count))) { break; }

    let idxFract = f32(i) / f32(${maxBallsCount});
    let angle = TWO_PI * idxFract;

    let speed = 1. - .2 * idxFract;
    let noiseX = noise(angle * 10. + f32(i) + t * speed);
    let noiseY = noise(angle * 20. + f32(i) - t * speed);

    let center = vec2f(.5) + 1e-4 + .9 * (vec2f(noiseX, noiseY) - .5);

    let safeIndex = i % i32(u.colorsCount + 0.5);
    let ballColor = premultiply(u.colors[safeIndex]);

    var sizeFrac = 1.;
    if (f32(i) > floor(u.count - 1.)) {
      sizeFrac *= fract(u.count);
    }

    var shape = getBallShape(shape_uv, center, 45. - 30. * u.size * sizeFrac);
    shape *= pow(u.size, .2);
    shape = smoothstep(0., 1., shape);

    totalColor += ballColor.rgb * shape;
    totalShape += shape;
    totalOpacity += ballColor.a * shape;
  }

  totalColor /= max(totalShape, 1e-4);
  totalOpacity /= max(totalShape, 1e-4);

  let edge_width = fwidth(totalShape);
  let finalShape = smoothstep(.4, .4 + edge_width, totalShape);

  var color = totalColor * finalShape;
  var opacity = totalOpacity * finalShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u.colorBack.a * (1. - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
