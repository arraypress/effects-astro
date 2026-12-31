/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's mesh gradient shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, proceduralHash21, valueNoise, grainOverlay } from '../wgsl.js';
import { declarePI, rotation2, proceduralHash21 } from '../shader-utils.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Mesh gradient: soft spots of colour on slow paths, bent and swirled into each other.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const meshGradient = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The spots' colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How far waves bend them, 0–1. */
		distortion: 'f32',
		/** How far they turn about the middle, 0–1. */
		swirl: 'f32',
		/** How much grain roughens the edges between them, 0–1. */
		grainMixer: 'f32',
		/** How much black and white grain lies over it, 0–1. */
		grainOverlay: 'f32',
	},
	shader: `
${declarePI}
${rotation2}
${proceduralHash21}
${valueNoise('hash21')}
${grainOverlay}

fn getPosition(i: i32, t: f32) -> vec2f {
  let a = f32(i) * .37;
  let b = .6 + fract(f32(i) / 3.) * .9;
  let c = .8 + fract(f32(i + 1) / 4.);

  let x = sin(t * b + a);
  let y = cos(t * c + a * 1.5);

  return .5 + .5 * vec2f(x, y);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = u.objectUV * vec3f(pos.xy, 1.);
  uv += .5;
  let grainUV = uv * 1000.;

  var mixerGrain = 0.;
  if (u.grainMixer > 0.) {
    mixerGrain = .4 * u.grainMixer * (valueNoise(grainUV) - .5);
  }

  const firstFrameOffset = 41.5;
  let t = .5 * (u.time + firstFrameOffset);

  let radius = smoothstep(0., 1., length(uv - .5));
  let center = 1. - radius;
  for (var i = 1.; i <= 2.; i += 1.) {
    uv.x += u.distortion * center / i * sin(t + i * .4 * smoothstep(.0, 1., uv.y)) * cos(.2 * t + i * 2.4 * smoothstep(.0, 1., uv.y));
    uv.y += u.distortion * center / i * cos(t + i * 2. * smoothstep(.0, 1., uv.x));
  }

  var uvRotated = uv;
  uvRotated -= vec2f(.5);
  let angle = 3. * u.swirl * radius;
  uvRotated = rotate(uvRotated, -angle);
  uvRotated += vec2f(.5);

  var color = vec3f(0.);
  var opacity = 0.;
  var totalWeight = 0.;

  for (var i = 0; i < ${maxColorCount}; i++) {
    if (i >= i32(u.colorsCount)) { break; }

    let position = getPosition(i, t) + mixerGrain;
    let colorFraction = u.colors[i].rgb * u.colors[i].a;
    let opacityFraction = u.colors[i].a;

    var dist = length(uvRotated - position);

    dist = pow(dist, 3.5);
    let weight = 1. / (dist + 1e-3);
    color += colorFraction * weight;
    opacity += opacityFraction * weight;
    totalWeight += weight;
  }

  color /= max(1e-4, totalWeight);
  opacity /= max(1e-4, totalWeight);

  if (u.grainOverlay > 0.) {
    let grain = getGrainOverlay(grainUV, u.grainOverlay);
    color = mix(color, vec3f(grain.x), .35 * grain.y);
    opacity += .5 * grain.y;
  }
  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
