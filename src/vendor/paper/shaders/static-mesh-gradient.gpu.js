/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's static mesh gradient shader, changed by this package (@arraypress/effects-astro),
 * under the Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, proceduralHash21, valueNoise, grainOverlay } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Static mesh gradient: spots of colour that stay where they are, bent into each other by two waves.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const staticMeshGradient = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** The spots' colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** Where the spots are: each number is another arrangement, and near ones are alike. */
		positions: 'f32',
		/** How far waves bend them across and up, 0–1, and where each wave starts, 0–1 of its length. */
		waveX: 'f32',
		waveXShift: 'f32',
		waveY: 'f32',
		waveYShift: 'f32',
		/** How soft the edges between them are: 0 hard, 1 smooth. */
		mixing: 'f32',
		/** How much grain roughens those edges, 0–1. */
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
  let b = .6 + f32(i % 3) * .3;
  let c = .8 + f32((i + 1) % 4) * 0.25;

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

  let radius = smoothstep(0., 1., length(uv - .5));
  let center = 1. - radius;
  for (var i = 1.; i <= 2.; i += 1.) {
    uv.x += u.waveX * center / i * cos(TWO_PI * u.waveXShift + i * 2. * smoothstep(.0, 1., uv.y));
    uv.y += u.waveY * center / i * cos(TWO_PI * u.waveYShift + i * 2. * smoothstep(.0, 1., uv.x));
  }

  var color = vec3f(0.);
  var opacity = 0.;
  var totalWeight = 0.;
  let positionSeed = 25. + .33 * u.positions;

  for (var i = 0; i < ${maxColorCount}; i++) {
    if (i >= i32(u.colorsCount)) { break; }

    let position = getPosition(i, positionSeed) + mixerGrain;
    var dist = length(uv - position);

    let colorFraction = u.colors[i].rgb * u.colors[i].a;
    let opacityFraction = u.colors[i].a;

    let mixing = pow(u.mixing, .7);
    let power = mix(2., 1., mixing);
    dist = pow(dist, power);

    var w = 1. / (dist + 1e-3);
    let baseSharpness = mix(.0, 8., clamp(w, 0., 1.));
    let sharpness = mix(baseSharpness, 1., mixing);
    w = pow(w, sharpness);
    color += colorFraction * w;
    opacity += opacityFraction * w;
    totalWeight += w;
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
