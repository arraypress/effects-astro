/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's pulsing border shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, textureRandomizerG, textureRandomizerGB, valueNoise, colorBandingFix } from '../wgsl.js';
import { declarePI, textureRandomizerGB, colorBandingFix } from '../shader-utils.js';

/** The most colours it takes, and the most spots of each. */
const maxColorCount = 5;
const maxSpots = 4;

/**
 * Pulsing border: spots of light running round the edge of a rounded box, with smoke coming off it.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const pulsingBorder = {
	uniforms: {
		/** Where a pixel is in the box, and in the pattern the smoke is made of (../sizing.js). */
		responsiveUV: 'mat3x2f',
		patternUV: 'mat3x2f',
		/** The box, canvas pixels. */
		responsiveBoxGivenSize: 'vec2f',
		/** Seconds. */
		time: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** The spots' colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How round the corners are, 0–1. */
		roundness: 'f32',
		/** How thick the border is, 0–1. */
		thickness: 'f32',
		/** How far it is from each edge, 0–1 of the box. */
		marginLeft: 'f32',
		marginRight: 'f32',
		marginTop: 'f32',
		marginBottom: 'f32',
		/** 0 for the box's own proportions, 1 for a square. */
		aspectRatio: 'f32',
		/** How soft its edges are, 0–1. */
		softness: 'f32',
		/** How bright the spots are, 0–1. */
		intensity: 'f32',
		/** How they land on each other: 0 laid over, 1 added up. */
		bloom: 'f32',
		/** How long each is, 0–1, and how many of each colour there are. */
		spotSize: 'f32',
		spots: 'f32',
		/** How much it all beats, 0–1. */
		pulse: 'f32',
		/** How much smoke comes off it, 0–1, and the size of its clouds. */
		smoke: 'f32',
		smokeSize: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${colorBandingFix}

fn beat(time: f32) -> f32 {
  let first = pow(abs(sin(time * TWO_PI)), 10.);
  let second = pow(abs(sin((time - .15) * TWO_PI)), 10.);

  return clamp(first + 0.6 * second, 0.0, 1.0);
}

fn roundedBox(uv: vec2f, halfSize: vec2f, distance: f32, cornerDistance: f32, thickness: f32, softness: f32) -> f32 {
  let borderDistance = abs(distance);
  var aa = 2. * fwidth(distance);
  var border = 1. - smoothstep(min(mix(thickness, -thickness, softness), thickness + aa), max(mix(thickness, -thickness, softness), thickness + aa), borderDistance);
  var cornerFadeCircles = 0.;
  cornerFadeCircles = mix(1., cornerFadeCircles, smoothstep(0., 1., length((uv + halfSize) / thickness)));
  cornerFadeCircles = mix(1., cornerFadeCircles, smoothstep(0., 1., length((uv - vec2f(-halfSize.x, halfSize.y)) / thickness)));
  cornerFadeCircles = mix(1., cornerFadeCircles, smoothstep(0., 1., length((uv - vec2f(halfSize.x, -halfSize.y)) / thickness)));
  cornerFadeCircles = mix(1., cornerFadeCircles, smoothstep(0., 1., length((uv - halfSize) / thickness)));
  aa = fwidth(cornerDistance);
  var cornerFade = smoothstep(0., mix(aa, thickness, softness), cornerDistance);
  cornerFade *= cornerFadeCircles;
  border += cornerFade;
  return border;
}

