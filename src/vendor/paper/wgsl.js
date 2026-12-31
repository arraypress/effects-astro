/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of what Paper's shaders share (its shader utilities, and the functions several of them repeat),
 * changed by this package (@arraypress/effects-astro), under the Apache License 2.0 (LICENSE and NOTICE in this folder).
 */

/**
 * One of Paper's shaders, as its file gives it. The host (src/runtime/paper.gpu.js) hands it the settings it lists and no
 * others: Paper's own by their names (`type`, a word WGSL keeps for itself, is `kind`), `time`, `pixelRatio`,
 * `isImage`, `imageAspectRatio`, and what ./sizing.js works out.
 *
 * @typedef {object} PaperShader
 * @property {Record<string, string>} uniforms The settings it reads as `u.name`, with their WGSL types.
 * @property {Record<string, import('../../runtime/gpu.js').SamplerKind>} [textures] The pictures it reads: `image`, the person's own, and
 *   `noiseTexture`, the noise.
 * @property {(src: string) => Promise<{ pngBlob?: Blob, blob?: Blob }>} [prepare] Makes the picture it reads from the person's.
 * @property {string} shader Its WGSL: a fragment entry `fs`, giving out premultiplied colour.
 */

/** `PI` and `TWO_PI`. */
export const declarePI = `
const TWO_PI = 6.28318530718;
const PI = 3.14159265358979323846;
`;

/** `rotate(uv, th)`: a point turned about the origin, `th` in radians. */
export const rotation2 = `
fn rotate(uv: vec2f, th: f32) -> vec2f {
  return mat2x2f(cos(th), sin(th), -sin(th), cos(th)) * uv;
}
`;

/** `hash11(p)`: a random number, 0–1, from one. */
export const proceduralHash11 = `
fn hash11(x: f32) -> f32 {
  var p = fract(x * 0.3183099) + 0.1;
  p *= p + 19.19;
  return fract(p * p);
}
`;

/** `hash21(p)`: a random number, 0–1, from two. */
export const proceduralHash21 = `
fn hash21(point: vec2f) -> f32 {
  var p = fract(point * vec2f(0.3183099, 0.3678794)) + 0.1;
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}
`;

/** `hash22(p)`: two random numbers, 0–1, from two. */
export const proceduralHash22 = `
fn hash22(point: vec2f) -> vec2f {
  var p = fract(point * vec2f(0.3183099, 0.3678794)) + 0.1;
  p += dot(p, p.yx + 19.19);
  return fract(vec2f(p.x * p.y, p.x + p.y));
}
`;

/** `randomR(p)`: a cell's random number, 0–1, from the red of the noise picture (`noiseTexture`). */
export const textureRandomizerR = `
fn randomR(p: vec2f) -> f32 {
  let uv = floor(p) / 100. + .5;
  return textureSampleLevel(noiseTexture, noiseTextureSampler, fract(uv), 0.).r;
}
`;

/** `randomG(p)`: another, from its green. */
export const textureRandomizerG = `
fn randomG(p: vec2f) -> f32 {
  let uv = floor(p) / 100. + .5;
  return textureSampleLevel(noiseTexture, noiseTextureSampler, fract(uv), 0.).g;
}
`;

/** `randomGB(p)`: two at once, from its green and blue. */
export const textureRandomizerGB = `
fn randomGB(p: vec2f) -> vec2f {
  let uv = floor(p) / 100. + .5;
  return textureSampleLevel(noiseTexture, noiseTextureSampler, fract(uv), 0.).gb;
}
`;

/**
 * `valueNoise(st)`: smooth noise, 0–1, between the random numbers of a point's four neighbours.
 *
 * @param {'hash21' | 'randomR' | 'randomG'} random Where those come from: one of the functions here, which the shader has too.
 * @returns {string} The WGSL.
 */
export const valueNoise = (random) => `
fn valueNoise(st: vec2f) -> f32 {
  let i = floor(st);
  let f = fract(st);
  let a = ${random}(i);
  let b = ${random}(i + vec2f(1.0, 0.0));
  let c = ${random}(i + vec2f(0.0, 1.0));
  let d = ${random}(i + vec2f(1.0, 1.0));
  let w = f * f * (3.0 - 2.0 * f);
  let x1 = mix(a, b, w.x);
  let x2 = mix(c, d, w.x);
  return mix(x1, x2, w.y);
}
`;

