/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's spiral shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { simplexNoise, declarePI, colorBandingFix } from '../wgsl.js';

/**
 * Spiral: two colours winding out from a point side by side, clean or bent, one of them tapered or roughened.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const spiral = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js). */
		patternUV: 'mat3x2f',
		/** Seconds. */
		time: 'f32',
		/** The two colours. */
		colorBack: 'vec4f',
		colorFront: 'vec4f',
		/** How the turns are spaced, 0–1: even at 1, wider further out below it. */
		density: 'f32',
		/** How far waves bend them, 0–1. */
		distortion: 'f32',
		/** How much of a turn the front colour takes, 0–1: the back one's line has the rest. */
		strokeWidth: 'f32',
		/** How round that line's inner end is, 0–1. */
		strokeCap: 'f32',
		/** How far it thins on its way out, 0–1. */
		strokeTaper: 'f32',
		/** How far noise moves the edges, 0–1, and how fine that noise is. */
		noise: 'f32',
		noiseFrequency: 'f32',
		/** How soft the edges are, 0–1. */
		softness: 'f32',
	},
	shader: `
${declarePI}
${simplexNoise}
${colorBandingFix}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = 2. * (u.patternUV * vec3f(pos.xy, 1.));

  let t = u.time;
  var l = length(uv);
  let density = clamp(u.density, 0., 1.);
  l = pow(max(l, 1e-6), density);
  let angle = atan2(uv.y, uv.x) - t;
  var angleNormalised = angle / TWO_PI;

  if (u.noise > 0.) {
    angleNormalised += .125 * u.noise * snoise(16. * pow(u.noiseFrequency, 3.) * uv);
  }

  var offset = l + angleNormalised;
  offset -= u.distortion * (sin(4. * l - .5 * t) * cos(PI + l + .5 * t));
  let stripe = fract(offset);

  let shape = 2. * abs(stripe - .5);
  var width = 1. - clamp(u.strokeWidth, .005 * u.strokeTaper, 1.);

  let wCap = mix(width, (1. - stripe) * (1. - step(.5, stripe)), (1. - clamp(l, 0., 1.)));
  width = mix(width, wCap, u.strokeCap);
  width *= (1. - clamp(u.strokeTaper, 0., 1.) * l);

  let fw = fwidth(offset);
  let fwMult = 4. - 3. * (smoothstep(.05, .4, 2. * u.strokeWidth) * smoothstep(.05, .4, 2. * (1. - u.strokeWidth)));
  var pixelSize = mix(fwMult * fw, fwidth(shape), clamp(fw, 0., 1.));
  pixelSize = mix(pixelSize, .002, u.strokeCap * (1. - clamp(l, 0., 1.)));

  let res = smoothstep(width - pixelSize - u.softness, width + pixelSize + u.softness, shape);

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
