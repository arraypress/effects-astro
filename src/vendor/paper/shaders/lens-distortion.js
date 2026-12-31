/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's lens distortion shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, proceduralHash21, rotation2, valueNoise, grainOverlay } from '../wgsl.js';

/** The most times it reads the picture for a pixel. */
const maxSamples = 50;

/**
 * Lens distortion: a picture through a bad lens, smeared along a fan of copies whose colours come apart.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const lensDistortion = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** How far the copies reach, 0–1. */
		spread: 'f32',
		/** How far they crowd to one end, -1 to 1. */
		bias: 'f32',
		/** Which way they go, degrees, and how far that turns to away from the middle instead, 0–1. */
		angle: 'f32',
		perspective: 'f32',
		/** How many there are, 1–50. */
		count: 'f32',
		/** How far their colours come apart, 0–1, whether more so at the edges (-1) or in the middle (1), and which colours, 0–1. */
		dispersion: 'f32',
		dispersionShift: 'f32',
		dispersionColor: 'f32',
		/** How far the middle and the edges stay sharp, 0–1. */
		focusCenter: 'f32',
		focusEdges: 'f32',
		/** How far each copy is turned about the middle, -1 to 1. */
		swirl: 'f32',
		/** How far noise turns the way they go, 0–1, how fine it is, and which part of it. */
		noise: 'f32',
		noiseFrequency: 'f32',
		noiseOffset: 'f32',
		/** How far the lens bulges out, or in, -1 to 1, and how far it is a circle, 0–1. */
		lensBulge: 'f32',
		lensCircle: 'f32',
		/** How much grain breaks up the copies, 0–1. */
		grainMixer: 'f32',
		/** How much black and white grain lies over it, 0–1. */
		grainOverlay: 'f32',
		/** How far the picture is moved behind the lens, across and down, in its own sizes. */
		imageX: 'f32',
		imageY: 'f32',
	},
	textures: { image: 'linear' },
	shader: `
${declarePI}
${proceduralHash21}
${rotation2}
${valueNoise('hash21')}
${grainOverlay}

fn getUvFrame(uv: vec2f) -> f32 {
  let invAA = 1. / clamp(fwidth(uv), vec2f(1e-5), vec2f(.02));
  let lo = clamp(uv * invAA + .5, vec2f(0.), vec2f(1.));
  let hi = clamp((1. - uv) * invAA + .5, vec2f(0.), vec2f(1.));
  return lo.x * hi.x * lo.y * hi.y;
}

fn sampleOverWhite(uv: vec2f) -> vec4f {
  let img = textureSample(image, imageSampler, uv);
  let cover = img.a * getUvFrame(uv);
  let colorOverWhite = mix(vec3f(1.), img.rgb, cover);
  return vec4f(colorOverWhite, cover);
}

fn hueColor(hue: f32) -> vec3f {
  let turn = fract(hue + vec3f(0., 4., 2.) / 6.);
  let rgb = clamp(abs(turn * 6. - 3.) - 1., vec3f(0.), vec3f(1.));
  return rgb * rgb * (3. - 2. * rgb);
}

fn boxInradius() -> f32 {
  return .5 * min(u.imageAspectRatio, 1.);
}

fn boxOutradius() -> f32 {
  return .5 * length(vec2f(u.imageAspectRatio, 1.));
}

fn spreadReach() -> f32 {
  return .7 * pow(u.spread, 1.3 + 2.7 * u.spread);
}

fn innerCircleMask(radius: f32, inradius: f32) -> f32 {
  return 1. - smoothstep(.5 * inradius, 1.1 * inradius, radius);
}

fn dispersionCurve(t: f32, biasPow: f32) -> f32 {
  let mirroredT = select(t, 1. - t, u.bias < 0.);
  let curved = pow(mirroredT, biasPow);
  return select(curved, 1. - curved, u.bias < 0.);
}

// The way the copies go from a point: how far, across and down, and in z how strong that is, 0-1.
fn getSpread(fromCenter: vec2f, radius: f32, warpedUV: vec2f, edgeAA: f32, inradius: f32, outradius: f32, reach: f32) -> vec3f {
  let angleRad = radians(u.angle);
  let uniformDir = vec2f(cos(angleRad), sin(angleRad));

  let invInradius = 1. / inradius;
  var radialDir = fromCenter * invInradius;
  let maxLen = (outradius + reach) * invInradius;
  let radialLen = radius * invInradius;
  if (radialLen > maxLen) { radialDir *= maxLen / radialLen; }
  var spreadDir = mix(uniformDir, radialDir, u.perspective);

  let bandProximity = smoothstep(inradius * .8, inradius, radius);
  let lensCircleMaxing = bandProximity * u.lensCircle * u.lensCircle * u.lensCircle;
  spreadDir = mix(spreadDir, radialDir, lensCircleMaxing);

  let warpedAbs = abs(warpedUV - .5);
  let inner = mix(1., smoothstep(0., mix(inradius, outradius, u.focusCenter), radius), u.focusCenter);
  let boxDist = max(warpedAbs.x, warpedAbs.y) * 2.;
  let outer = mix(1., 1. - min(boxDist, 1.), u.focusEdges);
  var strength = inner * outer;

  strength *= mix(1., mix(.15, .03, max(-u.lensBulge, 0.)), lensCircleMaxing);

  let outside = max(warpedAbs - .5, vec2f(0.));
  let margin = max(reach * length(spreadDir) * (1. - u.lensCircle), edgeAA);
  strength *= 1. - smoothstep(0., margin, length(outside));

  var axis = spreadDir * (reach * strength);

  if (u.noise > 0.) {
    let turn = (valueNoise(fromCenter * u.noiseFrequency * 18. + u.noiseOffset * 30.) - .5) * 2. * u.noise;
    axis = rotate(axis, -turn);
  }

  axis.x /= u.imageAspectRatio;
  return vec3f(axis, strength);
}

// Where the lens moves a point to, from the middle, and in z what is left of the picture there: 0 past the rim of a bulge.
fn lensWarp(point: vec2f, radius: f32, inradius: f32) -> vec3f {
  if (u.lensBulge == 0. && u.lensCircle <= 0.) { return vec3f(point, 1.); }
  if (radius < 1e-5) { return vec3f(point, 1.); }

  var fromCenter = point;
  var bulgeFade = 1.;
  var r = radius;

  if (u.lensBulge != 0.) {
    let rn = radius / inradius;
    var bulge = abs(u.lensBulge);
    var map = 0.;
    if (u.lensBulge > 0.) {
      bulge *= 1.4;
      bulgeFade = 1. - smoothstep(1.45, 1.53, rn * bulge);
      map = tan(min(rn * bulge, 1.53)) / tan(bulge);
    } else {
      bulge *= 1.2;
      map = atan(rn * tan(bulge)) / bulge;
    }
    let bulgeScale = map / rn;
    fromCenter *= bulgeScale;
    r *= bulgeScale;
  }

  if (u.lensCircle > 0.) {
    let dir = fromCenter / max(r, 1e-5);
    let halfBox = vec2f(u.imageAspectRatio, 1.) * .5;
    let rBox = min(halfBox.x / max(abs(dir.x), 1e-4), halfBox.y / max(abs(dir.y), 1e-4));
    let band = inradius * mix(.03, .2, .5 * (u.lensBulge + 1.));
    let innerEdge = inradius - band;
    let over = smoothstep(0., 1., (r - innerEdge) / band);
    let g = r + (rBox - inradius) * pow(over, 14.);
    fromCenter = dir * mix(r, g, u.lensCircle);
  }

  return vec3f(fromCenter, bulgeFade);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = u.imageUV * vec3f(pos.xy, 1.);

  let invAspect = 1. / u.imageAspectRatio;
  let inradius = boxInradius();
  let outradius = boxOutradius();
  let reach = spreadReach();

  var fromCenter = uv - .5;
  fromCenter.x *= u.imageAspectRatio;
  let radius = length(fromCenter);

  let warp = lensWarp(fromCenter, radius, inradius);
  let warpedFromCenter = warp.xy;
  let bulgeFade = warp.z;
  let baseUV = vec2f(warpedFromCenter.x * invAspect, warpedFromCenter.y) + .5;

  let baseDerivative = fwidth(baseUV);
  let edgeAA = clamp(2. * max(baseDerivative.x, baseDerivative.y), .001, .02);

  let fan = getSpread(fromCenter, radius, baseUV, edgeAA, inradius, outradius, reach);
  var spreadAxis = fan.xy;
  let spreadStrength = fan.z;

  // how far the picture's coordinate moves a pixel, across and down
  let grainUV = (uv - .5) * (.8 / vec2f(length(u.imageUV[0]), length(u.imageUV[1]))) + .5;

  if (u.grainMixer > 0.) {
    let grainSeed = valueNoise(grainUV);
    let jit = fract(grainSeed * vec2f(157.31, 113.57)) * 2. - 1.;
    spreadAxis += jit * .3 * u.grainMixer * length(spreadAxis);
  }

  let count = floor(u.count);
  let countInteger = i32(count);

  let invCount = 1. / count;
  let invSpan = 1. / max(count - 1., 1.);
  let hueBase = u.dispersionColor + .5;
  let biasPower = 1. + 2. * abs(u.bias);
  let tapBias = .5 - vec2f(u.imageX, u.imageY);

  let centerAmount = clamp(1. - u.dispersionShift, 0., 1.);
  let edgesAmount = clamp(1. + u.dispersionShift, 0., 1.);
  let dispersion = u.dispersion * mix(edgesAmount, centerAmount, innerCircleMask(radius, inradius));
  let dispersionPower = pow(dispersion, .8);

  let warpedRadius = length(warpedFromCenter);
  let swirlAngle = u.swirl * .4 * PI * spreadStrength * u.spread * min(1., inradius / max(warpedRadius, 1e-4));

  var colorSum = vec3f(0.);
  var weightSum = vec3f(0.);
  var coverSum = 0.;

  for (var i = 0; i < ${maxSamples}; i++) {
    if (i >= countInteger) { break; }

    let layer = f32(i);
    let hue = hueBase + layer * invCount;

    var spread = layer * invSpan;
    if (u.bias != 0.) { spread = dispersionCurve(spread, biasPower); }

    // mix(axis, -axis, spread) is axis scaled by the signed position along the fan
    let fanPos = 1. - 2. * spread;
    var tapUV = baseUV + spreadAxis * fanPos - .5;

    if (u.swirl != 0.) {
      tapUV.x *= u.imageAspectRatio;
      tapUV = rotate(tapUV, swirlAngle * fanPos);
      tapUV.x *= invAspect;
    }

    let tap = sampleOverWhite(tapUV + tapBias);
    let weight = 1. - dispersionPower * hueColor(hue);

    colorSum += tap.rgb * weight;
    weightSum += weight;
    coverSum += tap.a;
  }

  let color = colorSum / max(weightSum, vec3f(1e-4));
  let coverAvg = coverSum * invCount;

  let ground = min(color.r, min(color.g, color.b));
  let alpha = max(coverAvg, 1. - ground);
  let premult = max(color - (1. - alpha), vec3f(0.));
  var result = vec4f(premult, alpha) * bulgeFade;

  if (u.grainOverlay > 0.) {
    let grain = getGrainOverlay(grainUV, u.grainOverlay);
    result = vec4f(mix(result.rgb, vec3f(grain.x) * result.a, .35 * grain.y * result.a), result.a);
  }
  return result;
}
`,
};
