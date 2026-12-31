/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's Perlin noise shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { colorBandingFix } from '../wgsl.js';

/**
 * Perlin noise: moving noise in up to eight octaves, cut into two colours.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const perlinNoise = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The two colours. */
		colorFront: 'vec4f',
		colorBack: 'vec4f',
		/** Which of them has more room, 0–1: even at 0.5, more of the front above it. */
		proportion: 'f32',
		/** How soft the step between them is: 0 hard, 1 a gradient. */
		softness: 'f32',
		/** How many octaves there are, 1–8: each adds finer detail. */
		octaveCount: 'f32',
		/** How strong each is beside the one before, 0–1. */
		persistence: 'f32',
		/** How much finer. */
		lacunarity: 'f32',
	},
	shader: `
${colorBandingFix}

fn hash31(point: vec3f) -> f32 {
  var p = fract(point * 0.3183099) + 0.1;
  p += dot(p, p.yzx + 19.19);
  return fract(p.x * (p.y + p.z));
}

fn gradientPredefined(hash: f32) -> vec3f {
  let idx = i32(hash * 12.0) % 12;

  if (idx == 0) { return vec3f(1, 1, 0); }
  if (idx == 1) { return vec3f(-1, 1, 0); }
  if (idx == 2) { return vec3f(1, -1, 0); }
  if (idx == 3) { return vec3f(-1, -1, 0); }
  if (idx == 4) { return vec3f(1, 0, 1); }
  if (idx == 5) { return vec3f(-1, 0, 1); }
  if (idx == 6) { return vec3f(1, 0, -1); }
  if (idx == 7) { return vec3f(-1, 0, -1); }
  if (idx == 8) { return vec3f(0, 1, 1); }
  if (idx == 9) { return vec3f(0, -1, 1); }
  if (idx == 10) { return vec3f(0, 1, -1); }
  return vec3f(0, -1, -1);// idx == 11
}

fn interpolateSafe(v000: f32, v001: f32, v010: f32, v011: f32,
v100: f32, v101: f32, v110: f32, v111: f32, weight: vec3f) -> f32 {
  let t = clamp(weight, vec3f(0.0), vec3f(1.0));

  let v00 = mix(v000, v100, t.x);
  let v01 = mix(v001, v101, t.x);
  let v10 = mix(v010, v110, t.x);
  let v11 = mix(v011, v111, t.x);

  let v0 = mix(v00, v10, t.y);
  let v1 = mix(v01, v11, t.y);

  return mix(v0, v1, t.z);
}

fn fade(t: vec3f) -> vec3f {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn perlinNoise(point: vec3f, seed: f32) -> f32 {
  let position = point + vec3f(seed * 127.1, seed * 311.7, seed * 74.7);

  let i = floor(position);
  let f = fract(position);
  let h000 = hash31(i);
  let h001 = hash31(i + vec3f(0, 0, 1));
  let h010 = hash31(i + vec3f(0, 1, 0));
  let h011 = hash31(i + vec3f(0, 1, 1));
  let h100 = hash31(i + vec3f(1, 0, 0));
  let h101 = hash31(i + vec3f(1, 0, 1));
  let h110 = hash31(i + vec3f(1, 1, 0));
  let h111 = hash31(i + vec3f(1, 1, 1));
  let g000 = gradientPredefined(h000);
  let g001 = gradientPredefined(h001);
  let g010 = gradientPredefined(h010);
  let g011 = gradientPredefined(h011);
  let g100 = gradientPredefined(h100);
  let g101 = gradientPredefined(h101);
  let g110 = gradientPredefined(h110);
  let g111 = gradientPredefined(h111);
  let v000 = dot(g000, f - vec3f(0, 0, 0));
  let v001 = dot(g001, f - vec3f(0, 0, 1));
  let v010 = dot(g010, f - vec3f(0, 1, 0));
  let v011 = dot(g011, f - vec3f(0, 1, 1));
  let v100 = dot(g100, f - vec3f(1, 0, 0));
  let v101 = dot(g101, f - vec3f(1, 0, 1));
  let v110 = dot(g110, f - vec3f(1, 1, 0));
  let v111 = dot(g111, f - vec3f(1, 1, 1));

  return interpolateSafe(v000, v001, v010, v011, v100, v101, v110, v111, fade(f));
}

fn p_noise(position: vec3f, octaves: i32, persistence: f32, lacunarity: f32) -> f32 {
  var value = 0.0;
  var amplitude = 1.0;
  var frequency = 10.0;
  let octaveCount = clamp(octaves, 1, 8);

  for (var i = 0; i < octaveCount; i++) {
    let seed = f32(i) * 0.7319;
    value += perlinNoise(position * frequency, seed) * amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }
  return value;
}

fn get_max_amp(strength: f32, octaves: f32) -> f32 {
  let persistence = clamp(strength * 0.999, 0.0, 0.999);
  let octaveCount = clamp(octaves, 1.0, 8.0);

  return (1.0 - pow(persistence, octaveCount)) / max(1e-4, (1.0 - persistence));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = u.patternUV * vec3f(pos.xy, 1.);
  uv *= .5;

  let t = .2 * u.time;

  let p = vec3f(uv, t);

  let octCount = floor(u.octaveCount);
  let noise = p_noise(p, i32(octCount), u.persistence, u.lacunarity);

  let max_amp = get_max_amp(u.persistence, octCount);
  let noise_normalized = clamp((noise + max_amp) / max(1e-4, (2. * max_amp)) + (u.proportion - .5), 0.0, 1.0);
  let sharpness = clamp(u.softness, 0., 1.);
  let smooth_w = 0.5 * max(fwidth(noise_normalized), 0.001);
  let res = smoothstep(
  .5 - .5 * sharpness - smooth_w,
  .5 + .5 * sharpness + smooth_w,
  noise_normalized
  );

  let fgColor = u.colorFront.rgb * u.colorFront.a;
  let fgOpacity = u.colorFront.a;
  let bgColor = u.colorBack.rgb * u.colorBack.a;
  let bgOpacity = u.colorBack.a;

  var color = fgColor * res;
  var opacity = fgOpacity * res;

  color += bgColor * (1. - opacity);
  opacity += bgOpacity * (1. - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
