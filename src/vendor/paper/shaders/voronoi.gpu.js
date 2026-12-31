/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's Voronoi shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, textureRandomizerGB, premultiply, steppedColors } from '../wgsl.js';

/** The most colours it takes. */
const maxColorCount = 5;

/**
 * Voronoi: cells that shift against each other, with a gap between them and a glow at their edges.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const voronoi = {
	uniforms: {
		/** Where a pixel is in the pattern (../sizing.js), and how large the pattern is drawn: the gaps' edges stay as sharp. */
		patternUV: 'mat3x2f',
		scale: 'f32',
		/** Seconds. */
		time: 'f32',
		/** The cells' colours, how many there are, and how many tones each runs through to the next. */
		colors: `array<vec4f, ${maxColorCount}>`,
		colorsCount: 'f32',
		stepsPerColor: 'f32',
		/** The glow, and the gap. */
		colorGlow: 'vec4f',
		colorGap: 'vec4f',
		/** How far the cells shift, 0–0.5. */
		distortion: 'f32',
		/** How wide the gap is, 0–0.1. */
		gap: 'f32',
		/** How far the glow reaches into a cell, 0–1. */
		glow: 'f32',
	},
	textures: { noiseTexture: 'linear' },
	shader: `
${declarePI}
${textureRandomizerGB}
${premultiply}
${steppedColors(maxColorCount)}

// how far x is from its cell's edge, the way to the cell's middle, and the cell's random number
fn voronoi(x: vec2f, t: f32) -> vec4f {
  let ip = floor(x);
  let fp = fract(x);

  var mg = vec2f(0.);
  var mr = vec2f(0.);
  var md = 8.;
  var rand = 0.;

  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let g = vec2f(f32(i), f32(j));
      var o = randomGB(ip + g);
      let raw_hash = o.x;
      o = .5 + u.distortion * sin(t + TWO_PI * o);
      let r = g + o - fp;
      let d = dot(r, r);

      if (d < md) {
        md = d;
        mr = r;
        mg = g;
        rand = raw_hash;
      }
    }
  }

  md = 8.;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = mg + vec2f(f32(i), f32(j));
      var o = randomGB(ip + g);
      o = .5 + u.distortion * sin(t + TWO_PI * o);
      let r = g + o - fp;
      if (dot(mr - r, mr - r) > .00001) {
        md = min(md, dot(.5 * (mr + r), normalize(r - mr)));
      }
    }
  }

  return vec4f(md, mr, rand);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var shape_uv = u.patternUV * vec3f(pos.xy, 1.);
  shape_uv *= 1.25;

  let t = u.time;

  let voronoiRes = voronoi(shape_uv, t);

  let shape = clamp(voronoiRes.w, 0., 1.);

  let gradient = steppedColor(shape);

  let cellColor = gradient.rgb;
  let cellOpacity = gradient.a;

  var glows = length(voronoiRes.yz * u.glow);
  glows = pow(glows, 1.5);

  var color = mix(cellColor, u.colorGlow.rgb * u.colorGlow.a, u.colorGlow.a * glows);
  var opacity = cellOpacity + u.colorGlow.a * glows;

  var edge = voronoiRes.x;
  let smoothEdge = .02 / (2. * u.scale) * (1. + .5 * u.gap);
  edge = smoothstep(u.gap - smoothEdge, u.gap + smoothEdge, edge);

  color = mix(u.colorGap.rgb * u.colorGap.a, color, edge);
  opacity = mix(u.colorGap.a, opacity, edge);

  return vec4f(color, opacity);
}
`,
};
