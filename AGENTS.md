# AGENTS.md

Notes for coding agents. People should start at the [README](README.md). Two parts: using the effects in a site, and working on this package.

## Using the effects in a site

Import each component from its own path (`import AsciiRain from '@arraypress/effects-astro/AsciiRain.astro'`). Every prop is in [COMPONENTS.md](COMPONENTS.md).

Pick by what is asked for:

| Asked for | Use |
|---|---|
| An animated, colourful background for a page or hero | `<LightField>` (liquid light), `<FlutedGlass>` (light, gallery-white or dark), `<AsciiRain>` (techy, dark), `<AsciiNoise>` (drifting blobs of monospace type; techy, terminal, studio), `<LightLeak>` (a soft drifting colour field), `<DitherField>` (dithered dots, ripples from a corner), `<CascadeGrid>` (a hex or dot spectrogram), `<FlowField>` (fine trails on a flow; Canvas), `<VoronoiMesh>` (thin nested cell lines), `<KineticGrid>` (a wire grid rain ripples), `<DitherGradient>` (a gradient in dithered or halftone dots: wave, band, swirl, pinwheel, steps), `<TruchetField>` (quarter-arc tiles turning a few at a time), `<PixelHorizon>` (a colour breaking into square blocks), `<FlutedGlow>` (a ring or orb of light through reeded glass), `<DotGrid>` (quiet, minimal), `<SignalLines>` / `<WaveBars>` (audio) |
| Ink in water, a lit fluid background, or a hero whose colours a palette switcher changes | `<InkField palette="…">` (Lumetri, Forest, Cadmium, Peacock, Vermillion, Barbie, Uranium, Azure, Ruby, Ultramarine, Saffron, Crimson); `setColors(el, INK_PALETTES[name].colors, INK_PALETTES[name].glint)` recolours it live |
| Something to play with: ink, smoke, liquid, "interactive" | `<Ink>` over a section, or `<LightField>` (it has the fluid under it), or `<DotGrid>` (click ripples) |
| A soft gradient that drifts (a card, a hero, a section) — "grainy gradient", "mesh", "aurora" | `<LiveGradient colors={[…]}>` (lazy by default; `liveGradient(colors)` for HTML made in a script) |
| Smoke or ink on a light page | `<Ink dark colors={[…]}>` (dark dye alone barely shows) |
| Panels of colour fanning out of the dark, a bold launch or fintech hero with depth | `<ColorPanels>` (Opening by default; `preset="Glass"`, `"Default"` or `"Gradient"`; `palette` or `colors`, `quiet` behind copy) |
| A gradient, noise, halftone or liquid-metal look by name | `<PaperShader shader="…" preset="…">`; the demo has a hero for every shader, its presets in the tag |
| A glossy, glassy or studio-lit background a palette recolours: liquid marble, frosted or ribbed glass, glossy tiles, chrome, glitter, holographic foil, a neon ribbon, pastel spheres or a blob, glass rings or strands, ink in water, topographic lines | `<Scene name="…" palette="…">` (`marble`, `frosted`, `ribs`, `tiles`, `blob`, `chrome`, `glitter`, `foil`, `ribbon`, `spiral`, `swirl`, `arches`, `spheres`, `spheres2`, `strands`, `rings`, `ink-water`, `topo`); `params` reshapes it (`PARAMS[name]` in `@logomarks/shaders` lists each scene's); lazy by default, so a wall of cards can each have one |
| A themed hero background by name (mesh gradient, grainy gradient, silk, light bands, synthwave grid, neon waves), tinted from the site's accent | `<ShaderBackground effect="…">`; `static` when it sits behind body copy or is `fixed` |
| A launch, waitlist or coming-soon hero: light around centred copy | `<HaloRing>` |
| A dark, premium product or smart-home hero: frosted glass lit from within, copy beside it | `<RadiantGlass>` (`side="right"` mirrors it; `layout`, `shape`) |
| A soft, luxurious light hero (beauty, fragrance, fashion) | `<SilkRibbon>` (`side="left"` mirrors it) |
| A hero that moves with the music on the page (sample packs, a label, a podcast) | `<WaveBars audio="page">`, `<SignalLines audio="page">`, `<InkField audio="page">`; `audio="#id"` follows one `<audio>` or WaveformPlayer |
| A halftone or dotted wave surface, a dark tech, launch or hiring hero | `<DotSurface>` (one colour or a gradient; `quiet` behind the copy) |
| A moody photo hero: rain on a window, a café or bar on a wet night, city lights through fogged glass | `<RainOnGlass src="…" alt="…">` (a night-street or city-lights photo suits it best; `tint` for the fog, `palette` for the bokeh) |
| A club night, a label, a workshop or a launch with energy at its edges and the words left clear: sparks, or water blown along | `<RicochetSparks>` (`energy`, `beat`; ink on a light `background`), `<BlownWater>` |
| A dark tech, textile, audio or architecture hero with a fine-lined surface behind the copy: a wire net in folds, a horn or vortex | `<DrapedNet>` (`shape="funnel"` for the vortex; `quiet` behind the copy; any three `colors`) |
| A printed, hand-made or illustrated look: a press, a surf shop, a children's brand, a festival by the sea | `<LayeredWaves>` (all-dark colours under white copy or all-pale under dark; `suns={0}` for none) |
| A night sky, a planetarium, an observatory, a venue or a launch at dusk | `<LightDome>` (`background` for the sky), `<Galaxy>`, `<Planet>` |
| A logo on its own, a sign, a flat or retro identity: the mark with a long shadow that swings as the sun does | `<LongShadow mark="/logo.svg">` (`color={null}` with `box` when the logo is already on the page) |
| A portrait, a music, games, AI or data hero whose photo should feel digital and alive | `<PixelDrift src="…">` (`colors` for the two tones, `null` for the photo's own; `quiet` behind copy), `<PhotoGlitch>` |
| Realistic sea or ocean water, a coastal, surf, sailing or sea-view hero | `<Ocean>` (`time="dawn"`, `"noon"`, `"sunset"` or `"night"`, `waves` 0–2, `horizon` to keep the copy over the sky) |
| A pool, spa, swimwear or summer hero: sunlight rippling on water | `<Caustics>` (`tiles` for a pool floor; `colors` for deep ocean, or `palette="Saffron"` for light through amber glass) |
| A map, outdoors, travel or trail hero: contour lines like a survey map | `<Topography>` (dark by default; `background="#f3ead6" colors={['#9a6b43']}` for a paper map; `labels` for elevation numbers, `quiet` behind copy) |
| A taxi, ride-hailing, delivery, mobility or city-services hero: a tiny living city | `<IsoCity accent="…">` (`night` for lit windows and headlights, `side="right"` + `quiet` beside copy; a click on a street calls a taxi) |
| A "we sell worldwide" or "we ship from here" section | `<WorldRoutes>` with the cities that matter to the shop; `home="…"` for a hub, `colors` + `gradient` for colour, `labels`, `region="europe"` (or `routes`) to crop |
| A space, astronomy, night-sky or sci-fi hero: a nebula with stars | `<Galaxy palette="…">` (Canvas 2D, no WebGPU; `stars`, `glitter`, `speed`) |
| A light or texture over a background (a spotlight, film grain) | `<GlowField>`, `<Grain>` (`still` for either to hold) |
| The brand's logo as the hero's centrepiece | `<GlassGlyph>`, `<GlassDrop>` (a drop of liquid glass becomes a tile over the logo, or the logo itself, then melts; `loop`), `<GlassStack>` (the logo as stacked tinted glass discs on a lit card), `<LiquidMetal>` (liquid chrome you can poke and splash; `tint="gold"`…), `<ParticleLogo>`, `<NeonSwarm>` (a flowing neon swarm), `<NebulaLogo>` (filled with nebula gas), `<VoxelLogo>`, `<PointCloud>`, all with `src="/logo.svg"` or `text` |
| A footer wordmark | `<SpotlightText fit>`, `<PixelGlitchText fit>`, `<OutlineWordmark>` |
| Something retro or 8-bit on a footer: pixels firing out of it, sparks, "insert coin" | `<PixelFountain>` inside the footer (its top edge must not clip: `overflow-x: clip`, not `overflow: hidden`); `source="text"` sheds pixels from a wordmark; `color` or `colors` for the ramp |
| Sections that arrive on scroll, site-wide | `<ScrollReveal />` once in the layout, then reveal.css classes (`fade-in-up`…) on elements |
| A type foundry or bold brand headline: big variable-font letters that swell under the pointer | `<VariableType as="h1" fit>` set in a variable font (`axes` for which axes swell) |
| Text that arrives or moves | `<Reveal>`, `<ScrambleText>`, `<Typewriter>`, `<HighlightSweep>`, `<Marquee>` |
| A headline that glitches now and then (a label, a studio, a "make it yours" card) | `<GlitchText as="h2">` (CSS only; `blend="screen"` on a dark ground, `every`, `colors`; `variant="skew"` shakes the whole word; `copies="pseudo"` for one element of plain text) |
| A small logo mark, a loading or "live" sign | `<PulseMark>`, `.fx-live` from `motion.css` |
| A hero photo that reacts like water: ripples, a pond, "touch the photo" | `<ImageRipple src="…" alt="…">` (`strength`, `size`, `viscosity`, `fringe`, `fit="contain"`) |
| A digital-goods or shop hero showing the products: their covers as the centrepiece, copy beside them | `<ProductStack items={[{ src, href, alt }, …]}>` (`layout="fan"`, `"stack"` or `"arc"`), or the covers as `<a><img></a>` children |
| A product gallery or portfolio hero that cycles pictures with a striking change | `<MosaicReveal images={[{ src, alt }, …]} transition="…">` (tiles, pixel-sort, pixelate, dissolve) |
| Glass that really bends what is behind it (Apple-style liquid glass cards, pills, nav) | `<Glass refract>` (`dispersion`, `bezel`, `specular`); `class="glass"` + `--glass-refract: 1` + `glassLens()` |
| Cards and buttons that respond | `<Glass>`, `<BorderSweep>`, `<Tilt>`, `<Magnetic>`, `<Parallax>`; `<Cursor>` once per site |
| Small motions on a shop's own elements | `motion.css` (`.fx-heartbeat`, `.fx-bump`, `.fx-pulse-ring`, `.fx-live`) |
| UI pieces: countdowns, sliders, drop zones, timelines, tooltips, skeletons, scroll progress, back to top, vinyl and equalizer | Not here: `@arraypress/ui-astro`. Counters and drag-to-scroll rails: `@arraypress/behaviors-astro`. |

Things that trip people up:

- **Many effects on one page** (a wall of cards, a long list): mark them `lazy` (or use `whenNear`). The page then holds on the GPU only what it shows.

- **`fixed` backgrounds need a transparent `body`.** They sit at `z-index: -1` behind the page: `body { background: transparent }` and paint the page colour on `html`.
- **Non-fixed effects fill their nearest positioned ancestor.** Give the section `position: relative`, and put the effect before the content.
- **Headlines over a busy background:** pass `quiet` (`<LightField>`, `<AsciiRain>`) so it dims behind them.
- **Logos:** `src` takes any image URL; only where it is opaque counts. A `font` puts the weight first: `"900 Anton, sans-serif"`.
- **Audio from another origin** needs CORS to be followed: `crossorigin="anonymous"` on the element (WaveformPlayer: `data-cross-origin="anonymous"`) and `Access-Control-Allow-Origin` on the server. Without it the effect keeps its own motion.
- **`<Glass refract>` bends only in Chromium.** Safari and Firefox show the frosted glass instead; do not sniff browsers around it. It needs something detailed behind it (type, a photo) for the bending to show, and its bezel should be well under half the panel's shorter side.
- **Clicks:** effects that react to clicks ignore links, buttons and form fields. Add `data-effect-ignore` to anything else whose clicks are its own.
- **`<PixelFountain>` draws above its host's top edge**, so a host with `overflow: hidden` clips it away. Use `overflow-x: clip` on the host, or put the fountain in a zero-height positioned strip on the edge and name the host with `host="…"`.
- **`<SpotlightText fill="dodge">`** blends with what is behind it: no stacking context may sit between them (no `z-index` on a positioned ancestor, no `opacity`, `transform`, `filter` or `isolation`). Use `fill="solid"` where that cannot be arranged.
- **Styling a component's element** from the page needs `:global(.its-class)`, since the element belongs to the component.
- **`<Scene>` takes a palette by name** (`palette="Barbie"`); `@logomarks/shaders` itself takes the palette object (`PALETTES.Barbie`), never the name. Its `lazy` is the scene's own (it gets ready as it nears the screen), not `mount()`'s.
- **`<PaperShader>` needs WebGPU** and shows `background` without it. Its picture shaders take `image` (same origin, or served with CORS).
- **Colour presets:** any effect that takes `colors` takes `palette="…"` (`PALETTES`: Lumetri, Forest, Cadmium, Peacock, Vermillion, Barbie, Uranium, Azure, Ruby, Ultramarine, Saffron, Crimson, Ember, Lagoon, Citrus, Glacier, Rosewater, Mono). Reach for a palette before inventing colours, and avoid violet unless the brand is violet.
- **Changing colours at runtime:** `setColors(el, colors, glint?)` from `@arraypress/effects-astro`.
- **Do not reimplement** reduced motion, WebGPU checks, pausing off screen or pixel-ratio caps around the components: they do all of it.

## Working on this package

Plain ES modules in `src/` with hand-written `.d.ts` files beside them: components in `src/components/`, the runtime in `src/runtime/` (one concern a file), stylesheets in `src/styles/`. No build step, and one dependency: `@logomarks/shaders` (the owner's own scene shaders, for `<Scene>`). `demo/` is an Astro site (not published): one gallery page of every effect as a working hero, a file of heroes per group in `demo/src/heroes/` (listed in `demo/src/tour/groups.ts`), shown one at a time and filtered by type (`src/scripts/viewer.js`; only the hero on show has its effect stamped in). Each hero's Customise panel is generated from the components' prop docs by `npm run docs`, so every prop needs a doc comment with its default and, for numbers, a range written "0–1".

| | |
|---|---|
| `npm test` | Node's test runner over `tests/*.test.js`. Run before every commit. |
| `npm run docs` | Regenerates COMPONENTS.md from the components' `Props` and the runtime `.d.ts` files. Run after changing any prop. |
| `cd demo && npm run dev` | The demo on http://127.0.0.1:4400. |

**A Paper look** (a Paper shader made a background of its own, like `<ColorPanels>`) is a row in `PAPER_LOOKS` (`src/runtime/paper-looks.js`, its name in `PaperLookName`: its shader, its preset, and which Paper setting each of its own props sets) and a component that declares its `Props` (each default the preset's, which `tests/paper-look.test.js` checks) and renders `<PaperBackground look="…" config={config}>`. `src/runtime/paper-look.js` maps the shared props (`background`, `zoom`, `rotation`, `offset`, `colors`/`palette`, `speed`, `quiet`) for every look, and its shader leaves the demo's Paper heroes.

The shaders and canvases cannot run under Node. After changing an effect, check it in the demo: it draws, the console has no `[effects-astro]` warnings, and reduced motion, a touch screen and a browser without WebGPU each get their still state or fallback.

### House rules

- **A new effect** is a runtime module (`src/runtime/<name>.js` + `.d.ts`, exporting `name(el, config) => stop`), a component (`src/components/<Name>.astro`) and a `<Hero>` for it in its group's file (`demo/src/heroes/<group>.astro`), behind real copy, with the line that makes it in its `code`. Canvas components render `<EffectCanvas name="<name>">` and call `mount('[data-effect-<name>]', fn)`.
- **Build on the shared parts:** `createStage` for a shader ([docs/webgpu.md](docs/webgpu.md)), `createCanvas2D` for a Canvas one, `animate` for any loop, `pointerIn` / `trail` / `pressAt` for the pointer, `watchColors` for `data-colors`, `drawShape` for logos and text shapes, `WGSL_*` for shader pieces. Each effect keeps the guarantees in [docs/guarantees.md](docs/guarantees.md).
- **Bringing in a GLSL shader** goes by [docs/webgpu.md](docs/webgpu.md); one of Paper's, by [its folder's README](src/vendor/paper/README.md) too.
- **No repetition.** Anything two effects need goes in its own runtime module and is imported.
- **JSDoc on every function**, nested ones included: a short description, `@param` for each parameter, `@returns`, `@throws` where it applies. Every prop has a doc comment with its default (COMPONENTS.md is built from them). Keep the `.d.ts` files in step. Plain, concise voice: what a thing does and why.
- **Colour in Oklab** (`mixOklab`, `paletteAt`, `WGSL_PALETTE`), never mixed in RGB.
- **No telemetry, no network, no third-party dependencies.** Effects ship inside sites for other people's visitors. The one dependency is `@logomarks/shaders`, the owner's own; a scene's shader belongs there, and `<Scene>` only wraps it.
- **`src/vendor/paper/` is our WGSL fork of Paper's shaders** (Apache-2.0): keep Paper's names, comments and order, and the header that says a file was changed. A new release of theirs is brought in by hand, `presets.js` generated again; see [its README](src/vendor/paper/README.md).
- **Credit what is adapted**, in the module's header, [docs/credits.md](docs/credits.md) and LICENSE, and only from MIT-compatible sources. shaders.com's open-source components (MIT) may be adapted; its presets and sections are licensed content and may not be copied, even modified.
- **Every change goes in CHANGELOG.md** (Keep a Changelog, SemVer). Commit and push only with the owner's go-ahead; the owner publishes to npm.