/**
 * `getGrainOverlay(grainUV, amount)`: the grain laid over a finished picture, at a point of it: its tone (0 black, 1
 * white) and how strong it is there. Needs `rotate` and `valueNoise`.
 */
export const grainOverlay = `
fn getGrainOverlay(grainUV: vec2f, amount: f32) -> vec2f {
  var grain = valueNoise(rotate(grainUV, 1.) + vec2f(3.));
  grain = mix(grain, valueNoise(rotate(grainUV, 2.) + vec2f(-1.)), .5);
  grain = pow(grain, 1.3);

  let grainV = grain * 2. - 1.;
  return vec2f(step(0., grainV), pow(amount * abs(grainV), .8));
}
`;

/** `snoise(v)`: simplex noise, about -1 to 1. */
export const simplexNoise = `
fn mod289(x: vec3f) -> vec3f { return x - 289.0 * floor(x / 289.0); }
fn permute(x: vec3f) -> vec3f { return mod289(((x * 34.0) + 1.0) * x); }
fn snoise(v: vec2f) -> f32 {
  const C = vec4f(0.211324865405187, 0.366025403784439,
    -0.577350269189626, 0.024390243902439);
  var i = floor(v + dot(v, C.yy));
  let x0 = v - i + dot(i, C.xx);
  let i1 = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), x0.x > x0.y);
  let x1 = x0 + C.xx - i1;
  let x2 = x0 + C.zz;
  i = mod289(vec3f(i, 0.0)).xy;
  let p = permute(permute(i.y + vec3f(0.0, i1.y, 1.0))
    + i.x + vec3f(0.0, i1.x, 1.0));
  var m = max(0.5 - vec3f(dot(x0, x0), dot(x1, x1),
      dot(x2, x2)), vec3f(0.0));
  m = m * m;
  m = m * m;
  let x = 2.0 * fract(p * C.www) - 1.0;
  let h = abs(x) - 0.5;
  let ox = floor(x + 0.5);
  let a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  let g = a0 * vec3f(x0.x, x1.x, x2.x) + h * vec3f(x0.y, x1.y, x2.y);
  return 130.0 * dot(m, g);
}
`;

/** `getBayerValue(uv, size)`: the ordered-dither threshold, 0–1, at a point of a tiled `size` × `size` matrix (2, 4 or 8): each is made of the one before. */
export const bayer = `
fn bayer2x2(cell: vec2f) -> f32 { return fract(cell.x * .5 + cell.y * cell.y * .75); }
fn getBayerValue(uv: vec2f, size: f32) -> f32 {
  let pos = floor(fract(uv / size) * size);
  var value = bayer2x2(pos);
  if (size > 2.) { value += bayer2x2(floor(pos / 2.)) / 4.; }
  if (size > 4.) { value += bayer2x2(floor(pos / 4.)) / 16.; }
  return value;
}
`;

/** `lst(edge0, edge1, x)`: `smoothstep` without the easing; its edges may run backwards. */
export const linearStep = `
fn lst(edge0: f32, edge1: f32, x: f32) -> f32 {
  return clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
}
`;

/** `premultiply(c)`: a colour setting as the shaders mix them. */
export const premultiply = `
fn premultiply(c: vec4f) -> vec4f { return vec4f(c.rgb * c.a, c.a); }
`;

/** `fromBottom(pos)`: a pixel's place with its height from the bottom, as Paper's shaders measure it. */
export const fragCoord = `
fn fromBottom(pos: vec4f) -> vec2f { return vec2f(pos.x, u.res.y - pos.y); }
`;

/** `colorBandingFix(pos)`: noise of half a level either way, to add to a smooth colour so it shows no bands. Has `fromBottom`. */
export const colorBandingFix = `${fragCoord}
fn colorBandingFix(pos: vec4f) -> f32 {
  return 1. / 256. * (fract(sin(dot(.014 * fromBottom(pos), vec2f(12.9898, 78.233))) * 43758.5453123) - .5);
}
`;
