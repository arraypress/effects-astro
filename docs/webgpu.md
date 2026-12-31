# Drawing with WebGPU

Every effect here that draws with a shader draws with WebGPU: one device for the page, each effect straight into its own canvas. There is no WebGL behind it. A browser without WebGPU keeps the still every effect has under its canvas. This is how the shared parts work, and what to mind when writing an effect or bringing in a shader from elsewhere.

Three effects to read first: [ribbed-wave](../src/runtime/ribbed-wave.js) (one full-screen pass), [photo-glitch](../src/runtime/photo-glitch.js) (a picture and its mipmaps) and [blown-water](../src/runtime/blown-water.js) (geometry, added light, several passes).

- [The parts](#the-parts)
- [A stage](#a-stage)
- [Passes, feedback, pictures, geometry](#passes-feedback-pictures-geometry)
- [What to mind](#what-to-mind)
- [Bringing in a GLSL shader](#bringing-in-a-glsl-shader)
- [Adding an effect](#adding-an-effect)

## The parts

| Module | What it is |
|---|---|
| `gpu` | The page's one device: `getGpu()` (a promise; null without WebGPU), kept shaders, pipelines and samplers, what happens when it is lost |
| `stage` | `createStage(el, options)`: a full-canvas effect's whole life |
| `pass` | `createPass(gpu, options)`: one drawing step, a shader with its settings and pictures; `onto(encoder, view)` opens a target |
| `uniforms` | Named fields to the bytes WGSL reads. `createPass` uses it; you only write the types |
| `texture` | `gpuImage(gpu, image, { mipmap })`: a picture on the GPU. `gpuBytes(gpu, { channels })`: one made of bytes (a distance field, a mask), empty until `write` |
| `feedback` | `createFeedback(gpu, { scale, format })`: last frame faded with the new one added; with a fade of 0, a pair of targets for a blur |
| `points` | `createPoints(gpu, options)`: particles as soft dots that add up |
| `fluid`, `height-field` | A real fluid, and a water surface, as simulations on the GPU |
| `glyphs`, `ramp`, `glass-optics`, `fine` | Characters as a texture; a gradient of up to five colours; the studio the glass logos mirror; numbers finer than a half float |
| `wgsl` | The shared shader pieces: `WGSL_OKLAB`, `WGSL_PALETTE`, `WGSL_HASH33`, `WGSL_GRADIENT_NOISE`, `WGSL_NOISE_FIELD`, `WGSL_NOISE`, `WGSL_BAYER`, `WGSL_QUIET`, `WGSL_COVER`, and `quietUniform` and `paletteUniform`, which make the numbers two of them read |
| `pacing` | The frame rate cap and the resolution that steps down |
| `repaint` | `repaint(canvas)`: puts a canvas's picture back before something reads it |

## A stage

```js
const { stage, stop } = createStage(el, {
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
- **An effect that sizes its own canvas** says `ownSize: true` and does it in `resize`; one drawn in square dots uses `dotCanvas`
  (`dot-canvas.js`).
- **`still: true` is a picture that doesn't move**: it is drawn once, and again after a resize or `redraw`. An export can still hold it.
- **An export holds it**: `holdFrames` waits for the device and the photo, and every frame asked for is drawn, whatever its `fps`.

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
- **Half floats need no asking.** `rgba16float` and `rg16float` can be drawn into, blended and read smoothly on every device, so nothing needs a byte version to fall back to. Use `rg16float` when two channels are enough: half the memory.
- **Geometry** is a pass with its own `vs`, `buffers` saying what it reads, and `draw(render, { vertices, buffers })`. `vertexBuffer(gpu)` holds data that changes size. Drawn on the canvas, it goes in `after`; with `antialias: true` its pass takes `samples: 4`.
- **Particles** are `createPoints` (`points.js`): the effect writes `particle(p)`, which gives each one its place, size,
  colour and strength from four numbers, and they are drawn as soft dots that add up. `WGSL_PROJECT` turns and projects them.
- **Depth.** `depth: true` on the stage gives the canvas a depth buffer, and each pass drawn in `after` says what it does with it
  (`depth: 'write'`, `'test'` or `'ignore'`), and which faces it leaves out (`cull`). An effect that is all geometry gives the
  stage no `shader`. Clip z runs from 0 to 1.
- **Photos go through `gpuImage`, always.** Safari reads an `<img>` some time after it is asked to, and by then its pixels may be
  another picture's: `gpuImage` decodes a copy and keeps it until the GPU is done. Never hand an `<img>` to
  `copyExternalImageToTexture`.
- **Work that comes back late** (a logo drawn at the canvas's size, the next slide) goes through `latest()` (`latest.js`): only
  the newest is used, and none after a stop. Set every setting in `setup`, as a frame may be drawn before a picture arrives.
- **Shared by the glass logos** are `glass-optics.js` (the studio they mirror, the photo behind them) and `ramp.js` (a
  gradient of up to five colours). `withDefaults` (`settings.js`) fills an effect's settings in from its defaults.
- **`giveUp`** on the stage is called when the effect can't run or go on, for one with more to put away than its canvas.
- **A late upload** (a picture or a shape that comes after a device is lost) is dropped by counting: the clean-up `setup` returns
  moves the count on, and what comes back with an old one is thrown away.
- **Samplers repeat both ways or neither.** The planet, whose map wraps across and not up, reads through two; topography's
  lattice, which repeats unsmoothed, is read with `textureLoad` and `& 63`. Pictures and samplers can be passed to functions.
- **Simulations.** `createFluid` (`fluid.js`) is the fluid behind ink and light-field, and `height-field.js` the water behind
  image-ripple and liquid-metal. Never call `gpu.run` inside a frame; to warm a simulation up, call it once a step in `setup`.
- **Numbers finer than a half float** go in `fine.js`: two halves each, blended in the shader. A 32-bit float texture can't be
  read smoothly on every device, and a slope taken from halves shows steps.
- **`pal()` called many times** in one shader has crashed Apple's shader compiler: choose the colour first, then convert once.
- **Compile in `setup`, never in a frame.** The same source is compiled once a page, so ten cards of one effect share it. Keep settings out of the source for that reason: a number written into the shader makes a new one for every value.

## What to mind

- **A canvas holds its picture only for the task that drew it.** The screen keeps showing it, but `drawImage(canvas)`, `toDataURL` or `getImageData` a moment later read a blank. Call `repaint(canvas)` first, then read with no `await` between. The library's snapshot and recorder do; so must anything else that reads an effect's canvas.
- **Colours.** The canvas is `bgra8unorm`, or whatever `gpu.format` says, and never an `-srgb` one: shaders give out the sRGB numbers CSS uses. An `-srgb` target would brighten everything.
- **Alpha.** Premultiplied: return `vec4f(colour * a, a)`. `blend: 'over'` expects it too.
- **Pictures** come in as the browser decoded them, unflipped and not premultiplied. There is no `generateMipmap`: `gpuImage` makes the smaller sizes by halving.
- **Grain.** A hash of a pixel's place magnifies the last rounding of it, so a place that isn't in whole pixels gives each browser
  its own specks. Hash whole pixels: `floor(pos.xy)`, and whole steps from one frame to the next.
- **A `smoothstep` that runs backwards** (its first edge the higher) isn't defined: write `1.0 - smoothstep(lo, hi, x)`.
- **A simulation drifts.** The last bit of a number grows, so compare the first frames closely and later ones by eye.
- **Errors come late**, in `uncapturederror`, not where they were made; the first few are written to the console.
- **A `smoothstep` with two equal edges** divides by 0. It comes out as a hard step in the browsers tried, but WGSL doesn't promise it: keep the edges apart.
- **A derivative** (`fwidth`, `dpdx`) can't be taken where pixels go different ways, inside an `if` that varies. Take it before and pass it in.
- **At an odd size** the middle pixel sits exactly on 0, so an angle's cut or a cell's edge can fall either way.
- **There are no points with a size.** A particle is a quad: four vertices (`triangle-strip`) and an instance each, its size worked out in `vs` and its corner passed on.

## Bringing in a GLSL shader

A sketch or a shader from elsewhere is usually GLSL. Keep its comments and the order of its lines, so the two can be read side by side. Checked on Chrome 161 and WebKit 27.2.

| GLSL | WGSL | Mind |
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

**Settings (uniforms).** A `vec3f` starts on a multiple of 16 bytes and takes 12, so an `f32` after it falls in the gap; items of an array are 16 bytes apart. The packer does this from the types, so order doesn't matter. `array<f32, n>` and `array<vec2f, n>` are refused: newer browsers take them and older ones don't, so pack them in `vec4f`s (`u.omega[i / 4][i % 4]`). A `vec3f` array is given as a list of lists.

**Comparing the two.** Draw both at the same settings and time, and take the difference. One or two levels of 255 is rounding. These are no mistake either: antialiased edges (WebGL keeps its canvas bottom row first, so its four samples a pixel come out mirrored); soft dots by a few levels; and, at an odd height, anything that rests on a derivative, mipmaps among it: neighbours are paired in blocks of 2 × 2, counted from the bottom in WebGL and from the top here. Drawing one of them upside down and turning it back proves it. Compare a see-through canvas over black and over white: the colour of an almost clear pixel means nothing.

## Adding an effect

1. **Write what isn't drawing apart from what is**: the settings from the config (`withDefaults`), a simulation, the still. Plain functions, so a test can call them.
2. **Write the shader** in the same file, with every setting it reads listed and explained in `UNIFORMS`.
3. **Start it with `createStage`**, export its still, and write its `.d.ts`, its component and its row in [effects.md](effects.md). `npm run docs` writes COMPONENTS.md.
4. **Add it to a file in `tests/effects/`**, with settings that turn everything on. Without a GPU, that checks every setting is declared, set and read, every picture is bound, and stopping frees it all.
5. **Look at it on a real GPU**: at 1x and 2x, wide and tall, at the start and well into the motion.
6. **Try it as it lives**: stopped before it has started; stopped and started on one element; its device lost (`(await getGpu()).device.destroy()`); `navigator.gpu` missing; reduced motion; a colour changed live; a snapshot and a recording.

Paper's shaders are a fork of their own: see [its README](../src/vendor/paper/README.md).

Headless Chromium uses the real GPU with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist --enable-unsafe-webgpu` (on a Mac). Playwright's WebKit has WebGPU as well: try both, their compilers refuse different things.
