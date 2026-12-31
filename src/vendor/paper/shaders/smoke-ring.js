/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's smoke ring shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, textureRandomizerR, valueNoise, premultiply, colorBandingFix } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;
/** The most octaves of noise it draws. */
const maxNoiseIterations = 8;

/**
 * Smoke ring: a ring of smoke, turning in on itself.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const smokeRing = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The smoke's colours, from its thickest to its edges, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How thick the ring is, 0–1, and how far out. */
		thickness: 'f32',
		radius: 'f32',
		/** How far the smoke fills its inside, 0–4. */
		innerShape: 'f32',
		/** How fine the smoke is, and how many octaves of noise it has, 1–8: each adds finer wisps. */
		noiseScale: 'f32',
		noiseIterations: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${textureRandomizerR}
${valueNoise('randomR')}
${premultiply}
${colorBandingFix}

fn fbm(p0: vec2f, p1: vec2f) -> vec2f {
  var n0 = p0;
  var n1 = p1;
  var total = vec2f(0.0);
  var amplitude = .4;
  for (var i = 0; i < ${maxNoiseIterations}; i++) {
    if (i >= i32(u.noiseIterations)) { break; }
    total.x += valueNoise(n0) * amplitude;
    total.y += valueNoise(n1) * amplitude;
    n0 *= 1.99;
    n1 *= 1.99;
    amplitude *= 0.65;
  }
  return total;
}

fn getNoise(uv: vec2f, pUv: vec2f, t: f32) -> f32 {
  let pUvLeft = pUv + .03 * t;
  let period = max(abs(u.noiseScale * TWO_PI), 1e-6);
  let pUvRight = vec2f(fract(pUv.x / period) * period, pUv.y) + .03 * t;
  let noise = fbm(pUvLeft, pUvRight);
  return mix(noise.y, noise.x, smoothstep(-.25, .25, uv.x));
}

fn getRingShape(uv: vec2f) -> f32 {
  let radius = u.radius;
  let thickness = u.thickness;

  let dist = length(uv);
  var ringValue = 1. - smoothstep(radius, radius + thickness, dist);
  ringValue *= smoothstep(radius - pow(u.innerShape, 3.) * thickness, radius, dist);

  return ringValue;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.objectUV * vec3f(pos.xy, 1.);

  let t = u.time;

  const cycleDuration = 3.;
  const period2 = 2.0 * cycleDuration;
  let localTime1 = fract((0.1 * t + cycleDuration) / period2) * period2;
  let localTime2 = fract((0.1 * t) / period2) * period2;
  let timeBlend = .5 + .5 * sin(.1 * t * PI / cycleDuration - .5 * PI);

  let atg = atan2(shape_uv.y, shape_uv.x) + .001;
  let l = length(shape_uv);
  let radialOffset = .5 * l - inverseSqrt(max(1e-4, l));
  let polar_uv1 = vec2f(atg, localTime1 - radialOffset) * u.noiseScale;
  let polar_uv2 = vec2f(atg, localTime2 - radialOffset) * u.noiseScale;

  let noise1 = getNoise(shape_uv, polar_uv1, t);
  let noise2 = getNoise(shape_uv, polar_uv2, t);

  let noise = mix(noise1, noise2, timeBlend);

  shape_uv *= (.8 + 1.2 * noise);

  let ringShape = getRingShape(shape_uv);

  let mixer = ringShape * ringShape * (u.colorsCount - 1.);
  let idxLast = i32(u.colorsCount) - 1;
  var gradient = premultiply(u.colors[idxLast]);
  for (var i = idxLast - 1; i >= 0; i--) {
    let localT = clamp(mixer - f32(idxLast - i - 1), 0., 1.);
    gradient = mix(gradient, premultiply(u.colors[i]), localT);
  }

  var color = gradient.rgb * ringShape;
  var opacity = gradient.a * ringShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u.colorBack.a * (1. - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
