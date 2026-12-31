/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's color panels shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, premultiply, colorBandingFix } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 7;

/** The most panes it draws either side of the axis. */
const maxPanels = 20;

/**
 * Color panels: see-through panes of colour turning round one axis, like the pages of a book.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const colorPanels = {
	uniforms: {
		/** Where a pixel is in the object (../sizing.js), and how large that is drawn. */
		objectUV: 'mat3x2f',
		scale: 'f32',
		/** Seconds. */
		time: 'f32',
		/** The panes' colours, and how many there are. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		/** The ground. */
		colorBack: 'vec4f',
		/** How close together the panes are. */
		density: 'f32',
		/** How far their two sides lean, -1 to 1. */
		angle1: 'f32',
		angle2: 'f32',
		/** How long they are, along the axis. */
		length: 'f32',
		/** 1 for a bright line along their edges. */
		edges: 'f32',
		/** How soft their sides are: 0 sharp. */
		blur: 'f32',
		/** How far each is seen through near the axis, and at its far edge, 0–1. */
		fadeIn: 'f32',
		fadeOut: 'f32',
		/** How far each runs into the next one's colour, 0–1. */
		gradient: 'f32',
	},
	shader: `
${declarePI}
${premultiply}
${colorBandingFix}

const zLimit = .5;

// One pane turned to an angle: how much of it covers the point, and how far from the axis that is (1 there, 0 at its far edge).
fn getPanel(angle: f32, uv: vec2f, invLength: f32, aa: f32) -> vec2f {
  let sinA = sin(angle);
  let cosA = cos(angle);

  let denom = sinA - uv.y * cosA;
  if (abs(denom) < .01) { return vec2f(0.); }

  let z = uv.y / denom;

  if (z <= 0. || z > zLimit) { return vec2f(0.); }

  let zRatio = z / zLimit;
  var panelMap = 1. - zRatio;
  let x = uv.x * (cosA * z + 1.) * invLength;

  let zOffset = zRatio - .5;
  let left = -.5 + zOffset * u.angle1;
  let right = .5 - zOffset * u.angle2;
  let blurX = aa + 2. * panelMap * u.blur;

  let leftEdge1 = left - blurX;
  let leftEdge2 = left + .25 * blurX;
  let rightEdge1 = right - .25 * blurX;
  let rightEdge2 = right + blurX;

  var panel = smoothstep(leftEdge1, leftEdge2, x) * (1.0 - smoothstep(rightEdge1, rightEdge2, x));
  panel *= mix(0., panel, smoothstep(0., .01 / u.scale, panelMap));

  let midScreen = abs(sinA);
  if (u.edges > .5) {
    panelMap = mix(.99, panelMap, panel * clamp(panelMap / (.15 * (1. - pow(midScreen, .1))), 0.0, 1.0));
  } else if (midScreen < .07) {
    panel *= (midScreen * 15.);
  }

  return vec2f(panel, panelMap);
}

fn blendColor(colorA: vec4f, panelMask: f32, panelMap: f32) -> vec4f {
  var fade = 1. - smoothstep(.97 - .97 * u.fadeIn, 1., panelMap);

  fade *= smoothstep(-.2 * (1. - u.fadeOut), u.fadeOut, panelMap);

  return colorA * fade * panelMask;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = u.objectUV * vec3f(pos.xy, 1.);
  uv *= 1.25;

  var t = .02 * u.time;
  t = fract(t);
  // the panes on one side of the axis are half a turn on from those on the other: which they are changes half way round
  let nearShift = select(0., .5, t < .5);
  let farShift = .5 - nearShift;

  var color = vec3f(0.);
  var opacity = 0.;

  let aa = .005 / u.scale;
  let colorsCount = i32(u.colorsCount);

  var premultipliedColors: array<vec4f, ${maxColorCount}>;
  for (var i = 0; i < ${maxColorCount}; i++) {
    if (i >= colorsCount) { break; }
    premultipliedColors[i] = premultiply(u.colors[i]);
  }

  let invLength = 1.5 / max(u.length, .001);

  var panelsNumber = 12;

  var densityNormalizer = 1.;
  if (colorsCount == 4) {
    panelsNumber = 16;
    densityNormalizer = 1.34;
  } else if (colorsCount == 5) {
    panelsNumber = 20;
    densityNormalizer = 1.67;
  } else if (colorsCount == 7) {
    panelsNumber = 14;
    densityNormalizer = 1.17;
  }

  let fPanelsNumber = f32(panelsNumber);

  let panelGrad = 1. - clamp(u.gradient, 0., 1.);

  // the panes on one side, from the back to the front
  for (var i = 0; i < ${maxPanels}; i++) {
    if (i >= panelsNumber) { break; }

    let idx = panelsNumber - 1 - i;

    let offset = f32(idx) / fPanelsNumber + nearShift;

    let densityFract = densityNormalizer * fract(t + offset);
    let angleNorm = densityFract / u.density;
    if (densityFract >= .5 || angleNorm >= .3) { continue; }

    let smoothDensity = clamp((.5 - densityFract) / .1, 0., 1.) * clamp(densityFract / .01, 0., 1.);
    let smoothAngle = clamp((.3 - angleNorm) / .05, 0., 1.);
    if (smoothDensity * smoothAngle < .001) { continue; }

    let panel = getPanel(angleNorm * TWO_PI + PI, uv, invLength, aa);
    if (panel[0] <= .001) { continue; }
    let panelMask = panel[0] * smoothDensity * smoothAngle;
    let panelMap = panel[1];

    let colorIdx = idx % colorsCount;
    let nextColorIdx = (idx + 1) % colorsCount;

    var colorA = premultipliedColors[colorIdx];
    let colorB = premultipliedColors[nextColorIdx];

    colorA = mix(colorA, colorB, max(0., smoothstep(.0, .45, panelMap) - panelGrad));
    let blended = blendColor(colorA, panelMask, panelMap);
    color = blended.rgb + color * (1. - blended.a);
    opacity = blended.a + opacity * (1. - blended.a);
  }

  // and those on the other
  for (var i = 0; i < ${maxPanels}; i++) {
    if (i >= panelsNumber) { break; }

    let idx = panelsNumber - 1 - i;

    let offset = f32(idx) / fPanelsNumber + farShift;

    let densityFract = densityNormalizer * fract(-t + offset);
    let angleNorm = -densityFract / u.density;
    if (densityFract >= .5 || angleNorm < -.3) { continue; }

    let smoothDensity = clamp((.5 - densityFract) / .1, 0., 1.) * clamp(densityFract / .01, 0., 1.);
    let smoothAngle = clamp((angleNorm + .3) / .05, 0., 1.);
    if (smoothDensity * smoothAngle < .001) { continue; }

    let panel = getPanel(angleNorm * TWO_PI + PI, uv, invLength, aa);
    let panelMask = panel[0] * smoothDensity * smoothAngle;
    if (panelMask <= .001) { continue; }
    let panelMap = panel[1];

    let colorIdx = (colorsCount - (idx % colorsCount)) % colorsCount;
    let nextColorIdx = (colorIdx + 1) % colorsCount;

    var colorA = premultipliedColors[colorIdx];
    let colorB = premultipliedColors[nextColorIdx];

    colorA = mix(colorA, colorB, max(0., smoothstep(.0, .45, panelMap) - panelGrad));
    let blended = blendColor(colorA, panelMask, panelMap);
    color = blended.rgb + color * (1. - blended.a);
    opacity = blended.a + opacity * (1. - blended.a);
  }

  let bgColor = u.colorBack.rgb * u.colorBack.a;
  color = color + bgColor * (1.0 - opacity);
  opacity = opacity + u.colorBack.a * (1.0 - opacity);

  color += colorBandingFix(pos);

  return vec4f(color, opacity);
}
`,
};
