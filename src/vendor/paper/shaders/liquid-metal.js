/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's liquid metal shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, simplexNoise, shapeEdge, blurEdge3x3, colorBandingFix } from '../wgsl.js';
import { logoDepth } from '../logo-depth.js';

/**
 * Liquid metal: a logo or a shape in polished chrome, its bands of light and dark flowing.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const liquidMetal = {
	uniforms: {
		/** Where a pixel is in the picture, in the object and in the box (../sizing.js). */
		imageUV: 'mat3x2f',
		objectUV: 'mat3x2f',
		responsiveUV: 'mat3x2f',
		/** The box, canvas pixels. */
		responsiveBoxGivenSize: 'vec2f',
		/** The shape without a picture: 0 the whole canvas, 1 circle, 2 daisy, 3 diamond, 4 metaballs. */
		shape: 'f32',
		/** 1 with a picture. */
		isImage: 'f32',
		/** Seconds. */
		time: 'f32',
		/** The ground, and the colour burnt into the metal. */
		colorBack: 'vec4f',
		colorTint: 'vec4f',
		/** How soft the bands' edges are, 0–1. */
		softness: 'f32',
		/** How many bands there are. */
		repetition: 'f32',
		/** How far red and blue stray from green, -1 to 1. */
		shiftRed: 'f32',
		shiftBlue: 'f32',
		/** How far noise bends the bands, 0–1. */
		distortion: 'f32',
		/** How hard the shape's edge is, up to .4, and how far the bands follow it, from .5 to 1. */
		contour: 'f32',
		/** Which way the bands run, degrees. */
		angle: 'f32',
	},
	/** The picture as its `prepare` leaves it: red the way to the shape's edge, green its alpha. */
	textures: { image: 'linear' },
	prepare: (logo) => logoDepth(logo, { passes: 40 }),
	shader: `
${declarePI}
${rotation2}
${simplexNoise}
${shapeEdge}
${blurEdge3x3('r')}
${colorBandingFix}

fn getColorChanges(c1: f32, c2: f32, stripe_p: f32, w: vec3f, blur: f32, height: f32, tint: f32) -> f32 {

  var ch = mix(c2, c1, smoothstep(.0, 2. * blur, stripe_p));

  var border = w[0];
  ch = mix(ch, c2, smoothstep(border, border + 2. * blur, stripe_p));

  let bump = select(height, smoothstep(.2, .8, height), u.isImage > .5);
  border = w[0] + .4 * (1. - bump) * w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2. * blur, stripe_p));

  border = w[0] + .5 * (1. - bump) * w[1];
  ch = mix(ch, c2, smoothstep(border, border + 2. * blur, stripe_p));

  border = w[0] + w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2. * blur, stripe_p));

  let gradient_t = (stripe_p - w[0] - w[1]) / w[2];
  let gradient = mix(c1, c2, smoothstep(0., 1., gradient_t));
  ch = mix(ch, gradient, smoothstep(border, border + .5 * blur, stripe_p));

  // Tint color is applied with color burn blending
  ch = mix(ch, 1. - min(1., (1. - ch) / max(tint, 0.0001)), u.colorTint.a);
  return ch;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {

  const firstFrameOffset = 2.8;
  let t = .3 * (u.time + firstFrameOffset);

  let imageUV = u.imageUV * vec3f(pos.xy, 1.);
  var uv = imageUV;

  if (u.isImage < .5) {
    uv = u.objectUV * vec3f(pos.xy, 1.) + .5;
    uv.y = 1. - uv.y;
  }

  var cycleWidth = u.repetition;
  var edge = 0.;
  var opacity = 0.;

  var rotatedUV = uv - vec2f(.5);
  let angle = (-u.angle + 70.) * PI / 180.;
  let cosA = cos(angle);
  let sinA = sin(angle);
  rotatedUV = vec2f(
  rotatedUV.x * cosA - rotatedUV.y * sinA,
  rotatedUV.x * sinA + rotatedUV.y * cosA
  ) + vec2f(.5);

  // contour is applied in 2 separate ranges:
  // - 0 to .4 sets the edge hardness, saturated above .4 (both branches below)
  // - .5 to 1 warps the stripes direction along the edges, inactive below .5 (see contour range 2)
  if (u.isImage > .5) {
    let img = textureSampleGrad(image, imageSampler, uv, u.imageUV[0], u.imageUV[1]);
    edge = blurEdge3x3(uv, u.imageUV[0], u.imageUV[1], 6., img.r);
    edge = pow(edge, 1.6);
    edge *= mix(0.0, 1.0, smoothstep(0.0, 0.4, u.contour));

    // nothing past the picture's edges
    let inside = step(vec2f(0.), imageUV) * step(imageUV, vec2f(1.));
    opacity = img.g * inside.x * inside.y;
  } else {
    let boxUV = u.responsiveUV * vec3f(pos.xy, 1.);
    edge = getShapeEdge(uv, boxUV + .5, t);

    if (u.shape < 1.) {
      // full-fill on canvas
      let ratio = u.responsiveBoxGivenSize.x / u.responsiveBoxGivenSize.y;
      uv = boxUV;
      if (ratio > 1.) {
        uv.y /= ratio;
      } else {
        uv.x *= ratio;
      }
      uv += .5;
      uv.y = 1. - uv.y;

      cycleWidth *= 2.;
    } else if (u.shape >= 2. && u.shape < 3.) {
      // daisy
      uv *= .8;
      cycleWidth *= 1.6;
    }

    edge = mix(smoothstep(.9 - 2. * fwidth(edge), .9, edge), edge, smoothstep(0.0, 0.4, u.contour));

    opacity = 1. - smoothstep(.9 - 2. * fwidth(edge), .9, edge);
    if (u.shape < 2.) {
      edge = 1.2 * edge;
    } else if (u.shape < 5.) {
      edge = 1.8 * pow(edge, 1.5);
    }
  }

  let diagBLtoTR = rotatedUV.x - rotatedUV.y;
  let diagTLtoBR = rotatedUV.x + rotatedUV.y;

  var color = vec3f(0.);
  let color1 = vec3f(.98, 0.98, 1.);
  let color2 = vec3f(.1, .1, .1 + .1 * smoothstep(.7, 1.3, diagTLtoBR));

  var grad_uv = uv - .5;

  let dist = length(grad_uv + vec2f(0., .2 * diagBLtoTR));
  grad_uv = rotate(grad_uv, (.25 - .2 * diagBLtoTR) * PI);
  var direction = grad_uv.x;

  // how far down the shape it is: none of the metal shows above its top
  let down = max(uv.y, 0.);

  var bump = pow(1.8 * dist, 1.2);
  bump = 1. - bump;
  bump *= pow(down, .3);

  let thin_strip_1_ratio = .12 / cycleWidth * (1. - .4 * bump);
  let thin_strip_2_ratio = .07 / cycleWidth * (1. + .4 * bump);
  let wide_strip_ratio = (1. - thin_strip_1_ratio - thin_strip_2_ratio);

  let thin_strip_1_width = cycleWidth * thin_strip_1_ratio;
  let thin_strip_2_width = cycleWidth * thin_strip_2_ratio;

  let noise = snoise(uv - t);

  edge += (1. - edge) * u.distortion * noise;

  direction += diagBLtoTR;
  direction -= 2. * noise * diagBLtoTR * (smoothstep(0., 1., edge) * (1.0 - smoothstep(0., 1., edge)));
  // contour range 2
  direction *= mix(1., 1. - edge, smoothstep(.5, 1., u.contour));
  direction -= 1.7 * edge * smoothstep(.5, 1., u.contour);
  direction += .2 * pow(u.contour, 4.) * (1.0 - smoothstep(0., 1., edge));

  bump *= clamp(pow(down, .1), .3, 1.);
  direction *= (.1 + (1.1 - edge) * bump);

  direction *= (.4 + .6 * (1.0 - smoothstep(.5, 1., edge)));
  direction += .18 * (smoothstep(.1, .2, uv.y) * (1.0 - smoothstep(.2, .4, uv.y)));
  direction += .03 * (smoothstep(.1, .2, 1. - uv.y) * (1.0 - smoothstep(.2, .4, 1. - uv.y)));

  direction *= (.5 + .5 * uv.y * uv.y);
  direction *= cycleWidth;
  direction -= t;

  var colorDispersion = (1. - bump);
  colorDispersion = clamp(colorDispersion, 0., 1.);
  var dispersionRed = colorDispersion;
  dispersionRed += .03 * bump * noise;
  dispersionRed += 5. * (smoothstep(-.1, .2, uv.y) * (1.0 - smoothstep(.1, .5, uv.y))) * (smoothstep(.4, .6, bump) * (1.0 - smoothstep(.4, 1., bump)));
  dispersionRed -= diagBLtoTR;

  var dispersionBlue = colorDispersion;
  dispersionBlue *= 1.3;
  dispersionBlue += (smoothstep(0., .4, uv.y) * (1.0 - smoothstep(.1, .8, uv.y))) * (smoothstep(.4, .6, bump) * (1.0 - smoothstep(.4, .8, bump)));
  dispersionBlue -= .2 * edge;

  dispersionRed *= (u.shiftRed / 20.);
  dispersionBlue *= (u.shiftBlue / 20.);

  var blur = 0.;
  var rExtraBlur = 0.;
  var gExtraBlur = 0.;
  if (u.isImage > .5) {
    let softness = 0.05 * u.softness;
    blur = softness + .5 * smoothstep(1., 10., u.repetition) * smoothstep(.0, 1., edge);
    let smallCanvasT = 1.0 - smoothstep(100., 500., min(u.res.x, u.res.y));
    blur += smallCanvasT * smoothstep(.0, 1., edge);
    rExtraBlur = softness * (0.05 + .1 * (u.shiftRed / 20.) * bump);
    gExtraBlur = softness * 0.05 / max(0.001, abs(1. - diagBLtoTR));
  } else {
    blur = u.softness / 15.;
  }

  var w = vec3f(thin_strip_1_width, thin_strip_2_width, wide_strip_ratio);
  w[1] -= .02 * smoothstep(.0, 1., edge + bump);
  let stripe_r = fract(direction + dispersionRed);
  let r = getColorChanges(color1.r, color2.r, stripe_r, w, blur + fwidth(stripe_r) + rExtraBlur, bump, u.colorTint.r);
  let stripe_g = fract(direction);
  let g = getColorChanges(color1.g, color2.g, stripe_g, w, blur + fwidth(stripe_g) + gExtraBlur, bump, u.colorTint.g);
  let stripe_b = fract(direction - dispersionBlue);
  let b = getColorChanges(color1.b, color2.b, stripe_b, w, blur + fwidth(stripe_b), bump, u.colorTint.b);

  color = vec3f(r, g, b);
  color *= opacity;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1. - opacity);
  opacity = opacity + u.colorBack.a * (1. - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
