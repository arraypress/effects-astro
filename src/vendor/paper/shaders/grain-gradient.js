/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's grain gradient shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { simplexNoise, declarePI, rotation2, textureRandomizerR, valueNoise, proceduralHash11, premultiply } from '../wgsl.js';
import { simplexNoise, declarePI, rotation2, textureRandomizerR, proceduralHash11 } from '../shader-utils.js';

/** The most colours it takes. */
const maxColorCount = 7;

/**
 * Grain gradient: one of seven soft shapes, its colours broken into each other by grain.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const grainGradient = {
	uniforms: {
		/** Where a pixel is in the object and in the pattern (../sizing.js): the first three shapes are patterns, the others one object. */
		objectUV: 'mat3x2f',
		patternUV: 'mat3x2f',
		/** Their boxes, canvas pixels, and the pattern's before it is fitted. */
		objectBoxSize: 'vec2f',
		patternBoxSize: 'vec2f',
		responsiveBoxGivenSize: 'vec2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The shape's colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How soft the steps between them are: 0 hard, 1 a gradient. */
		softness: 'f32',
		/** How far grain breaks their edges, 0–1. */
		intensity: 'f32',
		/** How much grain lies over all of it, 0–1. */
		noise: 'f32',
		/** The shape: 1 wave, 2 dots, 3 truchet, 4 corners, 5 ripple, 6 blob, 7 sphere. */
		shape: 'f32',
		/** The sizing settings the grain is freed from, so it stays the same size whatever the shape's is. */
		fit: 'f32',
		scale: 'f32',
		rotation: 'f32',
		offsetX: 'f32',
		offsetY: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${simplexNoise}
${rotation2}
${textureRandomizerR}
${valueNoise('randomR')}
${premultiply}

// Three octaves at three scales; the last is of two points at once.
fn fbmR(p0: vec2f, p1: vec2f, p2: vec2f, p3: vec2f) -> vec3f {
  var n0 = p0;
  var n1 = p1;
  var n2 = p2;
  var n3 = p3;
  var amplitude = 0.2;
  var total = vec3f(0.);
  for (var i = 0; i < 3; i++) {
    n0 = rotate(n0, 0.3);
    n1 = rotate(n1, 0.3);
    n2 = rotate(n2, 0.3);
    n3 = rotate(n3, 0.3);
    total.x += valueNoise(n0) * amplitude;
    total.y += valueNoise(n1) * amplitude;
    total.z += valueNoise(n2) * amplitude;
    total.z += valueNoise(n3) * amplitude;
    n0 *= 1.99;
    n1 *= 1.99;
    n2 *= 1.99;
    n3 *= 1.99;
    amplitude *= 0.6;
  }
  return total;
}

${proceduralHash11}