${textureRandomizerGB}
${textureRandomizerG}
${valueNoise('randomG')}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  const firstFrameOffset = 109.;
  let t = 1.2 * (u.time + firstFrameOffset);

  var borderUV = u.responsiveUV * vec3f(pos.xy, 1.);
  let pulse = u.pulse * beat(.18 * u.time);

  let canvasRatio = u.responsiveBoxGivenSize.x / u.responsiveBoxGivenSize.y;
  var halfSize = vec2f(.5);
  borderUV.x *= max(canvasRatio, 1.);
  borderUV.y /= min(canvasRatio, 1.);
  halfSize.x *= max(canvasRatio, 1.);
  halfSize.y /= min(canvasRatio, 1.);

  var mL = u.marginLeft;
  var mR = u.marginRight;
  var mT = u.marginTop;
  var mB = u.marginBottom;
  var mX = mL + mR;
  var mY = mT + mB;

  if (u.aspectRatio > 0.) {
    let shapeRatio = canvasRatio * (1. - mX) / max(1. - mY, 1e-6);
    let freeX = select(0., (1. - mX) * (1. - 1. / max(abs(shapeRatio), 1e-6)), shapeRatio > 1.);
    let freeY = select(0., (1. - mY) * (1. - shapeRatio), shapeRatio < 1.);
    mL += freeX * 0.5;
    mR += freeX * 0.5;
    mT += freeY * 0.5;
    mB += freeY * 0.5;
    mX = mL + mR;
    mY = mT + mB;
  }

  let thickness = .5 * u.thickness * min(halfSize.x, halfSize.y);

  halfSize.x *= (1. - mX);
  halfSize.y *= (1. - mY);

  let centerShift = vec2f(
  (mL - mR) * max(canvasRatio, 1.) * 0.5,
  (mB - mT) / min(canvasRatio, 1.) * 0.5
  );

  borderUV -= centerShift;
  halfSize -= mix(thickness, 0., u.softness);

  let radius = mix(0., min(halfSize.x, halfSize.y), u.roundness);
  let d = abs(borderUV) - halfSize + radius;
  let outsideDistance = length(max(d, vec2f(.0001))) - radius;
  let insideDistance = min(max(d.x, d.y), .0001);
  let cornerDistance = abs(min(max(d.x, d.y) - .45 * radius, .0));
  let distance = outsideDistance + insideDistance;

  let borderThickness = mix(thickness, 3. * thickness, u.softness);
  var border = roundedBox(borderUV, halfSize, distance, cornerDistance, borderThickness, u.softness);
  border = pow(border, 1. + u.softness);

  let smokeUV = .3 * u.smokeSize * (u.patternUV * vec3f(pos.xy, 1.));
  var smoke = clamp(3. * valueNoise(2.7 * smokeUV + .5 * t), 0., 1.);
  smoke -= valueNoise(3.4 * smokeUV - .5 * t);
  var smokeThickness = thickness + .2;
  smokeThickness = min(.4, max(smokeThickness, .1));
  smoke *= roundedBox(borderUV, halfSize, distance, cornerDistance, smokeThickness, 1.);
  smoke = 30. * smoke * smoke;
  smoke *= mix(0., .5, pow(u.smoke, 2.));
  smoke *= mix(1., pulse, u.pulse);
  smoke = clamp(smoke, 0., 1.);
  border += smoke;

  border = clamp(border, 0., 1.);

  var blendColor = vec3f(0.);
  var blendAlpha = 0.;
  var addColor = vec3f(0.);
  var addAlpha = 0.;

  let bloom = 4. * u.bloom;
  let intensity = 1. + (1. + 4. * u.softness) * u.intensity;

  let angle = atan2(borderUV.y, borderUV.x) / TWO_PI;

  for (var colorIdx = 0; colorIdx < ${maxColorCount}; colorIdx++) {
    if (colorIdx >= i32(u.colorsCount)) { break; }
    let colorIdxF = f32(colorIdx);

    let c = u.colors[colorIdx].rgb * u.colors[colorIdx].a;
    let a = u.colors[colorIdx].a;

    for (var spotIdx = 0; spotIdx < ${maxSpots}; spotIdx++) {
      if (spotIdx >= i32(u.spots)) { break; }
      let spotIdxF = f32(spotIdx);

      let randVal = randomGB(vec2f(spotIdxF * 10. + 2., 40. + colorIdxF));

      var time = (.1 + .15 * abs(sin(spotIdxF * (2. + colorIdxF)) * cos(spotIdxF * (2. + 2.5 * colorIdxF)))) * t + randVal.x * 3.;
      time *= mix(1., -1., step(.5, randVal.y));

      var mask = .5 + .5 * mix(
      sin(t + spotIdxF * (5. - 1.5 * colorIdxF)),
      cos(t + spotIdxF * (3. + 1.3 * colorIdxF)),
      step(colorIdxF % 2., .5)
      );

      let p = clamp(2. * u.pulse - randVal.x, 0., 1.);
      mask = mix(mask, pulse, p);

      let atg1 = fract(angle + time);
      var spotSize = .05 + .6 * pow(u.spotSize, 2.) + .05 * randVal.x;
      spotSize = mix(spotSize, .1, p);
      var sector = smoothstep(.5 - spotSize, .5, atg1) * (1. - smoothstep(.5, .5 + spotSize, atg1));

      sector *= mask;
      sector *= border;
      sector *= intensity;
      sector = clamp(sector, 0., 1.);

      let srcColor = c * sector;
      let srcAlpha = a * sector;

      blendColor += ((1. - blendAlpha) * srcColor);
      blendAlpha = blendAlpha + (1. - blendAlpha) * srcAlpha;
      addColor += srcColor;
      addAlpha += srcAlpha;
    }
  }

  let accumColor = mix(blendColor, addColor, bloom);
  var accumAlpha = mix(blendAlpha, addAlpha, bloom);
  accumAlpha = clamp(accumAlpha, 0., 1.);

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  let color = accumColor + (1. - accumAlpha) * bgColor + colorBandingFix(pos);
  let opacity = accumAlpha + (1. - accumAlpha) * u.colorBack.a;

  return vec4f(color, opacity);
}
`,
};
