/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's static radial gradient shader, changed by this package (@arraypress/effects-astro),
 * under the Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, rotation2, proceduralHash21, valueNoise, grainOverlay, premultiply } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 10;

/**
 * Static radial gradient: rings of colour round a point that need not be the middle, like light on a ball.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const staticRadialGradient = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js). */
		objectUV: 'mat3x2f',
		/** The ground. */
		colorBack: 'vec4f',
		/** The rings' colours, from the outside in, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** How large the circle is; 1 touches the sides of the object's box. */
		radius: 'f32',
		/** How far from its centre the rings are drawn to, as `radius` is measured, and which way, degrees. */
		focalDistance: 'f32',
		focalAngle: 'f32',
		/** How the colours are spread: below 0 the inner ones take more room, above 0 the outer ones. */
		falloff: 'f32',
		/** How soft the steps between them are: 0 hard, .5 straight, 1 smooth. */
		mixing: 'f32',
		/** How far the rings are pulled into petals, 0–1, how far out, and how many. */
		distortion: 'f32',
		distortionShift: 'f32',
		distortionFreq: 'f32',
		/** How much grain roughens the edges between them, 0–1. */
		grainMixer: 'f32',
		/** How much black and white grain lies over it, 0–1. */
		grainOverlay: 'f32',
	},
	shader: `
${declarePI}
${rotation2}
${proceduralHash21}
${valueNoise('hash21')}
${grainOverlay}
${premultiply}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = 2. * (u.objectUV * vec3f(pos.xy, 1.));
  let grainUV = uv * 1000.;

  let center = vec2f(0.);
  let angleRad = -radians(u.focalAngle + 90.);
  let focalPoint = vec2f(cos(angleRad), sin(angleRad)) * u.focalDistance;
  let radius = u.radius;

  let c_to_uv = uv - center;
  let f_to_uv = uv - focalPoint;
  let f_to_c = center - focalPoint;
  let r = length(c_to_uv);

  let fragAngle = atan2(c_to_uv.y, c_to_uv.x);
  let angleDiff = fract((fragAngle - angleRad + PI) / TWO_PI) * TWO_PI - PI;

  let halfAngle = acos(clamp(radius / max(u.focalDistance, 1e-4), 0.0, 1.0));
  let e0 = 0.6 * PI;
  let e1 = halfAngle;
  let lo = min(e0, e1);
  let hi = max(e0, e1);
  let s = smoothstep(lo, hi, abs(angleDiff));
  let isInSector = select(s, 1.0 - s, e1 >= e0);

  let a = dot(f_to_uv, f_to_uv);
  let b = -2.0 * dot(f_to_uv, f_to_c);
  let c = dot(f_to_c, f_to_c) - radius * radius;

  let discriminant = b * b - 4.0 * a * c;
  var t = 1.0;

  if (discriminant >= 0.0) {
    let sqrtD = sqrt(discriminant);
    let div = max(1e-4, 2.0 * a);
    let t0 = (-b - sqrtD) / div;
    let t1 = (-b + sqrtD) / div;
    t = max(t0, t1);
    if (t < 0.0) { t = 0.0; }
  }

  let dist = length(f_to_uv);
  let normalized = dist / max(1e-4, length(f_to_uv * t));
  var shape = clamp(normalized, 0.0, 1.0);

  let falloffMapped = mix(.2 + .8 * max(0., u.falloff + 1.), mix(1., 15., u.falloff * u.falloff), step(.0, u.falloff));

  let falloffExp = mix(falloffMapped, 1., shape);
  shape = pow(shape, falloffExp);
  shape = 1. - clamp(shape, 0., 1.);


  let outerMask = .002;
  var outer = 1.0 - smoothstep(radius - outerMask, radius + outerMask, r);
  outer = mix(outer, 1., isInSector);

  shape = mix(0., shape, outer);
  shape *= 1. - smoothstep(radius - .01, radius, r);

  let angle = atan2(f_to_uv.y, f_to_uv.x);
  shape -= u.distortion * u.distortion * shape * pow(abs(sin(PI * clamp(length(f_to_uv) - 0.2 + u.distortionShift, 0.0, 1.0))), 4.0) * (sin(u.distortionFreq * angle) + cos(floor(0.65 * u.distortionFreq) * angle));

  var mixerGrain = 0.;
  if (u.grainMixer > 0.) {
    mixerGrain = .4 * u.grainMixer * (valueNoise(grainUV) - .5);
  }

  let mixer = shape * u.colorsCount + mixerGrain;
  var gradient = premultiply(u.colors[0]);

  var outerShape = 0.;
  for (var i = 1; i < ${maxColorCount + 1}; i++) {
    if (i > i32(u.colorsCount)) { break; }
    let mLinear = clamp(mixer - f32(i - 1), 0.0, 1.0);

    let aa = fwidth(mLinear);
    let width = min(u.mixing, 0.5);
    let t = clamp((mLinear - (0.5 - width - aa)) / (2. * width + 2. * aa), 0., 1.);
    let quadBlend = clamp((u.mixing - 0.5) * 2., 0., 1.);
    let p = mix(2., 1., quadBlend);
    var m = select(1. - 0.5 * pow(2. * (1. - t), p), 0.5 * pow(2. * t, p), t < 0.5);

    m = mix(m, m * m, 0.5 * quadBlend);

    if (i == 1) {
      outerShape = m;
    }

    gradient = mix(gradient, premultiply(u.colors[i - 1]), m);
  }

  var color = gradient.rgb * outerShape;
  var opacity = gradient.a * outerShape;

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1.0 - opacity);
  opacity = opacity + u.colorBack.a * (1.0 - opacity);

  if (u.grainOverlay > 0.) {
    let grain = getGrainOverlay(grainUV, u.grainOverlay);
    color = mix(color, vec3f(grain.x), .35 * grain.y);
    opacity += .5 * grain.y;
  }
  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
