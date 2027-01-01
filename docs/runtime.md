# Runtime

The package's main entry is the runtime the components are built on, for use without Astro or to build more: every effect as a function (`lightField(el, config)` and so on: start it on an element, get back a function that stops it), and the parts they share. Each module can also be imported on its own, which keeps a page's script small: `import { glassSheen } from '@arraypress/effects-astro/runtime/glass-sheen'`.

| Export | |
|---|---|
| `paperShader(el, config)`, `paperSettings`, `paperValues` | Paper's shaders, and the settings and values for a shader and preset |
| `scene(el, config)`, `sceneSettings` | `<Scene>`: an `@logomarks/shaders` scene on an element's canvas, and its props as that package's options |
| `paperLook(el, config)`, `paperLookSettings`, `PAPER_LOOKS` | The Paper looks (`<ColorPanels>`…): a look's plain props as a Paper shader's settings, and the looks by name |
| `createStage(el, options)` | A full-canvas effect drawn with WebGPU: device, shader, sizing, the loop, reduced motion, clean-up ([how to write one](webgpu.md)) |
| `getGpu`, `hasGpu`, `createPass`, `onto`, `vertexBuffer`, `gpuImage`, `gpuBytes`, `createFeedback`, `repaint` | The parts under it: the page's one device, a drawing step, pictures on the GPU, last frame fed back, and a canvas's picture put back before it is read |
| `createCanvas2D(el, options)`, `claimCanvas(el)`, `grainPattern`, `grainOnto` | The same for Canvas 2D effects (taking over a canvas the host claimed for WebGPU), and grain laid onto strokes only |
| `createFluid(gpu, options)`, `stir(fluid, el, options)` | A Stable Fluids solve, and its pointer hookup |
| `createPoints(gpu, options)`, `projectPoint`, `WGSL_PROJECT` | Particles as soft points, with a 3D projection matched in JavaScript |
| `drawShape`, `samplePoints`, `gridPoints`, `distanceField`, `blurField`, `fontAt` | Shapes from text or images, and what effects take from them |
| `WGSL_STUDIO`, `lightVector` (`glass-optics`) | A small studio for glass to mirror and Schlick's fresnel, shared by GlassDrop and GlassStack |
| `dropAt`, `dropCycle`, `dropLayout` (`glass-drop-plan`) | GlassDrop's timeline (what the sequence is doing at a moment; `Infinity` the final state) and where the glass and the logo sit, so a page can lay a still exactly under it |
| `sliceRuns`, `runsTexture`, `slabGrowth` (`slab-runs`); `stackLayout`, `sliceTints` | GlassStack's slicing, its intro, where the stack sits and each slice's tint |
| `hash33`, `grad`, `gnoise`, `noiseField` (`hash-noise`), `WGSL_HASH33`, `WGSL_GRADIENT_NOISE`, `WGSL_NOISE_FIELD` (`wgsl`) | Hash without Sine and gradient noise on it, as WGSL and as matching JS, so a shader and its JS twin (a still, a test) agree |
| `bayer`, `WGSL_BAYER` | The 8×8 Bayer ordered-dither threshold, as WGSL and as matching JS, shared by DitherField and DitherGradient |
| `gpuGlyphs`, `GLYPH_SETS`, `WGSL_GLYPHS` | Text characters as a texture, for ASCII effects |
| `createTrackers(el, count)` | Machine-vision tracker boxes over an effect |
| `createFountain(options)`, `fadeSteps`, `shadeAt`, `tierSizes`, `pixelRect`, `inkedCells`, `MAX_PIXELS` | `<PixelFountain>`'s pure, seeded simulation (fixed 60 Hz steps, a pooled 400 pixels), its colour ramp, its grid snapping and the cells a wordmark fills |
| `textNodesWithin(root, skip)`, `paintGlyphs(ctx, texts, origin)` | Text nodes at any depth, and text redrawn into a canvas glyph by glyph where the browser laid it out |
| `parseColor`, `toHex`, `toOklab`, `fromOklab`, `mixOklab`, `paletteAt`, `WGSL_OKLAB`, `WGSL_PALETTE`, `WGSL_NOISE`, `WGSL_QUIET`, `WGSL_COVER`, `paletteUniform`, `quietUniform` | Colour in Oklab and shared shader pieces |
| `isLand(lat, lon)`, `LAND`, `CITIES` | Where the land is (Natural Earth, 1.5°), and cities by name |
| `inView(el, show)` | A callback as an element scrolls into view |
| `scrollReveal(config)`, `REVEAL_CLASSES` | Class-based scroll reveal for a whole page |
| `animate(el, frame, hooks?)` | A frame callback on the page's one loop, while `el` is near the screen (`hooks.hold`: told when an export holds it, with the pixel ratio to draw at) |
| `holdFrames(root, { ratio })` | Holds the effects under `root` for an export: the loop leaves them, `seek(ms)` draws them by hand at exact times from 0 (stepped 1/60 s), `ready()`, `release()` |
| `frameNow()` | The time effects draw at: `performance.now()`, or the held time while an export holds effects |
| `budget(cap)` | A cap on how many effects run at once: the rest wait their turn and start as one stops (with `whenNear`, a wall of cards stays smooth) |
| `pointerIn`, `trail`, `pressAt`, `CLICK_IGNORE` | The pointer over an element, its strokes, and presses |
| `pixelRatio`, `isMobileGpu`, `prefersReducedMotion`, `canHover` | The device checks every effect makes |
| `mount(selector, setup)`, `readConfig`, `watchColors` | Start an effect on every matching element, now and after each view transition |

