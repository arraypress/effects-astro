/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's paper texture shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { declarePI, proceduralHash21, proceduralHash22, linearStep } from '../wgsl.js';
import { declarePI, proceduralHash21, proceduralHash22 } from '../shader-utils.js';

/** The most crumples it makes. */
const maxCrumpleCount = 15;

/**
 * Paper texture: a sheet of paper, rough, creased, folded or crumpled, lit from one side, with a picture printed on it if there is one.
 *
 * @type {import('../wgsl.js').PaperShader}
 */
export const paperTexture = {
	uniforms: {
		/** Where a pixel is in the picture (../sizing.js), and the picture's width over its height. */
		imageUV: 'mat3x2f',
		imageAspectRatio: 'f32',
		/** 1 with a picture. */
		isImage: 'f32',
		/** The ground, the sheet, and its shadows. */
		colorBack: 'vec4f',
		colorPaper: 'vec4f',
		colorShadow: 'vec4f',
		/** How far the picture takes on the paper's shading, 0–1. */
		blending: 'f32',
		/** How far the relief bends it, 0–1. */
		distortion: 'f32',
		/** 1 to cut the paper off at the picture's edges. */
		clip: 'f32',
		/** Where the light comes from, degrees. */
		angle: 'f32',
		/** Which sheet it is. */
		seed: 'f32',
		/** How rough the surface is, 0–1, its size, and how much of it is in rows. */
		roughness: 'f32',
		roughnessSize: 'f32',
		roughnessRows: 'f32',
		/** How much its fibres show, 0–1, and their size. */
		fiber: 'f32',
		fiberSize: 'f32',
		/** How deep the folds are, 0–1, how far apart, and where they start. */
		folds: 'f32',
		foldSizeX: 'f32',
		foldSizeY: 'f32',
		foldOffsetX: 'f32',
		foldOffsetY: 'f32',
		/** How deep the fine wrinkles are, 0–1, and their size. */
		wrinkles: 'f32',
		wrinkleSize: 'f32',
		/** How deep the crumples are, 0–1, and how many there are. */
		crumples: 'f32',
		crumpleCount: 'f32',
		/** How strong the splashes of water are, 0–1. */
		drops: 'f32',
	},
	textures: { image: 'linear', noiseTexture: 'linear' },
	shader: `
fn getUvFrame(uv: vec2f) -> f32 {
  let invAA = .5 / clamp(fwidth(uv), vec2f(1e-5), vec2f(.02));
  let lo = clamp(uv * invAA + .5, vec2f(0.), vec2f(1.));
  let hi = clamp((1. - uv) * invAA + .5, vec2f(0.), vec2f(1.));
  return lo.x * hi.x * lo.y * hi.y;
}

// the noise picture at a point of it that may run past its edges
fn noiseAt(uv: vec2f) -> vec4f { return textureSampleLevel(noiseTexture, noiseTextureSampler, fract(uv), 0.); }

${linearStep}
${declarePI}
${proceduralHash21}
${proceduralHash22}

fn getRoughness(p: vec2f, lightDir: vec2f, seedShift: vec2f, basePixel: f32) -> f32 {
  let q = p / vec2f(2., 4.);
  let w = 100. * basePixel;
  let eps = 4. * w;

  let size = mix(3.2, .8, u.roughnessSize);
  let logLac = log2(2.1);
  let level = -log2(w + 1e-8) / logLac;
  let baseLevel = floor(level) - 2.;
  let fade = fract(level);

  let px = (q.x + vec2f(eps, -eps)) * .1;
  let py = q.y * .1;

  var sum = vec2f(0.);
  var norm = 0.;
  var amp = .5;
  var freq = exp2(baseLevel * logLac);
  for (var i = 0; i < 4; i++) {
    let absIdx = baseLevel + f32(i);
    let qx = size * px * freq;
    let qy = size * py * freq;

    var wi = 1.;
    if (i == 0) { wi = 1. - fade; }
    if (i == 3) { wi = fade; }

    let fx = fract(qx);
    let fy = fract(qy);
    let shift = .5 + absIdx * .3 + seedShift;
    let uvY = floor(qy) / 50. + shift.y;
    let s0a = noiseAt(vec2f(floor(qx.x) / 50. + shift.x, uvY)).rg;
    let s1a = noiseAt(vec2f( ceil(qx.x) / 50. + shift.x, uvY)).rg;
    let s0b = noiseAt(vec2f(floor(qx.y) / 50. + shift.x, uvY)).rg;
    let s1b = noiseAt(vec2f( ceil(qx.y) / 50. + shift.x, uvY)).rg;
    let ny0 = mix(vec2f(s0a.r, s0b.r), vec2f(s0a.g, s0b.g), fy);
    let ny1 = mix(vec2f(s1a.r, s1b.r), vec2f(s1a.g, s1b.g), fy);
    let n = mix(ny0, ny1, fx);

    sum += amp * wi * n;
    norm += amp * wi;
    amp *= .8;
    freq *= 2.1;
  }

  let r = sum / norm;
  let dx = .5 + r.x - r.y;
  let grain = 3. * dx * dx - .7;

  let rowBand = fract(dot(p, lightDir) * .05 * size);
  return grain + .6 * u.roughnessRows * (rowBand - .5);
}

fn getFiber(p: vec2f, seedShift: vec2f, basePixel: f32) -> f32 {
  let size = mix(4., 1., u.fiberSize);
  let w = 50. * basePixel;
  let level = -log2(w + 1e-8);
  let baseLevel = floor(level) - 3.;
  let fade = fract(level);

  var grad = vec2f(0.);
  var scale = 1.;
  var amp = 1.;
  var freq = pow(1.7, baseLevel);
  for (var i = 0; i < 5; i++) {
    let absIdx = baseLevel + f32(i);
    var q = size * p * freq;

    let an = absIdx * .8;
    let rc = cos(an);
    let rs = sin(an);
    q = vec2f(rc * q.x - rs * q.y, rs * q.x + rc * q.y);

    var wi = 1.;
    if (i == 0) { wi = 1. - fade; }
    if (i == 4) { wi = fade; }

    let iq = floor(q);
    let fq = fract(q);
    let shift = absIdx * .3;
    let uv = vec4f(iq, iq + 1.) / 50. + .5 + shift + seedShift.xyxy;
    let aF = noiseAt(uv.xy).b;
    let bF = noiseAt(uv.zy).b;
    let cF = noiseAt(uv.xw).b;
    let dF = noiseAt(uv.zw).b;
    let e = fq * fq * (3. - 2. * fq);
    let de = 8. * fq * (1. - fq);
    let dx = de.x * mix(bF - aF, dF - cF, e.y);
    let dy = de.y * mix(cF - aF, dF - bF, e.x);
    grad += wi * amp * scale * vec2f(rc * dx + rs * dy, -rs * dx + rc * dy);
    scale *= 1.7;
    amp *= .5;
    freq *= 1.7;
  }

  return clamp(.333 * length(grad), 0., 1.);
}

fn smoothNoise(p: vec2f) -> vec2f {
  let t = p * 50. - .5;
  let i = floor(t);
  var f = fract(t);
  f = f * f * (3. - 2. * f);
  return noiseAt((i + f + .5) / vec2f(50.)).rg;
}

fn getDrops(uv: vec2f, seedShift: vec2f) -> f32 {
  let iDropsUV = floor(uv);
  let fDropsUV = fract(uv);
  var dropsMinDist = 1.;
  for (var y = -1; y < 2; y++) {
    for (var x = -1; x < 2; x++) {
      let neighbor = vec2f(f32(y), f32(x));
      let offset = hash22(iDropsUV + neighbor + 50. * seedShift);
      let toDrop = neighbor + offset - fDropsUV;
      dropsMinDist *= min(1., dot(toDrop, toDrop));
    }
  }
  return .5 * lst(.09, .08, sqrt(sqrt(dropsMinDist)));
}

fn getCellTilt(idx: f32, radius: f32) -> vec2f {
  let rand = hash22(vec2f(idx + 31., idx * u.seed + 17.));
  let an = rand.x * TWO_PI;
  return vec2f(cos(an), sin(an)) * mix(.3, 1.7, rand.y * rand.y) * mix(.7, 1., radius);
}

// One layer of wrinkles at a point: its slope, and in z how deep it is.
fn getCrumpleDetail(uv: vec2f, freq: f32, shift: f32, basePixel: f32) -> vec3f {
  let v = uv * freq;
  let pixel = .9 * freq * basePixel;
  let base = floor(v);
  var n1 = 9.;
  var n2 = 9.;
  var s1 = vec2f(0.);
  var s2 = vec2f(0.);
  var q1 = vec2f(0.);
  var q2 = vec2f(0.);

  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let cell = base + vec2f(f32(x), f32(y));
      let q = hash22(vec2f(cell.y * 1.9 + 3.1 + shift, cell.x * 1.3 + .11 * u.seed));
      let keep = .8;
      if (q.y > keep) { continue; }

      let r = hash22(vec2f(cell.x + .37 * u.seed + shift + 11.1, cell.y - .21 * u.seed + 5.7));
      let s = cell + .06 + .88 * r;

      let d = v - s;
      let dsq = dot(d, d);
      if (dsq < n1) {
        n2 = n1;
        s2 = s1;
        q2 = q1;
        n1 = dsq;
        s1 = s;
        q1 = q;
      } else if (dsq < n2) {
        n2 = dsq;
        s2 = s;
        q2 = q;
      }
    }
  }

  if (n1 > 8.) { return vec3f(0.); }

  let an1 = q1.x * TWO_PI;
  let mag1 = q1.y / .8;
  let t1 = vec2f(cos(an1), sin(an1)) * mix(.3, 1.7, mag1 * mag1);
  let an2 = q2.x * TWO_PI;
  let mag2 = q2.y / .8;
  let t2 = vec2f(cos(an2), sin(an2)) * mix(.3, 1.7, mag2 * mag2);

  let span = s1 - s2;
  let spanLen = max(length(span), 1e-4);
  let toEdge = (n2 - n1) / (2. * spanLen);

  let pair = hash21(s1 + s2 + 1.7 * abs(s1 - s2));
  let pairSoft = .05 + .1 * step(pair, .4);
  var b = clamp(toEdge / max(1.5 * pixel, .5 * pairSoft), 0., 1.);
  b = b * b * (3. - 2. * b);
  let d1 = max(sqrt(n1), 1e-4);
  let depth = .2 * d1;
  let shoulderAmt = max(0., 1. - toEdge / .42) * b;
  var shoulder = vec2f(0.);
  if (shoulderAmt > 0.) {
    let d2 = max(sqrt(n2), 1e-4);
    shoulder = shoulderAmt * ((v - s2) / d2 - (v - s1) / d1);
  }

  let mid = .5 * (t1 + t2);
  return vec3f(mid + (t1 - mid) * b + .9 * shoulder, depth);
}

// The crumples at a point: their slope, in z how deep they are, and in w how far from the crease between two.
fn getCrumples(uv: vec2f) -> vec4f {
  let crumpleN = max(2., floor(u.crumpleCount + .5));
  var near = 60000.;
  var nearB = 60000.;
  var idx = 0.;
  var rad = 0.;
  var nearP = vec2f(0.);
  var nearPb = vec2f(0.);
  var seeds: array<vec4f, ${maxCrumpleCount}>;
  for (var i = 0; i < ${maxCrumpleCount}; i++) {
    if (f32(i) >= crumpleN) { break; }
    let rand = hash22(vec2f(f32(i), f32(i) * u.seed));
    let an = rand.x * TWO_PI;
    let p = vec2f(cos(an), sin(an)) * rand.y;
    seeds[i] = vec4f(p, rand);

    let d = uv - p;
    let dsq = dot(d, d);
    if (dsq < near) {
      nearB = near;
      nearPb = nearP;
      near = dsq;
      idx = f32(i);
      rad = rand.y;
      nearP = p;
    } else if (dsq < nearB) {
      nearB = dsq;
      nearPb = p;
    }
  }
  let l = sqrt(near);
  let lb = sqrt(nearB);
  let dir = (uv - nearP) / max(l, 1e-4);
  let edge = lst(0., .5, lb - l);

  let shoulderLimit = l + .5;

  var tilt = getCellTilt(idx, rad);
  var tiltSum = 1.;
  var wide = vec2f(0.);
  var wideSum = 0.;
  var toEdge = 9.;
  var edgeSoft = 0.;

  for (var i = 0; i < ${maxCrumpleCount}; i++) {
    if (f32(i) >= crumpleN) { break; }
    if (f32(i) == idx) { continue; }
    let seed = seeds[i];
    let p = seed.xy;
    let rand = seed.zw;

    let d = uv - p;
    let dsq = dot(d, d);

    if (dsq < shoulderLimit * shoulderLimit) {
      let di = sqrt(dsq);
      let shoulder = lst(.5, 0., di - l);
      wide += shoulder * (d / max(di, 1e-4) - dir);
      wideSum += shoulder;
    }

    let pairSoft = .01 + .05 * step(.2, rand.x) + .3 * rand.y;
    let toBisector = (dsq - near) / (.2 * max(length(p - nearP), 1e-4));
    if (toBisector < toEdge) {
      toEdge = toBisector;
      edgeSoft = pairSoft;
    }

    var w = 1. - toBisector / pairSoft;
    if (w > 0.) {
      w *= w;
      tilt += w * getCellTilt(f32(i), rand.y);
      tiltSum += w;
    }
  }

  let blend = clamp(toEdge / edgeSoft, 0., 1.);
  let sharp = (1. - edge) * ((uv - nearPb) / max(lb, 1e-4) - dir);
  let rounding = mix(sharp, wide / max(wideSum, 1.), min(2. * edgeSoft, 1.));
  let radial = l / max(l + toEdge, 1e-4);

  return vec4f(tilt / tiltSum + rounding * blend * radial, .2 * l, edge);
}

// The folds at a point, across and down: which way each slopes, how far from its crease it is, and how far it lifts.
struct Folds {
  slope: vec2f,
  dark: vec2f,
  lift: vec2f,
}

fn getFolds(coord: vec2f, offset: vec2f, count: vec2f, noise: vec2f, baseFwidth: vec2f) -> Folds {
  let g = coord * count + .5 * offset + noise;
  let dx = fract(g) - .5;
  let adx = abs(dx);
  let foldRadius = .3;
  let t = clamp(adx / foldRadius, vec2f(0.), vec2f(1.));
  let dark = t * t * (3. - 2. * t);
  var lift = 1. - t;
  lift *= lift;

  let crease = clamp(dx / max(count * baseFwidth, vec2f(1e-5)), vec2f(-1.), vec2f(1.));
  var slope = crease * (1. - dark);

  let lineWidth = .02 * count * mix(vec2f(2.5), vec2f(.8), dark.yx) + .1 * noise;
  slope -= 1. - smoothstep(vec2f(0.), lineWidth, adx);
  return Folds(slope, dark, lift);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let sheetUV = u.imageUV * vec3f(pos.xy, 1.);

  var patternUV = (sheetUV - .5) * vec2f(u.imageAspectRatio, 1.);
  // how far that moves a pixel, across and down
  let across = u.imageUV[0] * vec2f(u.imageAspectRatio, 1.);
  let down = u.imageUV[1] * vec2f(u.imageAspectRatio, 1.);
  let basePixel = max(length(across), length(down));
  let baseFwidth = abs(across) + abs(down);

  var pattern = 0.;

  var crumpleDepth = 0.;
  var wrinkleDepth = 0.;
  var foldDepth = 0.;
  var roughness = 0.;
  var fiber = 0.;
  var drops = 0.;

  let grazing = 0.7;
  let lightRad = radians(u.angle);
  let lightDir = vec2f(sin(lightRad), -cos(lightRad));
  let foldAngleInSector = u.angle - 90. * floor(u.angle / 90.);
  let foldLightRad = radians(u.angle - foldAngleInSector + mix(12., 78., foldAngleInSector / 90.));
  let foldLightDir = vec2f(sin(foldLightRad), -cos(foldLightRad));
  var relief = vec2f(0.);
  var foldSlope = vec2f(0.);
  var reliefAmount = 0.;
  var foldInk = 1.;
  var crumpleFlow = vec2f(0.);

  var warpNoise = vec2f(0.);
  if (u.crumples > 0. || u.folds > 0. || u.wrinkles > 0.) {
    warpNoise = smoothNoise(patternUV * .1 + .2 + .6 * fract(.017 * u.seed)) - .5;
  }
  let crumplesUV = (patternUV * .9) + .012 * warpNoise;

  if (u.crumples > 0.) {
    let crumples = getCrumples(crumplesUV);

    var crumpleTilt = .5 * u.crumples * crumples.xy;
    crumpleTilt -= .1 * max(dot(crumpleTilt, lightDir), 0.) * lightDir;
    relief += crumpleTilt;
    reliefAmount += .6 * u.crumples;
    crumpleFlow = crumples.w * crumpleTilt;

    crumpleDepth = clamp(5. * crumples.z, 0., 1.);
  }

  if (u.wrinkles > 0.) {
    var detailFreq = mix(10., 1., u.wrinkleSize);
    var detailAmp = .2;
    var detailGrad = vec2f(0.);
    var detailDepth = 0.;
    var depthSum = 0.;
    for (var i = 0; i < 3; i++) {
      let layer = getCrumpleDetail(crumplesUV, detailFreq, 31. * f32(i), basePixel);
      detailGrad += detailAmp * layer.xy;
      detailDepth += detailAmp * layer.z;
      depthSum += detailAmp;
      detailAmp *= (.5 + .2 * detailGrad.x);
      detailFreq *= 2.1;
    }

    var detailTilt = 1.5 * u.wrinkles * detailGrad;
    detailTilt -= .65 * max(dot(detailTilt, lightDir), 0.) * lightDir;
    relief += detailTilt;
    reliefAmount += .6 * u.wrinkles;

    wrinkleDepth = clamp(5. * detailDepth / max(depthSum, 1e-4), 0., 1.);
  }

  if (u.folds > 0.) {
    let foldOffset = vec2f(1. - 2. * u.foldOffsetX, 1. - 2. * u.foldOffsetY);
    let foldCount = vec2f(mix(3., .5, u.foldSizeX), mix(3., .5, u.foldSizeY));
    let foldNoise = .005 * warpNoise * foldCount;
    let uv = patternUV + .03 * crumpleFlow;

    let folds = getFolds(uv, foldOffset, foldCount, foldNoise, baseFwidth);

    foldSlope = u.folds * folds.slope;
    reliefAmount += 1. * u.folds;
    let ink = mix(vec2f(.96), vec2f(1.), folds.dark);
    let flatness = folds.dark.x * folds.dark.y;
    foldInk *= mix(1., ink.x * ink.y * mix(.5, .3, flatness), u.folds);

    foldDepth = u.folds * (folds.lift.y * foldLightDir.y - folds.lift.x * foldLightDir.x);
  }

  let unlit = cos(grazing);
  var lit = unlit;

  if (reliefAmount > 0.) {
    let lightFalloff = clamp(.5 + dot(sheetUV - .5, lightDir), 0., 1.);
    let lightPower = mix(.5, 1., lightFalloff);
    let slope = clamp(dot(relief, lightDir) + dot(foldSlope, foldLightDir), -1.2, 1.2);
    lit = max(cos(slope + grazing), 0.);

    pattern += (clamp(reliefAmount, 0., 1.) * unlit + (lit - unlit)) * foldInk * lightPower;
  }

  patternUV += .04 * crumpleFlow;

  let seedShift = floor(fract(u.seed * vec2f(.7548776662, .5698402909)) * 50.) / 50.;

  if (u.roughness > 0.) {
    roughness = u.roughness * getRoughness(1000. * patternUV, lightDir, seedShift, basePixel);
    pattern += roughness;
  }

  if (u.fiber > 0.) {
    fiber = u.fiber * getFiber(50. * patternUV, seedShift, basePixel);
    pattern += fiber;
  }

  if (u.drops > 0.) {
    drops = u.drops * getDrops(patternUV * 10., seedShift);
  }

  pattern = clamp(pattern, 0., 1.);

  let backColor = u.colorBack.rgb * u.colorBack.a;
  let backOpacity = u.colorBack.a;
  let baseColor = u.colorPaper.rgb * u.colorPaper.a;
  let baseOpacity = u.colorPaper.a;
  let shadowColor = u.colorShadow.rgb * u.colorShadow.a;
  let shadowOpacity = u.colorShadow.a;

  let notClipped = select(1., .1, u.clip > .5);
  let imageCenteredUV = sheetUV - .5;
  let edgeDist = 2. * max(abs(imageCenteredUV.x), abs(imageCenteredUV.y));
  let wrinkleDistortion = mix(.38, .0175, smoothstep(0., 1., edgeDist));
  let scaleDistortion = .15 * u.crumples * (crumpleDepth - .5) + wrinkleDistortion * u.wrinkles * (wrinkleDepth - .5) + .05 * foldDepth;
  let linearDistortion = notClipped * .002 * lightDir * drops;
  let radialDistortion = notClipped * .02 * (roughness + fiber);
  var centeredUV = imageCenteredUV * (1. - u.distortion * scaleDistortion);
  centeredUV -= u.distortion * linearDistortion;
  let imageUV = .5 + centeredUV * (1. - abs(u.distortion) * radialDistortion * dot(centeredUV, centeredUV));

  var color = shadowColor * pattern;
  var opacity = shadowOpacity * pattern;
  color += baseColor * (1. - opacity);
  opacity += baseOpacity * (1. - opacity);

  if (u.isImage > .5) {
    var frame = getUvFrame(imageUV);
    let picture = textureSample(image, imageSampler, imageUV);
    frame *= picture.a;

    let maxC = max(max(picture.r, picture.g), picture.b);
    let minC = min(min(picture.r, picture.g), picture.b);
    let sat = select(0., (maxC - minC) / maxC, maxC > 0.);
    let midC = picture.r + picture.g + picture.b - maxC - minC;
    let secondaryness = select(0., (midC - minC) / (maxC - minC), maxC > minC);
    let satDampen = sat * (1. - .5 * secondaryness);
    let darkDampen = 1. - dot(vec3f(.2126, .7152, .0722), picture.rgb);
    let dampen = mix(0., .7, u.blending) * max(satDampen, darkDampen);

    let paper = vec3f(1.) - opacity + color;
    var pic = picture.rgb * paper * u.blending + picture.rgb * (1. - u.blending);
    pic = mix(pic, vec3f(1.), .6 * pow(dampen, 2. + 3. * pattern));

    color = mix(color, pic, frame);
    opacity = frame + opacity * (1. - frame);

    if (u.clip > .5) {
      color *= frame;
      opacity *= frame;
    }
  }

  color *= mix(vec3f(1.), .5 * u.colorShadow.rgb, drops * shadowOpacity);

  color += backColor * (1. - opacity);
  opacity += backOpacity * (1. - opacity);

  return vec4f(color, opacity);
}
`,
};
