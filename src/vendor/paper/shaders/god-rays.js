/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's god rays shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, proceduralHash11, textureRandomizerR, valueNoise, colorBandingFix } from '../wgsl.js';
import { declarePI, rotation2, textureRandomizerR, colorBandingFix, proceduralHash11 } from '../shader-utils.js';

/** The most colours it takes. */
const maxColorCount = 5;

/**
 * God rays: rays of light streaming from a point, a layer of them for each colour.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const godRays = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground, and a colour laid over the rays by the bloom. */
		colorBack: 'vec4f',
		colorBloom: 'vec4f',
		/** The rays' colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How many rays there are, 0–1. */
		density: 'f32',
		/** How broken into spots they are along their length, 0–1. */
		spotty: 'f32',
		/** The size of the light they come from, 0–1, and how strong it is. */
		midSize: 'f32',
		midIntensity: 'f32',
		/** How strong the rays are, 0–1. */
		intensity: 'f32',
		/** How they land on each other: 0 laid over, 1 added up. */
		bloom: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${rotation2}
${textureRandomizerR}
${valueNoise('randomR')}
${proceduralHash11}
${colorBandingFix}

fn raysShape(uv: vec2f, r: f32, freq: f32, intensity: f32) -> f32 {
  let a = atan2(uv.y, uv.x);
  let left = vec2f(a * freq, r);
  let right = vec2f(fract(a / TWO_PI) * TWO_PI * freq, r);
  let n_left = pow(valueNoise(left), intensity);
  let n_right = pow(valueNoise(right), intensity);
  let shape = mix(n_right, n_left, smoothstep(-.15, .15, uv.x));
  return shape;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let shape_uv = u.objectUV * vec3f(pos.xy, 1.);

  let t = .2 * u.time;

  let radius = length(shape_uv);
  let spots = 6.5 * abs(u.spotty);

  let intensity = 4. - 3. * clamp(u.intensity, 0., 1.);

  let midSize = 10. * abs(u.midSize);
  let ms_lo = 0.02 * midSize;
  let ms_hi = max(midSize, 1e-6);
  var middleShape = pow(u.midIntensity, 0.3) * (1. - smoothstep(ms_lo, ms_hi, 3.0 * radius));
  middleShape = pow(middleShape, 5.0);

  var accumColor = vec3f(0.0);
  var accumAlpha = 0.0;

  for (var i = 0; i < ${maxColorCount}; i++) {
    if (i >= i32(u.colorsCount)) { break; }

    let rotatedUV = rotate(shape_uv, f32(i) + 1.0);

    let r1 = radius * (1.0 + 0.4 * f32(i)) - 3.0 * t;
    let r2 = 0.5 * radius * (1.0 + spots) - 2.0 * t;
    let density = 6. * u.density + pow(max(4.5 * (u.density - .5), 0.), 4.);
    let f = mix(1.0, 3.0 + 0.5 * f32(i), hash11(f32(i) * 15.)) * density;

    var ray = raysShape(rotatedUV, r1, 5.0 * f, intensity);
    ray *= raysShape(rotatedUV, r2, 4.0 * f, intensity);
    ray += (1. + 4. * ray) * middleShape;
    ray = clamp(ray, 0.0, 1.0);

    let srcAlpha = u.colors[i].a * ray;
    let srcColor = u.colors[i].rgb * srcAlpha;

    let alphaBlendColor = accumColor + (1.0 - accumAlpha) * srcColor;
    let alphaBlendAlpha = accumAlpha + (1.0 - accumAlpha) * srcAlpha;

    let addBlendColor = accumColor + srcColor;
    let addBlendAlpha = accumAlpha + srcAlpha;

    accumColor = mix(alphaBlendColor, addBlendColor, u.bloom);
    accumAlpha = mix(alphaBlendAlpha, addBlendAlpha, u.bloom);
  }

  let overlayAlpha = u.colorBloom.a;
  let overlayColor = u.colorBloom.rgb * overlayAlpha;

  let colorWithOverlay = accumColor + accumAlpha * overlayColor;
  accumColor = mix(accumColor, colorWithOverlay, u.bloom);

  let bgColor = u.colorBack.rgb * u.colorBack.a;

  var color = accumColor + (1. - accumAlpha) * bgColor;
  var opacity = accumAlpha + (1. - accumAlpha) * u.colorBack.a;
  color = clamp(color, vec3f(0.), vec3f(1.));
  opacity = clamp(opacity, 0., 1.);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
