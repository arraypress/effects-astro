# Paper Shaders (vendored)

[Paper Shaders](https://github.com/paper-design/shaders), © 2026 Paper, under the Apache License 2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)), translated to WGSL and changed on the way. Translated from `@paper-design/shaders` 0.0.81.

- `shaders/<name>.js` is a shader, with the settings it reads and their types. It keeps Paper's names, comments and order. The settings lose their `u_`, and `type`, a word WGSL keeps for itself, is `kind`.
- `wgsl.js` holds the pieces several shaders share. The Bayer matrices are worked out, not written out as tables.
- `sizing.js` is Paper's vertex shader in JavaScript: the coordinates are worked out once a size and handed over as matrices.
- `logo-depth.js` prepares a logo for gem smoke and liquid metal. Heatmap prepares its own.
- `presets.js` is generated from `@paper-design/shaders-react` 0.0.81. It holds each shader's presets and the named options its settings take, as plain data.
- `get-shader-noise-texture.js` and `get-shader-color-from-string.js` are copied. The only change is that their source-map comments are removed, since the maps are not shipped.

Each translated file says in its header that it was changed. They all stay under Paper's licence. The host that runs them, `src/runtime/paper.js`, is ours.

## Where a picture differs from Paper's

- Grain gradient's and heatmap's grain is worked out on whole pixels, so the specks fall elsewhere.
- Heatmap traces a logo by its shape alone, so a white or coloured one works.
- With no picture, a shader that bends one shows its ground.

## Adding a shader

1. Write `shaders/<name>.js`: `export const camelName = { uniforms, textures?, prepare?, shader }`, typed `PaperShader`, under Paper's header and ours. `mesh-gradient` is the simplest to follow, `grain-gradient` reads the noise picture, `fluted-glass` a photo and `gem-smoke` a picture prepared from a logo.
2. List the settings it reads by Paper's names without `u_`. The host also supplies `time`, `pixelRatio`, `isImage`, `imageAspectRatio` and the sizes, and fills up `colors`.
3. Get coordinates as `u.objectUV * vec3f(pos.xy, 1.)`; `responsiveUV`, `patternUV`, `imageUV` and `ditherUV` work the same way. The step from one pixel to the next is the matrix's columns, so it needs no `dpdx`.
4. Take the shared pieces from `wgsl.js`.
5. Add its presets to `presets.js`, and the shader to `LOADERS` in the host and to `tests/effects/paper.js`.

`docs/webgpu.md` says what to mind when bringing GLSL over.