## Export

Pictures, plain SVG, GIF and video of an element on the page, made in the browser. These are imported by path only (`import { snapshot } from '@arraypress/effects-astro/runtime/export/snapshot'`), not from the main entry. SVG is drawn from `data:` URLs, never `blob:`, so a page whose CSP allows `img-src data:` can use them. `export/video` needs [mediabunny](https://mediabunny.dev), an optional peer dependency: `npm install mediabunny`.

| Module | Exports | |
|---|---|---|
| `export/snapshot` | `snapshot(el, { square, skip, live })` | An element as a self-contained SVG (`<foreignObject>`, every computed style inline, pictures, canvases and fonts inlined): `svg(scale)` draws it pixel for pixel; `update(moved)` rewrites what a stepped `clock` moved |
| `export/clean-svg` | `cleanSvg(el, long)`, `cleanIssues(el)` | An element rebuilt as plain SVG (rects, pictures, inline SVG, `<text>`) that a design tool can edit; `cleanIssues` lists what stops it (a filter, a gradient, a shadow…), and `cleanSvg` refuses then |
| `export/clock` | `clock(root)` | The CSS animations under an element, paused and stepped by hand (`seek(ms)`, `moved()`, `release()`) for an exact recording |
| `export/raster` | `drawSvg(svg, width, height, canvas?, settle?)`, `rasterize(svg, { width, height }, type?, quality?)`, `imageOf(canvas, type?, quality?)`, `pngOf`, `svgDataUrl`, `decodeImage` | SVG to a canvas, and a canvas or an SVG to a PNG (or a JPEG at a quality) |
| `export/video` | `record({ width, height, fps, duration, draw, progress, signal })`, `canRecord()` | Frames drawn by you to MP4 (H.264), or WebM where the browser cannot encode it; WebCodecs. One quality throughout, held to a ceiling (12 Mbps for a 1080 × 1350 post) where the first frames would go over it |
| `export/gif` | `gifOf(frames, { width, height, loop, matte })`, `encodeGif({ width, height, frames, loop, matte })` | SVG drawings, or pixels, each held for its own time, as a looping GIF; a clear ground stays clear |
| `export/save` | `save(data, filename)`, `fileSlug(text)` | A file handed to the browser to save, and a name for it from any text |
| `export/field-video` | `recordField(el, { cycle, speed, fade, width, fps, restart, over, progress, signal })`, `fieldFrames(el, { width, fps, speed, restart })`, `loopPlan(total, fade)` | A live effect (a WebGPU or Canvas 2D field) and what sits on it as a seamless looping video: the effect held (`holdFrames`), started again from time 0 and stepped frame by frame at the video's resolution, each frame read into a `live` snapshot; the loop closed by a crossfade, or recorded whole when the effect declares an exact loop (`data-effect-cycle`, as the paint drip does); words an effect writes as it runs are read each frame (`data-effect-text`, the long shadow's angle); `over(t, canvas)` draws on each finished frame, for something that keeps its own time over the effect (an animated logo) |
| `export/fonts`, `export/fetch`, `export/styles` | `fontFaceCss(el)`, `toDataUrl(url)`, `inlineCssUrls(css)`, `declarations(el)`, `releaseDefaults()` | The pieces under them: the `@font-face` rules an element's text uses, files as `data:` URLs, computed style as the few declarations that matter |

```js
import { snapshot } from '@arraypress/effects-astro/runtime/export/snapshot';
import { drawSvg, pngOf } from '@arraypress/effects-astro/runtime/export/raster';
import { save, fileSlug } from '@arraypress/effects-astro/runtime/export/save';

const snap = await snapshot(card);
const k = 2160 / Math.max(snap.width, snap.height);
const canvas = await drawSvg(snap.svg(k), Math.round(snap.width * k), Math.round(snap.height * k));
save(await pngOf(canvas), `${fileSlug(title)}.png`);
```
