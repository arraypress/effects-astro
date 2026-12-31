/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's fluted glass shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, proceduralHash21, valueNoise, grainOverlay, premultiply, fragCoord } from '../wgsl.js';
import { declarePI, rotation2, proceduralHash21 } from '../shader-utils.js';

/** The most pixels either side of one its blur reads. */
const maxRadius = 50;

/**
 * Fluted glass: a picture seen through ribbed glass, with the ribs' shadows and highlights.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const flutedGlass = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** Canvas pixels to a CSS one. */
		pixelRatio: 'f32',
		/** What shows where the picture doesn't, and the ribs' shadows and highlights. */
		colorBack: 'vec4f',
		colorShadow: 'vec4f',
		colorHighlight: 'vec4f',
		/** How wide the ribs are, 0–1. */
		size: 'f32',
		/** How strong their shadows are, 0–1. */
		shadows: 'f32',
		/** Which way they run, degrees. */
		angle: 'f32',
		/** How far the picture is drawn out along them, 0–1. */
		stretch: 'f32',
		/** Their shape: 1 lines, 2 lines of two widths, 3 waves, 4 zigzags, 5 a pattern of lenses. */
		shape: 'f32',
		/** How far they bend the picture, 0–1. */
		distortion: 'f32',
		/** How strong the highlights along their edges are, 0–1. */
		highlights: 'f32',
		/** How they bend it: 1 prism, 2 lens, 3 contour, 4 cascade, 5 flat. */
		distortionShape: 'f32',
		/** How far each moves it sideways, -1 to 1. */
		shift: 'f32',
		/** How far they blur it, 0–1. */
		blur: 'f32',
		/** How far its edges are bent and softened, 0–1. */
		edges: 'f32',
		/** How far the glass stops short of each side, 0–1 of the canvas. */
		marginLeft: 'f32',
		marginRight: 'f32',
		marginTop: 'f32',
		marginBottom: 'f32',
		/** How much grain breaks up the bending, 0–1. */
		grainMixer: 'f32',
		/** How much black and white grain lies over it, 0–1. */
		grainOverlay: 'f32',
	},
	textures: { image: 'linear' },
	shader: `
// the picture is read inside a branch that varies from pixel to pixel: the blur stops where the glass does
diagnostic(off, derivative_uniformity);

${declarePI}
${rotation2}
${proceduralHash21}
${valueNoise('hash21')}
${grainOverlay}
${premultiply}
${fragCoord}

fn getUvFrame(uv: vec2f, softness: f32) -> f32 {
  let aax = 2. * fwidth(uv.x);
  let aay = 2. * fwidth(uv.y);
  let left   = smoothstep(0., aax + softness, uv.x);
  let right  = 1. - smoothstep(1. - softness - aax, 1., uv.x);
  let bottom = smoothstep(0., aay + softness, uv.y);
  let top    = 1. - smoothstep(1. - softness - aay, 1., uv.y);
  return left * right * bottom * top;
}

// The picture, smoothed. How small a copy of it is read goes by how far its coordinate moves from pixel to pixel here.
fn getBlur(uv: vec2f, texelSize: vec2f, dir: vec2f, sigma: f32) -> vec4f {
  if (sigma <= .5) { return textureSample(image, imageSampler, uv); }
  let radius = i32(min(f32(${maxRadius}), ceil(3.0 * sigma)));

  let twoSigma2 = 2.0 * sigma * sigma;
  let gaussianNorm = 1.0 / sqrt(TWO_PI * sigma * sigma);

  var sum = premultiply(textureSample(image, imageSampler, uv)) * gaussianNorm;
  var weightSum = gaussianNorm;

  for (var i = 1; i <= ${maxRadius}; i++) {
    if (i > radius) { break; }

    let x = f32(i);
    let w = exp(-(x * x) / twoSigma2) * gaussianNorm;

    let offset = dir * texelSize * x;
    let s1 = premultiply(textureSample(image, imageSampler, uv + offset));
    let s2 = premultiply(textureSample(image, imageSampler, uv - offset));

    sum += (s1 + s2) * w;
    weightSum += 2.0 * w;
  }

  let result = sum / weightSum;
  if (result.a > 0.) {
    return vec4f(result.rgb / result.a, result.a);
  }

  return result;
}

fn rotateAspect(point: vec2f, a: f32, aspect: f32) -> vec2f {
  var p = point;
  p.x *= aspect;
  p = rotate(p, a);
  p.x /= aspect;
  return p;
}

fn smoothFract(x: f32) -> f32 {
  let f = fract(x);
  let w = fwidth(x);

  let edge = abs(f - 0.5) - 0.5;
  let band = smoothstep(-w, w, edge);

  return mix(f, 1.0 - f, band);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {

  let patternRotation = -u.angle * PI / 180.;
  let patternSize = mix(200., 5., u.size);

  let imageUV = u.imageUV * vec3f(pos.xy, 1.);
  var uv = imageUV;

  let uvMask = fromBottom(pos) / u.res;
  let sw = vec2f(.005);
  let margins = vec4f(u.marginLeft, u.marginTop, u.marginRight, u.marginBottom);
  let mask =
  smoothstep(margins[0], margins[0] + sw.x, uvMask.x + sw.x) *
  smoothstep(margins[2], margins[2] + sw.x, 1.0 - uvMask.x + sw.x) *
  smoothstep(margins[1], margins[1] + sw.y, uvMask.y + sw.y) *
  smoothstep(margins[3], margins[3] + sw.y, 1.0 - uvMask.y + sw.y);
  let maskOuter =
  smoothstep(margins[0] - sw.x, margins[0], uvMask.x + sw.x) *
  smoothstep(margins[2] - sw.x, margins[2], 1.0 - uvMask.x + sw.x) *
  smoothstep(margins[1] - sw.y, margins[1], uvMask.y + sw.y) *
  smoothstep(margins[3] - sw.y, margins[3], 1.0 - uvMask.y + sw.y);
  let maskStroke = maskOuter - mask;
  let maskInner =
  smoothstep(margins[0] - 2. * sw.x, margins[0], uvMask.x) *
  smoothstep(margins[2] - 2. * sw.x, margins[2], 1.0 - uvMask.x) *
  smoothstep(margins[1] - 2. * sw.y, margins[1], uvMask.y) *
  smoothstep(margins[3] - 2. * sw.y, margins[3], 1.0 - uvMask.y);
  let maskStrokeInner = maskInner - mask;

  uv -= .5;
  uv *= patternSize;
  uv = rotateAspect(uv, patternRotation, u.imageAspectRatio);

  var curve = 0.;
  let patternY = uv.y / u.imageAspectRatio;
  if (u.shape > 4.5) {
    // pattern
    curve = .5 + .5 * sin(.5 * PI * uv.x) * cos(.5 * PI * patternY);
  } else if (u.shape > 3.5) {
    // zigzag
    curve = 10. * abs(fract(.1 * patternY) - .5);
  } else if (u.shape > 2.5) {
    // wave
    curve = 4. * sin(.23 * patternY);
  } else if (u.shape > 1.5) {
    // lines irregular
    curve = .5 + .5 * sin(.5 * uv.x) * sin(1.7 * uv.x);
  } else {
    // lines
  }

  let UvToFract = uv + curve;
  var fractOrigUV = fract(uv);
  var floorOrigUV = floor(uv);

  var x = smoothFract(UvToFract.x);
  let xNonSmooth = fract(UvToFract.x) + .0001;

  var highlightsWidth = 2. * max(.001, fwidth(UvToFract.x));
  highlightsWidth += 2. * maskStrokeInner;
  var highlights = smoothstep(0., highlightsWidth, xNonSmooth);
  highlights *= 1. - smoothstep(1. - highlightsWidth, 1., xNonSmooth);
  highlights = 1. - highlights;
  highlights *= u.highlights;
  highlights = clamp(highlights, 0., 1.);
  highlights *= mask;

  var shadows = pow(x, 1.3);
  var distortion = 0.;
  var fadeX = 1.;
  var frameFade = 0.;

  var aa = fwidth(xNonSmooth);
  aa = max(aa, fwidth(uv.x));
  aa = max(aa, fwidth(UvToFract.x));
  aa = max(aa, .0001);

  if (u.distortionShape == 1.) {
    distortion = -pow(1.5 * x, 3.);
    distortion += (.5 - u.shift);

    frameFade = pow(1.5 * x, 3.);
    aa = max(.2, aa);
    aa += mix(.2, 0., u.size);
    fadeX = smoothstep(0., aa, xNonSmooth) * (1. - smoothstep(1. - aa, 1., xNonSmooth));
    distortion = mix(.5, distortion, fadeX);
  } else if (u.distortionShape == 2.) {
    distortion = 2. * pow(x, 2.);
    distortion -= (.5 + u.shift);

    frameFade = pow(abs(x - .5), 4.);
    aa = max(.2, aa);
    aa += mix(.2, 0., u.size);
    fadeX = smoothstep(0., aa, xNonSmooth) * (1. - smoothstep(1. - aa, 1., xNonSmooth));
    distortion = mix(.5, distortion, fadeX);
    frameFade = mix(1., frameFade, .5 * fadeX);
  } else if (u.distortionShape == 3.) {
    distortion = pow(abs(2. * (xNonSmooth - .5)), 6.);
    distortion -= .25;
    distortion -= u.shift;

    frameFade = 1. - 2. * pow(abs(x - .4), 2.);
    aa = .15;
    aa += mix(.1, 0., u.size);
    fadeX = smoothstep(0., aa, xNonSmooth) * (1. - smoothstep(1. - aa, 1., xNonSmooth));
    frameFade = mix(1., frameFade, fadeX);

  } else if (u.distortionShape == 4.) {
    x = xNonSmooth;
    distortion = sin((x + .25) * TWO_PI);
    shadows = .5 + .5 * asin(distortion) / (.5 * PI);
    distortion *= .5;
    distortion -= u.shift;
    frameFade = .5 + .5 * sin(x * TWO_PI);
  } else if (u.distortionShape == 5.) {
    distortion -= pow(abs(x), .2) * x;
    distortion += .33;
    distortion -= 3. * u.shift;
    distortion *= .33;

    frameFade = .3 * (smoothstep(.0, 1., x));
    shadows = pow(x, 2.5);

    aa = max(.1, aa);
    aa += mix(.1, 0., u.size);
    fadeX = smoothstep(0., aa, xNonSmooth) * (1. - smoothstep(1. - aa, 1., xNonSmooth));
    distortion *= fadeX;
  }

  var grainUV = imageUV - .5;
  // how far the picture's coordinate moves a pixel, across and down
  grainUV *= (.8 / vec2f(length(u.imageUV[0]), length(u.imageUV[1])));
  grainUV += .5;
  if (u.grainMixer > 0.) {
    var grain = valueNoise(grainUV);
    grain = smoothstep(.4, .7, grain);
    grain *= u.grainMixer;
    distortion = mix(distortion, 0., grain);
  }

  shadows = min(shadows, 1.);
  shadows += maskStrokeInner;
  shadows *= mask;
  shadows = min(shadows, 1.);
  shadows *= pow(u.shadows, 2.);
  shadows = clamp(shadows, 0., 1.);

  distortion *= 3. * u.distortion;
  frameFade *= u.distortion;

  fractOrigUV.x += distortion;
  floorOrigUV = rotateAspect(floorOrigUV, -patternRotation, u.imageAspectRatio);
  fractOrigUV = rotateAspect(fractOrigUV, -patternRotation, u.imageAspectRatio);

  uv = (floorOrigUV + fractOrigUV) / patternSize;
  uv += pow(maskStroke, 4.);

  uv += vec2f(.5);

  uv = mix(imageUV, uv, smoothstep(0., .7, mask));
  var blur = mix(0., 50., u.blur);
  blur = mix(0., blur, smoothstep(.5, 1., mask));

  var edgeDistortion = mix(.0, .04, u.edges);
  edgeDistortion += .06 * frameFade * u.edges;
  edgeDistortion *= mask;
  let frame = getUvFrame(uv, edgeDistortion);

  var stretch = 1. - smoothstep(0., .5, xNonSmooth) * (1. - smoothstep(1. - .5, 1., xNonSmooth));
  stretch = pow(stretch, 2.);
  stretch *= mask;
  stretch *= getUvFrame(uv, .1 + .05 * mask * frameFade);
  uv.y = mix(uv.y, .5, u.stretch * stretch);

  let picture = premultiply(getBlur(uv, 1. / u.res / u.pixelRatio, vec2f(0., 1.), blur));
  let backColor = premultiply(u.colorBack);
  let highlightColor = premultiply(u.colorHighlight);
  let shadowColor = u.colorShadow;

  var color = highlightColor.rgb * highlights;
  var opacity = highlightColor.a * highlights;

  shadows = mix(shadows * shadowColor.a, 0., highlights);
  color = mix(color, shadowColor.rgb * shadowColor.a, .5 * shadows);
  color += .5 * pow(shadows, .5) * shadowColor.rgb;
  opacity += shadows;
  color = clamp(color, vec3f(0.), vec3f(1.));
  opacity = clamp(opacity, 0., 1.);

  color += picture.rgb * (1. - opacity) * frame;
  opacity += picture.a * (1. - opacity) * frame;

  color += backColor.rgb * (1. - opacity);
  opacity += backColor.a * (1. - opacity);

  if (u.grainOverlay > 0.) {
    let grain = getGrainOverlay(grainUV, u.grainOverlay);
    let strength = grain.y * mask;
    color = mix(color, vec3f(grain.x), .35 * strength);

    opacity += .5 * strength;
  }
  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
