/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's image dithering shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { proceduralHash21, bayer, fragCoord, uvFrame } from '../wgsl.js';

/**
 * Image dithering: a picture printed in square dots of a few colours.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const imageDithering = {
	uniforms: {
		/** Where a point is in the picture (../sizing.js). */
		imageUV: 'mat3x2f',
		/** Canvas pixels to a CSS one. */
		pixelRatio: 'f32',
		/** The dots, the ground, and the dots where the picture is brightest. */
		colorFront: 'vec4f',
		colorBack: 'vec4f',
		colorHighlight: 'vec4f',
		/** How the dots are placed: 1 at random, 2 to 4 by a Bayer matrix, of 2, 4 or 8 a side. */
		kind: 'f32',
		/** A dot's size, CSS pixels. */
		pxSize: 'f32',
		/** 1 to keep the picture's own colours. */
		originalColors: 'f32',
		/** 1 to swap its light and dark. */
		inverted: 'f32',
		/** How many steps there are from dark to light. */
		colorSteps: 'f32',
	},
	textures: { image: 'linear' },
	shader: `
${proceduralHash21}
${bayer}
${fragCoord}
${uvFrame}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {

  let pxSize = u.pxSize * u.pixelRatio;
  var pxSizeUV = fromBottom(pos) - .5 * u.res;
  pxSizeUV /= pxSize;
  let canvasPixelizedUV = (floor(pxSizeUV) + .5) * pxSize;
  // the middle of this pixel's dot, from the top left
  let dotPos = vec3f(.5 * u.res + vec2f(canvasPixelizedUV.x, -canvasPixelizedUV.y), 1.);

  let imageUV = u.imageUV * dotPos;
  let ditheringNoiseUV = canvasPixelizedUV;
  let picture = textureSampleLevel(image, imageSampler, imageUV, 0.);
  let frame = getUvFrame(imageUV, pxSize / u.res);

  var dithering = 0.0;

  var lum = dot(vec3f(.2126, .7152, .0722), picture.rgb);
  lum = select(lum, 1. - lum, u.inverted > .5);

  switch (i32(floor(u.kind))) {
    case 1: {
      dithering = step(hash21(ditheringNoiseUV), lum);
    }
    case 2: {
      dithering = getBayerValue(pxSizeUV, 2.);
    }
    case 3: {
      dithering = getBayerValue(pxSizeUV, 4.);
    }
    default: {
      dithering = getBayerValue(pxSizeUV, 8.);
    }
  }

  let colorSteps = max(floor(u.colorSteps), 1.);
  var color = vec3f(0.0);
  var opacity = 1.;

  dithering -= .5;
  var brightness = clamp(lum + dithering / colorSteps, 0.0, 1.0);
  brightness = mix(0.0, brightness, frame);
  brightness = mix(0.0, brightness, picture.a);
  var quantLum = floor(brightness * colorSteps + 0.5) / colorSteps;
  quantLum = mix(0.0, quantLum, frame);

  if (u.originalColors > .5) {
    let normColor = picture.rgb / max(lum, 0.001);
    color = normColor * quantLum;

    let quantAlpha = floor(picture.a * colorSteps + 0.5) / colorSteps;
    opacity = mix(quantLum, 1., quantAlpha);
  } else {
    var fgColor = u.colorFront.rgb * u.colorFront.a;
    var fgOpacity = u.colorFront.a;
    let bgColor = u.colorBack.rgb * u.colorBack.a;
    let bgOpacity = u.colorBack.a;
    let hlColor = u.colorHighlight.rgb * u.colorHighlight.a;
    let hlOpacity = u.colorHighlight.a;

    fgColor = mix(fgColor, hlColor, step(1.02 - .02 * u.colorSteps, brightness));
    fgOpacity = mix(fgOpacity, hlOpacity, step(1.02 - .02 * u.colorSteps, brightness));

    color = fgColor * quantLum;
    opacity = fgOpacity * quantLum;
    color += bgColor * (1.0 - opacity);
    opacity += bgOpacity * (1.0 - opacity);
  }

  return vec4f(color, opacity);
}
`,
};
