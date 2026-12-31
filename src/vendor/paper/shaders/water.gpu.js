/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's water shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { simplexNoise, premultiply } from '../wgsl.js';

/**
 * Water: a picture under moving water, bent by its waves and lit by the light they gather.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const water = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** Seconds. */
		time: 'f32',
		/** What shows where the picture doesn't, and the light on the water. */
		colorBack: 'vec4f',
		colorHighlight: 'vec4f',
		/** How large the ripples are, 0–1. */
		size: 'f32',
		/** How strong the light on them is, 0–1. */
		highlights: 'f32',
		/** How much of a second, finer layer of ripples there is, 0–1. */
		layering: 'f32',
		/** How far they bend the picture's edges too, 0–1. */
		edges: 'f32',
		/** How far the ripples bend the picture, 0–1. */
		caustic: 'f32',
		/** How far larger, slower waves do, 0–1. */
		waves: 'f32',
	},
	textures: { image: 'linear' },
	shader: `
${simplexNoise}
${premultiply}

fn getUvFrame(uv: vec2f) -> f32 {
  let aax = 2. * fwidth(uv.x);
  let aay = 2. * fwidth(uv.y);

  let left   = smoothstep(0., aax, uv.x);
  let right = 1.0 - smoothstep(1. - aax, 1., uv.x);
  let bottom = smoothstep(0., aay, uv.y);
  let top = 1.0 - smoothstep(1. - aay, 1., uv.y);

  return left * right * bottom * top;
}

fn rotate2D(r: f32) -> mat2x2f {
  return mat2x2f(cos(r), sin(r), -sin(r), cos(r));
}

fn getCausticNoise(point: vec2f, t: f32, firstScale: f32) -> f32 {
  var uv = point;
  var scale = firstScale;
  var n = vec2f(.1);
  var N = vec2f(.1);
  let m = rotate2D(.5);
  for (var j = 0; j < 6; j++) {
    uv = uv * m;
    n = n * m;
    let q = uv * scale + f32(j) + n + (.5 + .5 * f32(j)) * (f32(j % 2) - 1.) * t;
    n += sin(q);
    N += cos(q) / scale;
    scale *= 1.1;
  }
  return (N.x + N.y + 1.);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var imageUV = u.imageUV * vec3f(pos.xy, 1.);
  var patternUV = imageUV - .5;
  patternUV = (patternUV * vec2f(u.imageAspectRatio, 1.));
  patternUV /= (.01 + .09 * u.size);

  let t = u.time;

  let wavesNoise = snoise((.3 + .1 * sin(t)) * .1 * patternUV + vec2f(0., .4 * t));

  var causticNoise = getCausticNoise(patternUV + u.waves * vec2f(1., -1.) * wavesNoise, 2. * t, 1.5);

  if (u.layering > 0.) {
    causticNoise += u.layering * getCausticNoise(patternUV + 2. * u.waves * vec2f(1., -1.) * wavesNoise, 1.5 * t, 2.);
  }
  causticNoise = causticNoise * causticNoise;

  var edgesDistortion = smoothstep(0., .1, imageUV.x);
  edgesDistortion *= smoothstep(0., .1, imageUV.y);
  edgesDistortion *= (smoothstep(1., 1.1, imageUV.x) + (1.0 - smoothstep(.8, .95, imageUV.x)));
  edgesDistortion *= (1.0 - smoothstep(.9, 1., imageUV.y));
  edgesDistortion = mix(edgesDistortion, 1., u.edges);

  let causticNoiseDistortion = .02 * causticNoise * edgesDistortion;

  let wavesDistortion = .1 * u.waves * wavesNoise;

  imageUV += vec2f(wavesDistortion, -wavesDistortion);
  imageUV += (u.caustic * causticNoiseDistortion);

  let frame = getUvFrame(imageUV);

  let picture = textureSample(image, imageSampler, imageUV);
  let backColor = premultiply(u.colorBack);

  var color = mix(backColor.rgb, picture.rgb, picture.a * frame);
  var opacity = backColor.a + picture.a * frame;

  causticNoise = max(-.2, causticNoise);

  var highlight = .025 * u.highlights * causticNoise;
  highlight *= u.colorHighlight.a;
  color = mix(color, u.colorHighlight.rgb, .05 * u.highlights * causticNoise * u.colorHighlight.a);
  opacity += highlight;

  color += highlight * (.5 + .5 * wavesNoise);
  opacity += highlight * (.5 + .5 * wavesNoise);

  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
