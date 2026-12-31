/* * * * * * * * * * * * * * * * * * * * * * * * * * * *
 *                    Paper Shaders                    *
 *       https://github.com/paper-design/shaders       *
 * * * * * * * * * * * * * * * * * * * * * * * * * * * */

/*
 * A WGSL translation of Paper's gem smoke shader, changed by this package (@arraypress/effects-astro), under the
 * Apache License 2.0 (LICENSE and NOTICE in the folder above).
 */

import { rotation2, declarePI, premultiply } from '../wgsl.js';
import { rotation2, declarePI } from '../shader-utils.js';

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
	prepare: toProcessedGemSmoke,
	shader: `
${declarePI}
${rotation2}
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
    var edge = 0.;

    if (u.shape < 1.) {
      // full-fill on canvas
      let borderUV = u.responsiveUV * vec3f(pos.xy, 1.) + .5;
      let mask = min(borderUV, 1. - borderUV);
      let pixel_thickness = min(250. / u.responsiveBoxGivenSize, vec2f(.5));
      var maskX = smoothstep(0.0, pixel_thickness.x, mask.x);
      var maskY = smoothstep(0.0, pixel_thickness.y, mask.y);
      maskX = pow(maskX, .25);
      maskY = pow(maskY, .25);
      edge = clamp(1. - maskX * maskY, 0., 1.);
    } else if (u.shape < 2.) {
      // circle
      var shapeUV = uv - .5;
      shapeUV *= .67;
      edge = pow(clamp(3. * length(shapeUV), 0., 1.), 18.);
    } else if (u.shape < 3.) {
      // daisy
      var shapeUV = uv - .5;
      shapeUV *= 1.68;

      var r = length(shapeUV) * 2.;
      let a = atan2(shapeUV.y, shapeUV.x) + .2;
      r *= (1. + .05 * sin(3. * a + 2. * time));
      let f = abs(cos(a * 3.));
      edge = smoothstep(f, f + .7, r);
      edge *= edge;
    } else if (u.shape < 4.) {
      // diamond
      var shapeUV = uv - .5;
      shapeUV = rotate(shapeUV, .25 * PI);
      shapeUV *= 1.42;
      shapeUV += .5;
      let mask = min(shapeUV, 1. - shapeUV);
      let pixel_thickness = vec2f(.15);
      var maskX = smoothstep(0.0, pixel_thickness.x, mask.x);
      var maskY = smoothstep(0.0, pixel_thickness.y, mask.y);
      maskX = pow(maskX, .25);
      maskY = pow(maskY, .25);
      edge = clamp(1. - maskX * maskY, 0., 1.);
    } else if (u.shape < 5.) {
      // metaballs
      var shapeUV = uv - .5;
      shapeUV *= 1.3;
      edge = 0.;
      for (var i = 0; i < 5; i++) {
        let fi = f32(i);
        let speed = 1.5 + 2./3. * sin(fi * 12.345);
        let angle = -fi * 1.5;
        let dir1 = vec2f(cos(angle), sin(angle));
        let dir2 = vec2f(cos(angle + 1.57), sin(angle + 1.));
        let traj = .4 * (dir1 * sin(time * speed + fi * 1.23) + dir2 * cos(time * (speed * 0.7) + fi * 2.17));
        let d = length(shapeUV + traj);
        edge += pow(1.0 - clamp(d, 0.0, 1.0), 4.0);
      }
      edge = 1. - smoothstep(.65, .9, edge);
      edge = pow(edge, 4.);
    }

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
const POISSON_CONFIG_OPTIMIZED = {
  measurePerformance: false,
  // Set to true to see performance metrics
  workingSize: 512,
  // Size to solve Poisson at (will upscale to original size)
  iterations: 32
  // SOR converges ~2-20x faster than standard Gauss-Seidel
};
function toProcessedGemSmoke(file) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const isBlob = typeof file === "string" && file.startsWith("blob:");
  return new Promise((resolve, reject) => {
    if (!file || !ctx) {
      reject(new Error("Invalid file or canvas context"));
      return;
    }
    const blobContentTypePromise = isBlob && fetch(file).then((res) => res.headers.get("Content-Type"));
    const img = new Image();
    img.crossOrigin = "anonymous";
    const totalStartTime = performance.now();
    img.onload = async () => {
      let isSVG;
      const blobContentType = await blobContentTypePromise;
      if (blobContentType) {
        isSVG = blobContentType === "image/svg+xml";
      } else if (typeof file === "string") {
        isSVG = file.endsWith(".svg") || file.startsWith("data:image/svg+xml");
      } else {
        isSVG = file.type === "image/svg+xml";
      }
      let originalWidth = img.width || img.naturalWidth;
      let originalHeight = img.height || img.naturalHeight;
      if (isSVG) {
        const svgMaxSize = 4096;
        const aspectRatio = originalWidth / originalHeight;
        if (originalWidth > originalHeight) {
          originalWidth = svgMaxSize;
          originalHeight = svgMaxSize / aspectRatio;
        } else {
          originalHeight = svgMaxSize;
          originalWidth = svgMaxSize * aspectRatio;
        }
        img.width = originalWidth;
        img.height = originalHeight;
      }
      const minDimension = Math.min(originalWidth, originalHeight);
      const targetSize = POISSON_CONFIG_OPTIMIZED.workingSize;
      const scaleFactor = targetSize / minDimension;
      const width = Math.round(originalWidth * scaleFactor);
      const height = Math.round(originalHeight * scaleFactor);
      if (POISSON_CONFIG_OPTIMIZED.measurePerformance) {
        console.log(`[Processing Mode]`);
        console.log(`  Original: ${originalWidth}\xD7${originalHeight}`);
        console.log(`  Working: ${width}\xD7${height} (${(scaleFactor * 100).toFixed(1)}% scale)`);
        if (scaleFactor < 1) {
          console.log(`  Speedup: ~${Math.round(1 / (scaleFactor * scaleFactor))}\xD7`);
        }
      }
      canvas.width = originalWidth;
      canvas.height = originalHeight;
      const paddingSize = 0.025;
      const padX = Math.ceil(width * paddingSize);
      const padY = Math.ceil(height * paddingSize);
      const imgW = width - 2 * padX;
      const imgH = height - 2 * padY;
      const shapeCanvas = document.createElement("canvas");
      shapeCanvas.width = width;
      shapeCanvas.height = height;
      const shapeCtx = shapeCanvas.getContext("2d");
      shapeCtx.drawImage(img, padX, padY, imgW, imgH);
      const startMask = performance.now();
      const shapeImageData = shapeCtx.getImageData(0, 0, width, height);
      const data = shapeImageData.data;
      const shapeMask = new Uint8Array(width * height);
      const boundaryMask = new Uint8Array(width * height);
      let shapePixelCount = 0;
      for (let i = 0, idx = 0; i < data.length; i += 4, idx++) {
        const a = data[i + 3];
        const isShape = a === 0 ? 0 : 1;
        shapeMask[idx] = isShape;
        shapePixelCount += isShape;
      }
      const boundaryIndices = [];
      const interiorIndices = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          if (!shapeMask[idx]) continue;
          let isBoundary = false;
          if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
            isBoundary = true;
          } else {
            isBoundary = !shapeMask[idx - 1] || // left
            !shapeMask[idx + 1] || // right
            !shapeMask[idx - width] || // top
            !shapeMask[idx + width] || // bottom
            !shapeMask[idx - width - 1] || // top-left
            !shapeMask[idx - width + 1] || // top-right
            !shapeMask[idx + width - 1] || // bottom-left
            !shapeMask[idx + width + 1];
          }
          if (isBoundary) {
            boundaryMask[idx] = 1;
            boundaryIndices.push(idx);
          } else {
            interiorIndices.push(idx);
          }
        }
      }
      if (POISSON_CONFIG_OPTIMIZED.measurePerformance) {
        console.log(`[Mask Building] Time: ${(performance.now() - startMask).toFixed(2)}ms`);
        console.log(
          `  Shape pixels: ${shapePixelCount} / ${width * height} (${(shapePixelCount / (width * height) * 100).toFixed(1)}%)`
        );
        console.log(`  Interior pixels: ${interiorIndices.length}`);
        console.log(`  Boundary pixels: ${boundaryIndices.length}`);
      }
      const sparseData = buildSparseData(
        shapeMask,
        boundaryMask,
        new Uint32Array(interiorIndices),
        new Uint32Array(boundaryIndices),
        width,
        height
      );
      const startSolve = performance.now();
      const u = solvePoissonSparse(sparseData, shapeMask, boundaryMask, width, height);
      if (POISSON_CONFIG_OPTIMIZED.measurePerformance) {
        console.log(`[Poisson Solve] Time: ${(performance.now() - startSolve).toFixed(2)}ms`);
      }
      let maxVal = 0;
      let finalImageData;
      for (let i = 0; i < interiorIndices.length; i++) {
        const idx = interiorIndices[i];
        if (u[idx] > maxVal) maxVal = u[idx];
      }
      const tempCanvas = document.createElement("canvas");
      tempCanvas.width = width;
      tempCanvas.height = height;
      const tempCtx = tempCanvas.getContext("2d");
      const tempImg = tempCtx.createImageData(width, height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          const px = idx * 4;
          if (!shapeMask[idx]) {
            tempImg.data[px] = 255;
            tempImg.data[px + 1] = 255;
            tempImg.data[px + 2] = 255;
            tempImg.data[px + 3] = 0;
          } else {
            const poissonRatio = u[idx] / maxVal;
            let gray = 255 * (1 - poissonRatio);
            tempImg.data[px] = gray;
            tempImg.data[px + 1] = gray;
            tempImg.data[px + 2] = gray;
            tempImg.data[px + 3] = 255;
          }
        }
      }
      tempCtx.putImageData(tempImg, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tempCanvas, 0, 0, width, height, 0, 0, originalWidth, originalHeight);
      const outImg = ctx.getImageData(0, 0, originalWidth, originalHeight);
      const origPadX = Math.ceil(originalWidth * paddingSize);
      const origPadY = Math.ceil(originalHeight * paddingSize);
      const originalCanvas = document.createElement("canvas");
      originalCanvas.width = originalWidth;
      originalCanvas.height = originalHeight;
      const originalCtx = originalCanvas.getContext("2d");
      originalCtx.drawImage(img, origPadX, origPadY, originalWidth - 2 * origPadX, originalHeight - 2 * origPadY);
      const originalData = originalCtx.getImageData(0, 0, originalWidth, originalHeight);
      for (let i = 0; i < outImg.data.length; i += 4) {
        const a = originalData.data[i + 3];
        const upscaledAlpha = outImg.data[i + 3];
        if (a === 0) {
          outImg.data[i] = 255;
          outImg.data[i + 1] = 0;
        } else {
          outImg.data[i] = upscaledAlpha === 0 ? 0 : outImg.data[i];
          outImg.data[i + 1] = a;
        }
        outImg.data[i + 2] = 255;
        outImg.data[i + 3] = 255;
      }
      ctx.putImageData(outImg, 0, 0);
      finalImageData = outImg;
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("Failed to create PNG blob"));
          return;
        }
        if (POISSON_CONFIG_OPTIMIZED.measurePerformance) {
          const totalTime = performance.now() - totalStartTime;
          console.log(`[Total Processing Time] ${totalTime.toFixed(2)}ms`);
          if (scaleFactor < 1) {
            const estimatedFullResTime = totalTime * Math.pow(originalWidth * originalHeight / (width * height), 1.5);
            console.log(`[Estimated time at full resolution] ~${estimatedFullResTime.toFixed(0)}ms`);
            console.log(
              `[Time saved] ~${(estimatedFullResTime - totalTime).toFixed(0)}ms (${Math.round(estimatedFullResTime / totalTime)}\xD7 faster)`
            );
          }
        }
        resolve({
          imageData: finalImageData,
          pngBlob: blob
        });
      }, "image/png");
    };
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = typeof file === "string" ? file : URL.createObjectURL(file);
  });
}
function buildSparseData(shapeMask, boundaryMask, interiorPixels, boundaryPixels, width, height) {
  const pixelCount = interiorPixels.length;
  const neighborIndices = new Int32Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const idx = interiorPixels[i];
    const x = idx % width;
    const y = Math.floor(idx / width);
    neighborIndices[i * 4 + 0] = x < width - 1 && shapeMask[idx + 1] ? idx + 1 : -1;
    neighborIndices[i * 4 + 1] = x > 0 && shapeMask[idx - 1] ? idx - 1 : -1;
    neighborIndices[i * 4 + 2] = y > 0 && shapeMask[idx - width] ? idx - width : -1;
    neighborIndices[i * 4 + 3] = y < height - 1 && shapeMask[idx + width] ? idx + width : -1;
  }
  return {
    interiorPixels,
    boundaryPixels,
    pixelCount,
    neighborIndices
  };
}
function solvePoissonSparse(sparseData, shapeMask, boundaryMask, width, height) {
  const ITERATIONS = POISSON_CONFIG_OPTIMIZED.iterations;
  const C = 0.01;
  const u = new Float32Array(width * height);
  const { interiorPixels, neighborIndices, pixelCount } = sparseData;
  const startTime = performance.now();
  const omega = 1.9;
  const redPixels = [];
  const blackPixels = [];
  for (let i = 0; i < pixelCount; i++) {
    const idx = interiorPixels[i];
    const x = idx % width;
    const y = Math.floor(idx / width);
    if ((x + y) % 2 === 0) {
      redPixels.push(i);
    } else {
      blackPixels.push(i);
    }
  }
  for (let iter = 0; iter < ITERATIONS; iter++) {
    for (const i of redPixels) {
      const idx = interiorPixels[i];
      const eastIdx = neighborIndices[i * 4 + 0];
      const westIdx = neighborIndices[i * 4 + 1];
      const northIdx = neighborIndices[i * 4 + 2];
      const southIdx = neighborIndices[i * 4 + 3];
      let sumN = 0;
      if (eastIdx >= 0) sumN += u[eastIdx];
      if (westIdx >= 0) sumN += u[westIdx];
      if (northIdx >= 0) sumN += u[northIdx];
      if (southIdx >= 0) sumN += u[southIdx];
      const newValue = (C + sumN) / 4;
      u[idx] = omega * newValue + (1 - omega) * u[idx];
    }
    for (const i of blackPixels) {
      const idx = interiorPixels[i];
      const eastIdx = neighborIndices[i * 4 + 0];
      const westIdx = neighborIndices[i * 4 + 1];
      const northIdx = neighborIndices[i * 4 + 2];
      const southIdx = neighborIndices[i * 4 + 3];
      let sumN = 0;
      if (eastIdx >= 0) sumN += u[eastIdx];
      if (westIdx >= 0) sumN += u[westIdx];
      if (northIdx >= 0) sumN += u[northIdx];
      if (southIdx >= 0) sumN += u[southIdx];
      const newValue = (C + sumN) / 4;
      u[idx] = omega * newValue + (1 - omega) * u[idx];
    }
  }
  const tmp = new Float32Array(width * height);
  for (let smooth = 0; smooth < 3; smooth++) {
    tmp.set(u);
    for (let i = 0; i < pixelCount; i++) {
      const idx = interiorPixels[i];
      const eastIdx = neighborIndices[i * 4 + 0];
      const westIdx = neighborIndices[i * 4 + 1];
      const northIdx = neighborIndices[i * 4 + 2];
      const southIdx = neighborIndices[i * 4 + 3];
      let sum = 0;
      let count = 0;
      if (eastIdx >= 0) {
        sum += tmp[eastIdx];
        count++;
      }
      if (westIdx >= 0) {
        sum += tmp[westIdx];
        count++;
      }
      if (northIdx >= 0) {
        sum += tmp[northIdx];
        count++;
      }
      if (southIdx >= 0) {
        sum += tmp[southIdx];
        count++;
      }
      u[idx] = count > 0 ? (tmp[idx] + sum / count) * 0.5 : tmp[idx];
    }
  }
  if (POISSON_CONFIG_OPTIMIZED.measurePerformance) {
    const elapsed = performance.now() - startTime;
    console.log(`[Optimized Poisson Solver (SOR \u03C9=${omega})]`);
    console.log(`  Working size: ${width}\xD7${height}`);
    console.log(`  Iterations: ${ITERATIONS}`);
    console.log(`  Time: ${elapsed.toFixed(2)}ms`);
    console.log(`  Interior pixels processed: ${pixelCount}`);
    console.log(`  Speed: ${(ITERATIONS * pixelCount / (elapsed * 1e3)).toFixed(2)} Mpixels/sec`);
  }
  return u;
}
