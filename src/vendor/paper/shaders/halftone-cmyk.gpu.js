/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's halftone CMYK shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

/**
 * Halftone CMYK: a picture printed in dots of four inks, each on a screen turned its own way.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const halftoneCmyk = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** The paper, and the four inks: cyan, magenta, yellow and black. */
		colorBack: 'vec4f',
		colorC: 'vec4f',
		colorM: 'vec4f',
		colorY: 'vec4f',
		colorK: 'vec4f',
		/** How large the dots are, 0–1. */
		size: 'f32',
		/** The picture's contrast; 1 leaves it as it is. */
		contrast: 'f32',
		/** The grain's size, 0–1, how much of it eats into the dots, and how much black and white grain lies over them. */
		grainSize: 'f32',
		grainMixer: 'f32',
		grainOverlay: 'f32',
		/** How far the dots stray from their rows, 0–1. */
		gridNoise: 'f32',
		/** How soft their edges are, 0–1. */
		softness: 'f32',
		/** How much each ink's dots are enlarged everywhere, 0–1. */
		floodC: 'f32',
		floodM: 'f32',
		floodY: 'f32',
		floodK: 'f32',
		/** How much they grow, or shrink, where there is more of the ink, -1 to 1. */
		gainC: 'f32',
		gainM: 'f32',
		gainY: 'f32',
		gainK: 'f32',
		/** How the dots meet: 0 each apart, 1 running together like ink, 2 the same with the picture's own detail in them. */
		kind: 'f32',
	},
	textures: { image: 'linear', noiseTexture: 'linear' },
	shader: `
const shiftC = -.5;
const shiftM = -.25;
const shiftY = .2;
const shiftK = 0.;

// Precomputed sin/cos for rotation angles (15°, 75°, 0°, 45°)
const cosC = 0.9659258;
const sinC = 0.2588190;   // 15°
const cosM = 0.2588190;
const sinM = 0.9659258;   // 75°
const cosY = 1.0;
const sinY = 0.0;         // 0°
const cosK = 0.7071068;
const sinK = 0.7071068;   // 45°

fn randomRG(p: vec2f) -> vec2f {
  let uv = floor(p) / 100. + .5;
  return textureSampleLevel(noiseTexture, noiseTextureSampler, fract(uv), 0.).rg;
}
fn hash23(p: vec2f) -> vec3f {
  var p3 = fract(p.xyx * vec3f(0.3183099, 0.3678794, 0.3141592)) + 0.1;
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3f(p3.x * p3.y, p3.y * p3.z, p3.z * p3.x));
}

fn valueNoise3(st: vec2f) -> vec3f {
  let i = floor(st);
  let f = fract(st);
  let a = hash23(i);
  let b = hash23(i + vec2f(1.0, 0.0));
  let c = hash23(i + vec2f(0.0, 1.0));
  let d = hash23(i + vec2f(1.0, 1.0));
  let w = f * f * (3.0 - 2.0 * f);
  let x1 = mix(a, b, w.x);
  let x2 = mix(c, d, w.x);
  return mix(x1, x2, w.y);
}

fn getUvFrame(uv: vec2f, pad: vec2f) -> f32 {
  let left   = smoothstep(-pad.x, 0., uv.x);
  let right  = 1. - smoothstep(1., 1. + pad.x, uv.x);
  let bottom = smoothstep(-pad.y, 0., uv.y);
  let top    = 1. - smoothstep(1., 1. + pad.y, uv.y);

  return left * right * bottom * top;
}

fn RGBAtoCMYK(rgba: vec4f) -> vec4f {
  let k = 1. - max(max(rgba.r, rgba.g), rgba.b);
  let denom = 1. - k;
  var cmy = vec3f(0.);
  if (denom > 1e-5) {
    cmy = (1. - rgba.rgb - vec3f(k)) / denom;
  }
  return vec4f(cmy, k) * rgba.a;
}

fn applyContrast(rgb: vec3f) -> vec3f {
  return clamp((rgb - 0.5) * u.contrast + 0.5, vec3f(0.0), vec3f(1.0));
}

// Single-component CMYK extractors with contrast built-in, alpha-aware
fn getCyan(rgba: vec4f) -> f32 {
  let c = applyContrast(rgba.rgb);
  let maxRGB = max(max(c.r, c.g), c.b);
  return select(0., (maxRGB - c.r) / maxRGB, maxRGB > 1e-5) * rgba.a;
}
fn getMagenta(rgba: vec4f) -> f32 {
  let c = applyContrast(rgba.rgb);
  let maxRGB = max(max(c.r, c.g), c.b);
  return select(0., (maxRGB - c.g) / maxRGB, maxRGB > 1e-5) * rgba.a;
}
fn getYellow(rgba: vec4f) -> f32 {
  let c = applyContrast(rgba.rgb);
  let maxRGB = max(max(c.r, c.g), c.b);
  return select(0., (maxRGB - c.b) / maxRGB, maxRGB > 1e-5) * rgba.a;
}
fn getBlack(rgba: vec4f) -> f32 {
  let c = applyContrast(rgba.rgb);
  return (1. - max(max(c.r, c.g), c.b)) * rgba.a;
}

fn cellCenterPos(uv: vec2f, cellOffset: vec2f, channelIdx: f32) -> vec2f {
  let cellCenter = floor(uv) + .5 + cellOffset;
  return cellCenter + (randomRG(cellCenter + channelIdx * 50.) - .5) * u.gridNoise;
}

// The picture under a dot of a screen turned by an angle and moved by a shift.
fn pictureAt(cellCenter: vec2f, cosA: f32, sinA: f32, shift: f32, pad: vec2f) -> vec4f {
  let uvGrid = mat2x2f(cosA, -sinA, sinA, cosA) * (cellCenter - shift);
  return textureSampleLevel(image, imageSampler, uvGrid * pad + 0.5, 0.);
}

fn colorMask(point: vec2f, cellCenter: vec2f, rad: f32, transparency: f32, grain: f32, channelAddon: f32, channelgain: f32, generalComp: f32, isJoined: bool) -> f32 {
  let dist = length(point - cellCenter);

  var radius = rad;
  radius *= (1. + generalComp);
  radius += (.15 + channelgain * radius);
  radius = max(0., radius);
  radius = mix(0., radius, transparency);
  radius += channelAddon;
  radius *= (1. - grain);

  // no ink, no dot
  if (radius <= 0.) { return 0.; }

  var mask = 1. - smoothstep(0., radius, dist);
  if (isJoined) {
    // ink or sharp (joined)
    mask = pow(mask, 1.2);
  } else {
    // dots (separate)
    mask = smoothstep(.5 - .5 * u.softness, .51 + .49 * u.softness, mask);
  }

  mask *= mix(1., mix(.5, 1., 1.5 * radius), u.softness);
  return mask;
}

fn applyInk(paper: vec3f, inkColor: vec3f, cov: f32) -> vec3f {
  let inkEffect = mix(vec3f(1.0), inkColor, clamp(cov, 0.0, 1.0));
  return paper * inkEffect;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = u.imageUV * vec3f(pos.xy, 1.);

  let cellsPerSide = mix(400.0, 7.0, pow(u.size, 0.7));
  let cellSizeY = 1.0 / cellsPerSide;
  let pad = cellSizeY * vec2f(1.0 / u.imageAspectRatio, 1.0);
  let uvGrid = (uv - .5) / pad;
  var insideImageBox = getUvFrame(uv, pad);

  let generalComp = .1 * u.softness + .1 * u.gridNoise + .1 * (1. - step(0.5, u.kind)) * (1.5 - u.softness);

  let uvC = mat2x2f(cosC, sinC, -sinC, cosC) * uvGrid + shiftC;
  let uvM = mat2x2f(cosM, sinM, -sinM, cosM) * uvGrid + shiftM;
  let uvY = mat2x2f(cosY, sinY, -sinY, cosY) * uvGrid + shiftY;
  let uvK = mat2x2f(cosK, sinK, -sinK, cosK) * uvGrid + shiftK;

  let grainSize = mix(2000., 200., u.grainSize) * vec2f(1., 1. / u.imageAspectRatio);
  let grainUV = (uv - .5) * grainSize + .5;
  // shared by the grain mixer and the grain overlay, skip it when neither is on
  var noiseValues = vec3f(0.);
  if (u.grainMixer > 0. || u.grainOverlay > 0.) {
    noiseValues = valueNoise3(grainUV);
  }
  var grain = smoothstep(.55, 1., noiseValues.r);
  grain *= u.grainMixer;

  var outMask = vec4f(0.);
  let isJoined = u.kind > 0.5;

  if (u.kind < 1.5) {
    // dots or ink: per-cell color sampling
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let cellOffset = vec2f(f32(dx), f32(dy));

        let cellCenterC = cellCenterPos(uvC, cellOffset, 0.);
        let texC = pictureAt(cellCenterC, cosC, sinC, shiftC, pad);
        outMask[0] += colorMask(uvC, cellCenterC, getCyan(texC), insideImageBox * texC.a, grain, u.floodC, u.gainC, generalComp, isJoined);

        let cellCenterM = cellCenterPos(uvM, cellOffset, 1.);
        let texM = pictureAt(cellCenterM, cosM, sinM, shiftM, pad);
        outMask[1] += colorMask(uvM, cellCenterM, getMagenta(texM), insideImageBox * texM.a, grain, u.floodM, u.gainM, generalComp, isJoined);

        let cellCenterY = cellCenterPos(uvY, cellOffset, 2.);
        let texY = pictureAt(cellCenterY, cosY, sinY, shiftY, pad);
        outMask[2] += colorMask(uvY, cellCenterY, getYellow(texY), insideImageBox * texY.a, grain, u.floodY, u.gainY, generalComp, isJoined);

        let cellCenterK = cellCenterPos(uvK, cellOffset, 3.);
        let texK = pictureAt(cellCenterK, cosK, sinK, shiftK, pad);
        outMask[3] += colorMask(uvK, cellCenterK, getBlack(texK), insideImageBox * texK.a, grain, u.floodK, u.gainK, generalComp, isJoined);
      }
    }
  } else {
    // sharp: direct px color sampling
    let picture = textureSampleLevel(image, imageSampler, uv, 0.);
    insideImageBox *= picture.a;
    let cmykOriginal = RGBAtoCMYK(vec4f(applyContrast(picture.rgb), picture.a));
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let cellOffset = vec2f(f32(dx), f32(dy));

        outMask[0] += colorMask(uvC, cellCenterPos(uvC, cellOffset, 0.), cmykOriginal.x, insideImageBox, grain, u.floodC, u.gainC, generalComp, isJoined);
        outMask[1] += colorMask(uvM, cellCenterPos(uvM, cellOffset, 1.), cmykOriginal.y, insideImageBox, grain, u.floodM, u.gainM, generalComp, isJoined);
        outMask[2] += colorMask(uvY, cellCenterPos(uvY, cellOffset, 2.), cmykOriginal.z, insideImageBox, grain, u.floodY, u.gainY, generalComp, isJoined);
        outMask[3] += colorMask(uvK, cellCenterPos(uvK, cellOffset, 3.), cmykOriginal.w, insideImageBox, grain, u.floodK, u.gainK, generalComp, isJoined);
      }
    }
  }

  var C = outMask[0];
  var M = outMask[1];
  var Y = outMask[2];
  var K = outMask[3];

  if (isJoined) {
    // ink or sharp: apply threshold for joined dots
    let th = .5;
    let sLeft = th * u.softness;
    let sRight = (1. - th) * u.softness + .01;
    C = smoothstep(th - sLeft - fwidth(C), th + sRight, C);
    M = smoothstep(th - sLeft - fwidth(M), th + sRight, M);
    Y = smoothstep(th - sLeft - fwidth(Y), th + sRight, Y);
    K = smoothstep(th - sLeft - fwidth(K), th + sRight, K);
  }

  C *= u.colorC.a;
  M *= u.colorM.a;
  Y *= u.colorY.a;
  K *= u.colorK.a;

  var ink = vec3f(1.);
  ink = applyInk(ink, u.colorK.rgb, K);
  ink = applyInk(ink, u.colorC.rgb, C);
  ink = applyInk(ink, u.colorM.rgb, M);
  ink = applyInk(ink, u.colorY.rgb, Y);

  let shape = clamp(max(max(C, M), max(Y, K)), 0., 1.);

  var color = u.colorBack.rgb * u.colorBack.a;

  var opacity = u.colorBack.a;
  color = mix(color, ink, shape);
  opacity += shape;
  opacity = clamp(opacity, 0., 1.);

  var grainOverlay = mix(noiseValues.g, noiseValues.b, .5);
  grainOverlay = pow(grainOverlay, 1.3);

  let grainOverlayV = grainOverlay * 2. - 1.;
  let grainOverlayColor = vec3f(step(0., grainOverlayV));
  var grainOverlayStrength = u.grainOverlay * abs(grainOverlayV);
  grainOverlayStrength = pow(grainOverlayStrength, .8);
  color = mix(color, grainOverlayColor, .5 * grainOverlayStrength);

  opacity += .5 * grainOverlayStrength;
  opacity = clamp(opacity, 0., 1.);

  return vec4f(color, opacity);
}
`,
};
