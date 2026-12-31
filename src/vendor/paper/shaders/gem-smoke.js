/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's gem smoke shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { rotation2, declarePI, shapeEdge, premultiply } from '../wgsl.js';
import { logoDepth } from '../logo-depth.js';

/** The most colours it takes. */
const maxColorCount = 6;

/**
 * Gem smoke: coloured smoke swirling inside a logo or a shape, and glowing round it.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const gemSmoke = {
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
		/** The smoke's colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** The ground, and the shape under the smoke. */
		colorBack: 'vec4f',
		colorInner: 'vec4f',
		/** How far the smoke swirls inside the shape and outside it, 0–1. */
		innerDistortion: 'f32',
		outerDistortion: 'f32',
		/** How much of it shows outside the shape and inside it, 0–1. */
		outerGlow: 'f32',
		innerGlow: 'f32',
		/** How far the smoke inside is moved up or down, -1 to 1. */
		offset: 'f32',
		/** The way it rises, degrees. */
		angle: 'f32',
		/** How large it is, 0–1. */
		size: 'f32',
	},
	/** The picture as its `prepare` leaves it: red the way to the shape's edge, green its alpha. */
	textures: { image: 'linear' },
	prepare: (logo) => logoDepth(logo, { passes: 32, smoothing: 3, padding: 0.025 }),
	shader: `
${declarePI}
${rotation2}
${shapeEdge}
${premultiply}

// 9x9 Gaussian blur on R and G channels
fn gaussBlur9x9RG(uv: vec2f, radius: f32) -> vec2f {
  let texel = 1.0 / vec2f(textureDimensions(image));
  let r = max(radius, 0.0) * texel;
  // Pascal's row 8: sum = 256, 2D norm = 65536
  var k = array<f32, 9>(1.0, 8.0, 28.0, 56.0, 70.0, 56.0, 28.0, 8.0, 1.0);
  var sum = vec2f(0.0);

  for (var j = -4; j <= 4; j++) {
    let wy = k[j + 4];
    for (var i = -4; i <= 4; i++) {
      let w = k[i + 4] * wy;
      let off = vec2f(f32(i) * r.x, f32(j) * r.y);
      sum += w * textureSample(image, imageSampler, uv + off).rg;
    }
  }

  return sum / 65536.0;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let time = u.time;

  var roundness = 0.;
  var imgAlpha = 0.;

  let objectUV = u.objectUV * vec3f(pos.xy, 1.);

  if (u.isImage > .5) {
    // Image sampling (UV scaled inward to account for padding)
    var imageUV = u.imageUV * vec3f(pos.xy, 1.);
    imageUV -= .5;
    imageUV *= .95;
    imageUV += .5;

    // Blurred image: x = roundness, y = alpha
    let blurred = gaussBlur9x9RG(imageUV, 10.);
    roundness = 1. - blurred.x;
    let texelA = 1.0 / vec2f(textureDimensions(image));
    var k3 = array<f32, 3>(1.0, 2.0, 1.0);
    for (var j = -1; j <= 1; j++) {
      for (var i = -1; i <= 1; i++) {
        imgAlpha += k3[i + 1] * k3[j + 1] * textureSample(image, imageSampler, imageUV + vec2f(f32(i) * texelA.x, f32(j) * texelA.y)).g;
      }
    }
    imgAlpha /= 16.0;
  } else {
    var uv = objectUV + .5;
    uv.y = 1. - uv.y;
    let edge = getShapeEdge(uv, u.responsiveUV * vec3f(pos.xy, 1.) + .5, time);

    imgAlpha = 1. - smoothstep(.9 - 2. * fwidth(edge), .9, edge);
    roundness = 1. - edge;
  }

  // Smoke UV setup
  var smokeUV = objectUV;
  smokeUV = rotate(smokeUV, u.angle * PI / 180.);
  smokeUV *= mix(4., 1., u.size);

  // Two swirl paths: inner (shape-masked) and outer (free), each with independent distortion
  var innerUV = smokeUV;
  var outerUV = smokeUV;

  // Vertical displacement, applied independently to inner and outer
  innerUV.y += u.innerDistortion * (1. - smoothstep(0., 1., length(.4 * innerUV)));
  innerUV.y -= .4 * u.innerDistortion;
  innerUV.y += .7 * u.offset * roundness;

  outerUV.y += u.outerDistortion * (1. - smoothstep(0., 1., length(.4 * outerUV)));
  outerUV.y -= .4 * u.outerDistortion;

  let innerSwirl = u.innerDistortion * roundness;
  let outerSwirl = u.outerDistortion;

  for (var i = 1; i < 5; i++) {
    let fi = f32(i);

    let stretchIn = max(length(dpdx(innerUV)), length(dpdy(innerUV)));
    let dampenIn = 1. / (1. + stretchIn * 8.);
    let sIn = innerSwirl * dampenIn;
    innerUV.x += sIn / fi * cos(time + fi * 2.9 * innerUV.y);
    innerUV.y += sIn / fi * cos(time + fi * 1.5 * innerUV.x);

    let stretchOut = max(length(dpdx(outerUV)), length(dpdy(outerUV)));
    let dampenOut = 1. / (1. + stretchOut * 8.);
    let sOut = outerSwirl * dampenOut;
    outerUV.x += sOut / fi * cos(time + fi * 2.9 * outerUV.y);
    outerUV.y += sOut / fi * cos(time + fi * 1.5 * outerUV.x);
  }

  // Smoke shapes from swirl fields
  var innerShape = exp(-1.5 * dot(innerUV, innerUV));
  var outerShape = exp(-1.5 * dot(outerUV, outerUV));

  // Visibility masks
  let outerMask = pow(u.outerGlow, 2.) * (1. - imgAlpha);
  let innerMask = (.01 + .99 * u.innerGlow) * imgAlpha;

  innerShape *= innerMask;
  outerShape *= outerMask;

  // Color gradient
  let mixer = (innerShape + outerShape) * u.colorsCount;
  var gradient = premultiply(u.colors[0]);

  var smokeMask = 0.;
  for (var i = 1; i < ${maxColorCount + 1}; i++) {
    if (i > i32(u.colorsCount)) { break; }

    let m = smoothstep(0., 1., clamp(mixer - f32(i - 1), 0., 1.));
    if (i == 1) { smokeMask = m; }

    gradient = mix(gradient, premultiply(u.colors[i - 1]), m);
  }

  // Compositing (premultiplied alpha, front-to-back)
  var color = gradient.rgb * smokeMask;
  var opacity = gradient.a * smokeMask;

  let innerOpacity = u.colorInner.a * imgAlpha;
  let innerColor = u.colorInner.rgb * innerOpacity;
  color += innerColor * (1.0 - opacity);
  opacity += innerOpacity * (1.0 - opacity);

  let backColor = u.colorBack.rgb * u.colorBack.a;
  color += backColor * (1.0 - opacity);
  opacity += u.colorBack.a * (1.0 - opacity);

  return vec4f(color, opacity);
}
`,
};
