# WebGPU: the shared stage, and porting an effect

The effects are moving from WebGL to WebGPU, with no WebGL behind them in the end: a browser without WebGPU keeps the still every effect already has under its canvas. Each port sits beside the file it replaces as `<name>.gpu.js`, with the same function name, settings and picture, until all of them have moved. Three have: [blown-water](../src/runtime/blown-water.gpu.js) (geometry, added light, several passes), [ribbed-wave](../src/runtime/ribbed-wave.gpu.js) (one full-screen pass) and [photo-glitch](../src/runtime/photo-glitch.gpu.js) (a picture and its mipmaps). Read the nearest of them first.

- [The parts](#the-parts)
- [A stage](#a-stage)
- [Passes, feedback, pictures, geometry](#passes-feedback-pictures-geometry)
- [What changes from GLSL to WGSL](#what-changes-from-glsl-to-wgsl)
- [What changes from WebGL](#what-changes-from-webgl)
- [Porting one](#porting-one)
- [At the switch-over](#at-the-switch-over)

## The parts

| Module | What it is |
|---|---|
| `gpu` | The page's one device: `getGpu()` (a promise; null without WebGPU), kept shaders, pipelines and samplers, what happens when it is lost |
| `gpu-stage` | `createGpuStage(el, options)`: the twin of `createStage` |
| `gpu-pass` | `createPass(gpu, options)`: one drawing step, a shader with its settings and pictures; `onto(encoder, view)` opens a target |
| `uniforms` | Named fields to the bytes WGSL reads. `createPass` uses it; you only write the types |
| `gpu-texture` | `gpuImage(gpu, image, { mipmap })`: a picture on the GPU. `gpuBytes(gpu, { channels })`: one made of bytes (a distance field, a mask), empty until `write` |
| `gpu-feedback` | `createGpuFeedback(gpu, { scale, format })`: last frame faded with the new one added; with a fade of 0, a pair of targets for a blur |
| `wgsl` | The shared shader pieces: `WGSL_OKLAB`, `WGSL_PALETTE`, `WGSL_HASH33`, `WGSL_GRADIENT_NOISE`, `WGSL_NOISE_FIELD`, `WGSL_NOISE`, `WGSL_BAYER`, `WGSL_QUIET`, `WGSL_COVER` |
| `pacing` | The frame rate cap and the resolution that steps down, shared with the WebGL stage |
| `repaint` | `repaint(canvas)`: puts a WebGPU canvas's picture back before something reads it |

## A stage

```js
const { stage, stop } = createGpuStage(el, {
	shader: SHADER,                                  // WGSL with a fragment entry `fs`
	uniforms: { time: 'f32', tint: 'vec3f' },        // read as u.time, u.tint; u.res is always there
	textures: { photo: 'linear' },                   // read as photo, with photoSampler
	alpha: false,
	fps: SLOW_FPS,
	async setup({ gpu, set, bind, keep }) {          // once a device: make what belongs to it
		set({ tint: [1, 0.3, 0.8] });
		bind({ photo: keep(await gpuImage(gpu, await loadImage(src), { mipmap: true })).view });
	},
	resize({ set, canvas }) {},                      // after each resize, and before the first frame
	update({ encoder }, now, dt) {},                 // each frame, first: passes of your own
	frame({ set }, now, dt) { set({ time: now / 1000 }); },
	after(stage, now, dt, render) {},                // each frame, last: draw on top
});
if (!stage) return stop;                             // no WebGPU: the canvas is gone, the still stays
```

- **It returns before there is a device.** `stop` works at once and at any time. `stage` is only `{ canvas, still, redraw }`; everything that draws is handed to the callbacks.
- **`setup` runs again on a new device** when one is lost. Whatever belongs to the device is made there, and given to `keep`, which destroys it at the end. Load a photo outside the device's life (`photo ??= loadImage(src)`), so it isn't fetched twice. Return a clean-up if there is something else to undo, or `false` when the effect can't run.
- **The still shows until the first frame**, and comes back if anything fails. The canvas is not touched until there is a frame to draw, so an opaque one doesn't cover the still.
- **`set` keeps values.** Set what never changes in `setup`, what depends on the size in `resize`, and only what moves in `frame`. A wrong name or the wrong number of values throws; something never set warns when it is first drawn.
- **`dt` is 0 when a frame is drawn again** (after a resize, a colour, or before the canvas is read). Such a frame must not move anything on. Ease after the pointer only when `dt > 0`, and once on the first frame.
- **`setup` may wait** for a font or a picture: return the clean-up as usual, from an `async` one.
- **An effect that sizes its own canvas** (`resize`) uses `dotCanvas` from `dot-canvas.js` where it draws in square dots. The
  stage skips a resize that leaves its ratio and the canvas's size alone, so such an effect has to clear `stage.ratio`, as
  `dotCanvas().fit` does.
- **An export holds it** like a WebGL stage: `holdFrames` waits for the device and the photo, and every frame asked for is drawn, whatever its `fps`.

## Passes, feedback, pictures, geometry

A pass draws into any texture. Make it in `setup`, draw it in `update`:

```js
const blur = keep(await createPass(gpu, { code: BLUR, uniforms: { tap: 'vec2f' }, textures: { last: 'linear' }, format: 'rg16float' }));
// each frame
blur.set({ tap: [1 / width, 0] });
blur.bind({ last: from });
const into = onto(encoder, to);
blur.draw(into);
into.end();
```

- **Drawing one pass twice in a frame is fine.** All the writes of a frame reach the GPU before any of its drawing, so two draws sharing a buffer would both see the second one's values. A pass keeps a buffer for each draw of a frame.
- **Half floats need no asking.** `rgba16float` and `rg16float` can be drawn into, blended and read smoothly on every device, so there is no byte version to fall back to. Use `rg16float` when two channels are enough: half the memory.
- **Geometry** is a pass with its own `vs`, `buffers` saying what it reads, and `draw(render, { vertices, buffers })`. `vertexBuffer(gpu)` holds data that changes size. Drawn on the canvas, it goes in `after`; with `antialias: true` its pass takes `samples: 4`.
- **Particles** are `createGpuPoints` (`points.gpu.js`): the effect writes `particle(p)`, which gives each one its place, size,
  colour and strength from four numbers, and they are drawn as soft dots that add up. `WGSL_PROJECT` turns and projects them.
- **Depth.** `depth: true` on the stage gives the canvas a depth buffer, and each pass drawn in `after` says what it does with it
  (`depth: 'write'`, `'test'` or `'ignore'`), and which faces it leaves out (`cull`). An effect that is all geometry gives the
  stage no `shader`. Clip z runs from 0 to 1 here, not −1 to 1.
- **Photos go through `gpuImage`, always.** Safari reads an `<img>` some time after it is asked to, and by then its pixels may be
  another picture's: `gpuImage` decodes a copy and keeps it until the GPU is done. Never hand an `<img>` to
  `copyExternalImageToTexture`.
- **Work that comes back late** (a logo drawn at the canvas's size, the next slide) goes through `latest()` (`latest.js`): only
  the newest is used, and none after a stop. Set every setting in `setup`, as a frame may be drawn before a picture arrives.
- **Shared by the glass logos** are `glass-optics.gpu.js` (the studio they mirror, the photo behind them) and `ramp.gpu.js` (a
  gradient of up to five colours). `withDefaults` (`settings.js`) fills an effect's settings in from its defaults.
- **`giveUp`** on the stage is called when the effect can't run or go on, for one with more to put away than its canvas.
- **A late upload** (a picture or a shape that comes after a device is lost) is dropped by counting: the clean-up `setup` returns
  moves the count on, and what comes back with an old one is thrown away.
- **Samplers repeat both ways or neither.** The planet, whose map wraps across and not up, reads through two; topography's
  lattice, which repeats unsmoothed, is read with `textureLoad` and `& 63`. Pictures and samplers can be passed to functions.
- **Simulations.** `createFluid` (`fluid.gpu.js`) is the fluid behind ink and light-field, and `height-field.gpu.js` the water behind
  image-ripple and liquid-metal. Never call `gpu.run` inside a frame; to warm a simulation up, call it once a step in `setup`.
- **Numbers finer than a half float** go in `fine.gpu.js`: two halves each, blended in the shader. A 32-bit float texture can't be
  read smoothly on every device, and a slope taken from halves shows steps.
- **`pal()` called many times** in one shader has crashed Apple's shader compiler: choose the colour first, then convert once.
- **Compile in `setup`, never in a frame.** The same source is compiled once a page, so ten cards of one effect share it. Keep settings out of the source for that reason: a number written into the shader makes a new one for every value.

## What changes from GLSL to WGSL

Checked on Chrome 161 and WebKit 27.2.

| GLSL here | WGSL | Mind |
|---|---|---|
| `gl_FragCoord.xy`, from the bottom | `@builtin(position) pos`, `pos.xy` from the **top** | Where the GLSL says `uRes.y - gl_FragCoord.y`, say `pos.y`. Where it uses `gl_FragCoord.y` as it is, say `u.res.y - pos.y` |
| `vUv`, y up | `pos.xy / u.res`, y down | A texture's origin is the top left too, so a picture or a target is read the right way up with no flip: drop every `1.0 - uv.y` that was there for that |
| Clip space y up | The same | Geometry keeps its positions |
| A direction, a normal, a slope along y | Its sign turns with the coordinate | The easiest thing to miss: the picture is right and the light comes from below |
| `quietUniform`, centred, **y up** | The same values | Hand `quietOpen` a point with y up: `vec2f(q.x, -q.y)` |
| `mod(a, b)`, never negative | `a % b` takes the sign of `a`: `-5.5 % 2.0` is -1.5 | Where `a` can be negative: `a - b * floor(a / b)`. `mod` itself is a reserved word |
| `texture2D(t, uv)` anywhere | `textureSample` only where every pixel takes the same path | Not in an `if` on something that varies, nor **after an early return**. There: `textureSampleLevel(…, 0.0)` for a picture without mipmaps; with them, `diagnostic(off, derivative_uniformity);` and `textureSample`, as photo-glitch does. `textureSampleGrad` with `dpdx` and `dpdy` picks other mipmaps than GLSL did |
| `texture2D(t, uv, bias)` | `textureSampleBias` | The same rule |
| `pow(x, 3.0)` with `x` below 0 | Not defined | Multiply it out |
| `atan(y, x)` | `atan2(y, x)` | |
| `c ? a : b` | `select(b, a, c)` | **False first** |
| `clamp(v, 0.0, 1.0)`, `max(v, 0.0)`, `step(0.5, v)` on a vector | Both sides vectors: `clamp(v, vec3f(0.0), vec3f(1.0))` | `mix(a, b, number)` is fine |
| `float x = 1.0; x = …` | `var x = 1.0;` (`let` can't change) | A function can't write to its parameters: copy into a `var` |
| `int i` times a float | `f32(i) * x` | A plain `2 * x` is fine |
| Two functions of one name | Not allowed | Name them apart |
| `const` arrays, `for` | The same; `for (var i = 0; i < 3; i++)` | |
| `precision highp float;` | Gone | Everything is 32 bits |
| `#define`, `#if` | Gone | A `const`, or the JavaScript that writes the source |
| Names such as `ref`, `target`, `smooth`, `final`, `macro`, `active`, `loop`, `patch`, `from`, `type` | Reserved | The compiler says so. A local called `u` would hide the uniforms |
| `v.xy = …` | Works here, but only lately (`swizzle_assignment`) | An older browser refuses the shader: set the components, or the whole vector |

**Settings (uniforms).** A `vec3f` starts on a multiple of 16 bytes and takes 12, so an `f32` after it falls in the gap; items of an array are 16 bytes apart. The packer does this from the types, so order doesn't matter. `array<f32, n>` and `array<vec2f, n>` are refused: newer browsers take them and older ones don't, so pack them in `vec4f`s (`u.omega[i / 4][i % 4]`). The effects' `uniform float x[n]` and `vec2 x[n]` need this: moire-lines, water-surface, ocean, topography, halo-ring. A `vec3f` array is given as a list of lists.

## What changes from WebGL

- **A canvas holds its picture only for the task that drew it.** The screen keeps showing it, but `drawImage(canvas)`, `toDataURL` or `getImageData` a moment later read a blank. Call `repaint(canvas)` first, then read with no `await` between. The library's snapshot and recorder do; so must anything else that reads an effect's canvas.
- **Colours.** The canvas is `bgra8unorm`, or whatever `gpu.format` says, and never an `-srgb` one: shaders give out the sRGB numbers CSS uses, as before. An `-srgb` target would brighten everything.
- **Alpha.** Premultiplied, as before: return `vec4f(colour * a, a)`. `blend: 'over'` expects it too.
- **Pictures** come in as the browser decoded them, unflipped and not premultiplied. There is no `generateMipmap`: `gpuImage` makes the smaller sizes by halving.
- **Grain.** A hash of a pixel's place magnifies the last rounding of it, so a place that isn't in whole pixels gives each browser
  its own specks. Hash whole pixels: `floor(pos.xy)`, and whole steps from one frame to the next.
- **A `smoothstep` that runs backwards** (its first edge the higher) isn't defined: write `1.0 - smoothstep(lo, hi, x)`.
- **A simulation drifts.** The last bit of a number grows, so compare the first frames closely and later ones by eye.
- **Two differences that aren't mistakes** when comparing: antialiased edges, as WebGL keeps its canvas bottom row first and its
  four samples a pixel come out mirrored; and soft dots by a level or few, as WebGL steps `gl_PointCoord` in sixteenths of a
  pixel. Compare a see-through canvas over black and over white: the colour of an almost clear pixel means nothing.
- **Mipmaps by derivative** compare each pixel with its neighbour in a block of 2 × 2. WebGL counts those blocks from the bottom and WebGPU from the top, so with an odd number of rows they pair up differently, and where a coordinate jumps, the hairline along the jump can fall on its other side. It is no error in the port. To prove one, compare again with the mipmaps off in both versions, or with the port drawn upside down and turned back: what is left is the port's. A picture bent hard, as ribbed glass bends it, can differ this way at even heights too.
- **No points with a size.** `gl.POINTS` draws one pixel. A particle is a quad: four vertices (`triangle-strip`), or six, and an instance each, its size worked out in `vs` and `gl_PointCoord` passed on as a corner.
- **Nothing is shared but the device**, so the state one effect leaves behind can't reach another, `shareContexts` has no part in it, and there is no limit of sixteen.
- **Errors come late**, in `uncapturederror`, not where they were made; the first few are written to the console.

## Porting one

1. **Read the WebGL file**: its shader, what it sets once, on a resize and each frame, and what else it draws.
2. **Share what isn't drawing.** The simulation, the defaults, the settings worked out from the config and the still stay in the old file. If one isn't exported, export it, and its type. Never copy it.
3. **Write the shader**, keeping the comments and the order of the lines, so the two can be read side by side. Shared pieces go in `wgsl.js`.
4. **Write the function**: the same name, arguments and `dataset` marks, the same `alpha`, `scale`, `fps` and `still`. Export the still again from the new file, and write its `.gpu.d.ts`.
5. **Add it to a file in `tests/ported/`**, with settings that turn everything on. Without a GPU, that checks every setting is declared, set and read, every picture is bound, and stopping frees it all.
6. **Compare the two pictures** on a real GPU: the same settings, seed and held time (`holdFrames(el, { ratio })`, `ready()`, `seek(ms)`), at 1x and 2x, at an even and an odd height, at the start and well into the motion. Take the largest and the mean difference, and look at them. One or two levels is rounding; anything along an edge or a row wants a reason.
7. **Try it as it lives**: stopped before it has started; stopped and started on one element; its device lost (`(await getGpu()).device.destroy()`); `navigator.gpu` missing; reduced motion; a colour changed live; a snapshot and a recording.

Headless Chromium uses the real GPU with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist --enable-unsafe-webgpu` (on a Mac). Playwright's WebKit has WebGPU as well: try both, their compilers refuse different things.

## At the switch-over

When every effect has moved, each `<name>.gpu.js` becomes `<name>.js` and the WebGL goes. Then:

- What was exported only for the two versions to share goes private again (`COLORS`, `BACKGROUND`, `COOL` and the like), and the
  headers stop saying "drawn with WebGPU: the same settings, the same picture".
- `scene.js` hands `@logomarks/shaders` the page's device (`device: gpu.device`, after `await getGpu()`; without one it leaves the
  still), and on `gpu.onLost` stops the scene and starts it on the next device: the library doesn't replace one it was given. Its
  header and `Scene.astro` lose the contexts, the four seconds and the fresh canvas; `lazy: false` means "get ready at once".
- `quietUniform` and `paletteUniform`, which make plain numbers, move out of `glsl.js` before it is deleted.
- `ink-field/motion.js`, `liquid-metal/touch.js` and `liquid-metal/layout.js` don't draw, and stay.
- `glyphs`: `createGlyphs` and `GLSL_GLYPHS` go. `water-surface`: `wavePhases` no longer leaves every other
  slot empty. `fluted-bokeh`: its `f()` number helper goes. `tests/shader-background.test.js`: its GLSL checks go.
- The grain of the `grain-gradient` preset steps in whole pixels, so every browser draws the same specks; the same for `silk` and
  `mesh-gradient`.
- `isoCamera` gives z from 0 to 1 itself, and the city's shader stops converting it. Which of its windows are lit is taken `flat`,
  so every device lights the same ones.
- The stage learns to hold a still picture that can be recorded (`still: true` keeps an effect out of `holdFrames`), so Paper's
  shaders with no `time`, such as `paper-texture`, stop drawing the same frame again and again.
- The stage gets an option for an effect that sizes its own canvas, in place of `dotCanvas().fit` clearing its ratio.