fn truchet(uv: vec2f, index: f32) -> vec2f {
  let idx = fract(((index - .5) * 2.));
  if (idx > 0.75) {
    return vec2f(1.0) - uv;
  } else if (idx > 0.5) {
    return vec2f(1.0 - uv.x, uv.y);
  } else if (idx > 0.25) {
    return 1.0 - vec2f(1.0 - uv.x, uv.y);
  }
  return uv;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  const firstFrameOffset = 7.;
  var t = .1 * (u.time + firstFrameOffset);

  var shape_uv = vec2f(0.);
  var grain_uv = vec2f(0.);

  let r = u.rotation * PI / 180.;
  let graphicOffset = vec2f(-u.offsetX, u.offsetY);

  if (u.shape > 3.5) {
    shape_uv = u.objectUV * vec3f(pos.xy, 1.);
    grain_uv = shape_uv;

    // apply inverse transform to grain_uv so it respects the originXY
    grain_uv = rotate(grain_uv, -r);
    grain_uv *= u.scale;
    grain_uv -= graphicOffset;
    grain_uv *= u.objectBoxSize;
    grain_uv *= .7;
  } else {
    let pattern_uv = u.patternUV * vec3f(pos.xy, 1.);
    shape_uv = .5 * pattern_uv;
    grain_uv = 100. * pattern_uv;

    // apply inverse transform to grain_uv so it respects the originXY
    grain_uv = rotate(grain_uv, -r);
    grain_uv *= u.scale;
    if (u.fit > 0.) {
      grain_uv /= (u.responsiveBoxGivenSize.x / u.patternBoxSize.x);
    }
    let patternBoxScale = u.res / u.patternBoxSize;
    grain_uv -= graphicOffset / patternBoxScale;
    grain_uv *= 1.6;
  }

  var shape = 0.;

  if (u.shape < 1.5) {
    // Sine wave

    let wave = cos(.5 * shape_uv.x - 4. * t) * sin(1.5 * shape_uv.x + 2. * t) * (.75 + .25 * cos(6. * t));
    shape = 1. - smoothstep(-1., 1., shape_uv.y + wave);

  } else if (u.shape < 2.5) {
    // Grid (dots)

    let stripeIdx = floor(2. * shape_uv.x / TWO_PI);
    var rand = hash11(stripeIdx * 100.);
    rand = sign(rand - .5) * pow(4. * abs(rand), .3);
    shape = sin(shape_uv.x) * cos(shape_uv.y - 5. * rand * t);
    shape = pow(abs(shape), 4.);

  } else if (u.shape < 3.5) {
    // Truchet pattern

    var n2 = valueNoise(shape_uv * .4 - 3.75 * t);
    shape_uv.x += 10.;
    shape_uv *= .6;

    let tile = truchet(fract(shape_uv), randomR(floor(shape_uv)));

    let distance1 = length(tile);
    let distance2 = length(tile - vec2f(1.));

    n2 -= .5;
    n2 *= .1;
    shape = smoothstep(.2, .55, distance1 + n2) * (1. - smoothstep(.45, .8, distance1 - n2));
    shape += smoothstep(.2, .55, distance2 + n2) * (1. - smoothstep(.45, .8, distance2 - n2));

    shape = pow(shape, 1.5);

  } else if (u.shape < 4.5) {
    // Corners

    shape_uv *= .6;
    let outer = vec2f(.5);

    var bl = smoothstep(vec2f(0.), outer, shape_uv + vec2f(.1 + .1 * sin(3. * t), .2 - .1 * sin(5.25 * t)));
    var tr = smoothstep(vec2f(0.), outer, 1. - shape_uv);
    shape = 1. - bl.x * bl.y * tr.x * tr.y;

    shape_uv = -shape_uv;
    bl = smoothstep(vec2f(0.), outer, shape_uv + vec2f(.1 + .1 * sin(3. * t), .2 - .1 * cos(5.25 * t)));
    tr = smoothstep(vec2f(0.), outer, 1. - shape_uv);
    shape -= bl.x * bl.y * tr.x * tr.y;

    shape = 1. - smoothstep(0., 1., shape);

  } else if (u.shape < 5.5) {
    // Ripple

    shape_uv *= 2.;
    let dist = length(.4 * shape_uv);
    let waves = sin(pow(dist, 1.2) * 5. - 3. * t) * .5 + .5;
    shape = waves;

  } else if (u.shape < 6.5) {
    // Blob

    t *= 2.;

    let f1_traj = .25 * vec2f(1.3 * sin(t), .2 + 1.3 * cos(.6 * t + 4.));
    let f2_traj = .2 * vec2f(1.2 * sin(-t), 1.3 * sin(1.6 * t));
    let f3_traj = .25 * vec2f(1.7 * cos(-.6 * t), cos(-1.6 * t));
    let f4_traj = .3 * vec2f(1.4 * cos(.8 * t), 1.2 * sin(-.6 * t - 3.));

    shape = .5 * pow(1. - min(1., length(shape_uv + f1_traj)), 5.);
    shape += .5 * pow(1. - min(1., length(shape_uv + f2_traj)), 5.);
    shape += .5 * pow(1. - min(1., length(shape_uv + f3_traj)), 5.);
    shape += .5 * pow(1. - min(1., length(shape_uv + f4_traj)), 5.);

    shape = smoothstep(.0, .9, shape);
    let edge = smoothstep(.25, .3, shape);
    shape = mix(.0, shape, edge);

  } else {
    // Sphere

    shape_uv *= 2.;
    let d = 1. - pow(length(shape_uv), 2.);
    let position = vec3f(shape_uv, sqrt(max(d, 0.)));
    let lightPos = normalize(vec3f(cos(1.5 * t), .8, sin(1.25 * t)));
    shape = .5 + .5 * dot(lightPos, position);
    shape *= step(0., d);
  }

  let baseNoise = snoise(grain_uv * .5);
  let fbmVals = fbmR(
  .002 * grain_uv + 10.,
  .003 * grain_uv,
  .001 * grain_uv,
  rotate(.4 * grain_uv, 2.)
  );
  let grainDist = baseNoise * snoise(grain_uv * .2) - fbmVals.x - fbmVals.y;
  let rawNoise = .75 * baseNoise - fbmVals.z;
  let noise = clamp(rawNoise, 0., 1.);

  shape += u.intensity * 2. / u.colorsCount * (grainDist + .5);
  shape += u.noise * 10. / u.colorsCount * noise;

  let aa = fwidth(shape);

  shape = clamp(shape - .5 / u.colorsCount, 0., 1.);
  let totalShape = smoothstep(0., u.softness + 2. * aa, clamp(shape * u.colorsCount, 0., 1.));
  let mixer = shape * (u.colorsCount - 1.);

  let cntStop = i32(u.colorsCount) - 1;
  var gradient = premultiply(u.colors[0]);
  for (var i = 1; i < ${maxColorCount}; i++) {
    if (i > cntStop) { break; }

    var localT = clamp(mixer - f32(i - 1), 0., 1.);
    localT = smoothstep(.5 - .5 * u.softness - aa, .5 + .5 * u.softness + aa, localT);

    gradient = mix(gradient, premultiply(u.colors[i]), localT);
  }

  var color = gradient.rgb * totalShape;
  var opacity = gradient.a * totalShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1.0 - opacity);
  opacity = opacity + u.colorBack.a * (1.0 - opacity);

  return vec4f(color, opacity);
}
`,
};
