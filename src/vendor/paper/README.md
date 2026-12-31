# Paper Shaders (vendored)

From [Paper Shaders](https://github.com/paper-design/shaders), © 2026 Paper, under the Apache License 2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)).

- `shaders/*.js`, `shader-sizing.js`, `shader-utils.js`, `vertex-shader.js`, `get-shader-noise-texture.js` and `get-shader-color-from-string.js` are copied from `@paper-design/shaders` 0.0.81. The only change is that their source-map comments are removed, since the maps are not shipped.
- `presets.js` is generated from `@paper-design/shaders-react` 0.0.81. It holds each shader's presets and the named options its settings take, as plain data.
- `shaders/*.gpu.js`, `wgsl.js` and `sizing.js` are ours, translated from the files above for WebGPU and changed on the way; each says so in its header. They stay under the same licence:
  - `shaders/<name>.gpu.js` is a shader in WGSL, with the settings it reads and their types. It keeps Paper's names, comments and order. The settings lose their `u_`, and `type`, a word WGSL keeps for itself, is `kind`.
  - `wgsl.js` holds the pieces several shaders share (`shader-utils.js` in WGSL). The Bayer matrices are worked out, not written out as tables.
  - `sizing.js` is `vertex-shader.js` in JavaScript: the coordinates are worked out once a size and handed over as matrices.

The hosts that run them, `src/runtime/paper.js` and `src/runtime/paper.gpu.js`, are ours too.
