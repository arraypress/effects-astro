/**
 * @arraypress/effects-astro
 *
 * GPU effects for Astro sites, as components imported from their own paths
 * (`@arraypress/effects-astro/LightField.astro`, …). This entry is the
 * runtime underneath, for use without Astro or to build more: the effects
 * as plain functions, the stage they share, the fluid simulation, point and
 * shape helpers, colour in Oklab, the shared animation loop, the pointer,
 * and the device checks every effect makes.
 *
 * @module @arraypress/effects-astro
 */

export { lightField } from './runtime/light-field.js';
export { ink } from './runtime/ink.js';
export { spotlight } from './runtime/spotlight.js';
export { asciiRain } from './runtime/ascii-rain.js';
export { asciiNoise, asciiCells, noiseField, noiseColors, rampOf, NOISE_RAMPS, NOISE_DEFAULTS } from './runtime/ascii-noise.js';
export { lightLeak, lightLeakStill } from './runtime/light-leak.js';
export { ditherField, ditherStill } from './runtime/dither-field.js';
export { cascadeGrid, cascadeStill } from './runtime/cascade-grid.js';
export { flowField } from './runtime/flow-field.js';
export { voronoiMesh, meshStill } from './runtime/voronoi-mesh.js';
export { kineticGrid, gridStill } from './runtime/kinetic-grid.js';
export { hash33, grad, gnoise } from './runtime/hash-noise.js';
export { ditherGradient, gradientStill } from './runtime/dither-gradient.js';
export { truchetField, truchetStill } from './runtime/truchet-field.js';
export { pixelHorizon, horizonStill } from './runtime/pixel-horizon.js';
export { flutedGlow, glowStill } from './runtime/fluted-glow.js';
export { fluidFolds, foldsStill } from './runtime/fluid-folds.js';
export { flutedBokeh, bokehStill } from './runtime/fluted-bokeh.js';
export { paintDrip, dripStill } from './runtime/paint-drip.js';
export { photoBokeh, photoBokehStill } from './runtime/photo-bokeh.js';
export { photoGlitch, photoGlitchStill } from './runtime/photo-glitch.js';
export { ribbedWave, ribbedStill } from './runtime/ribbed-wave.js';
export { moireLines, moireStill } from './runtime/moire-lines.js';
export { lightProjection, projectionStill } from './runtime/light-projection.js';
export { blownWater, blownStill, blownStillSvg } from './runtime/blown-water.js';
export { ricochetSparks, sparksStill, sparksStillSvg } from './runtime/ricochet-sparks.js';
export { drapedNet, netStill } from './runtime/draped-net.js';
export { layeredWaves, wavesStill, wavesStillSvg } from './runtime/layered-waves.js';
export { lightDome, domeStill } from './runtime/light-dome.js';
export { longShadow, shadowStill } from './runtime/long-shadow.js';
export { pixelDrift, driftStill } from './runtime/pixel-drift.js';
export { lensFlare, flareStill } from './runtime/lens-flare.js';
export { planet, planetStill, planetPeriod } from './runtime/planet.js';
export { sunWall, sunWallStill } from './runtime/sun-wall.js';
export { waterSurface, waterStill, waterStillSvg, waterTime, WATER_LOOKS } from './runtime/water-surface.js';
export { bayer } from './runtime/bayer.js';
export { glassGlyph } from './runtime/glass-glyph.js';
export { glassDrop } from './runtime/glass-drop.js';
export { dropAt, dropCycle, dropLayout, DROP_PHASES, DROP_SIZE } from './runtime/glass-drop-plan.js';
export { glassStack, stackLayout, sliceTints } from './runtime/glass-stack.js';
export { sliceRuns, runsTexture, slabGrowth } from './runtime/slab-runs.js';
export { WGSL_STUDIO, lightVector } from './runtime/glass-optics.js';
export { flutedGlass } from './runtime/fluted-glass.js';
export { particleLogo } from './runtime/particle-logo.js';
export { pointCloud } from './runtime/point-cloud.js';
export { voxelLogo } from './runtime/voxel-logo.js';
export { pixelGlitch, outlineAlpha, rowTears } from './runtime/pixel-glitch.js';
export { pixelFountain, createFountain, fadeSteps, shadeAt, tierSizes, pixelRect, inkedCells, MAX_PIXELS, TRAIL_CAP, POINTER_DEFAULTS } from './runtime/pixel-fountain.js';
export { fit, fitText } from './runtime/fit-text.js';
export { textNodes, textRange, splitLetters, joinLetters, textNodesWithin, paintGlyphs } from './runtime/text.js';
export { variableType, DEFAULT_AXES } from './runtime/variable-type.js';
export { dotGrid } from './runtime/dot-grid.js';
export { signalLines, waveBars } from './runtime/waves.js';
export { dotSurface } from './runtime/dot-surface.js';
export { tilt, parallax } from './runtime/tilt.js';
export { magnetic } from './runtime/magnetic.js';
export { cursor } from './runtime/cursor.js';
export { scramble, typewriter, reveal } from './runtime/text-motion.js';
export { marquee } from './runtime/marquee.js';
export { glassSheen } from './runtime/glass-sheen.js';
export { liquidGlass, glassLens, lensSupported, LENS_DEFAULTS } from './runtime/liquid-glass.js';
export { lensMap, roundedRect } from './runtime/lens-map.js';
export { bump } from './runtime/motion.js';
export { worldRoutes, CITIES } from './runtime/world-routes.js';
export { REGIONS } from './runtime/world-map.js';
export { isLand, LAND } from './runtime/world-land.js';
export { inView } from './runtime/in-view.js';
export { scrollReveal, REVEAL_CLASSES } from './runtime/scroll-reveal.js';
export { shaderBackground, shaderBackgroundPalette, shaderBackgroundSettings } from './runtime/shader-background.js';
export { inkField, inkFieldSettings } from './runtime/ink-field.js';
export { PALETTES, findPalette, pickColors } from './runtime/palettes.js';
export { neonSwarm } from './runtime/neon-swarm.js';
export { nebulaLogo } from './runtime/nebula-logo.js';
export { liquidMetal } from './runtime/liquid-metal.js';
export { haloRing } from './runtime/halo-ring.js';
export { silkRibbon } from './runtime/silk-ribbon.js';
export { radiantGlass } from './runtime/radiant-glass.js';
export { topography } from './runtime/topography.js';
export { galaxy, galaxyRamp, galaxyStops, nebulaField } from './runtime/galaxy.js';
export { caustics, causticTones } from './runtime/caustics.js';
export { rainOnGlass } from './runtime/rain-on-glass.js';
export { ocean } from './runtime/ocean.js';
export { isoCity } from './runtime/iso-city.js';
export { OCEAN_TIMES, oceanLook, oceanBackdrop } from './runtime/ocean/presets.js';
export { mosaicReveal, tileGrid } from './runtime/mosaic-reveal.js';
export { slideshow } from './runtime/slideshow.js';
export { productStack } from './runtime/product-stack.js';
export { imageRipple, fitScale } from './runtime/image-ripple.js';
export { stackPoses, stackBounds, poseTransform, poseFilter, LAYOUTS as STACK_LAYOUTS } from './runtime/stack-poses.js';
export { createCanvas2D, claimCanvas, grainPattern, grainOnto } from './runtime/canvas2d.js';
export { loadImage, coverScale } from './runtime/image.js';
export { gpuImage, gpuBytes } from './runtime/texture.js';
export { boxBlur } from './runtime/blur.js';
export { paperShader, paperSettings, paperValues } from './runtime/paper.js';
export { whenNear, lazyMargin } from './runtime/near.js';
export { budget } from './runtime/budget.js';
export { liveGradient } from './runtime/live-gradient.js';
export { paperLook, paperLookSettings } from './runtime/paper-look.js';
export { scene, sceneSettings } from './runtime/scene.js';
export { PAPER_LOOKS } from './runtime/paper-looks.js';
export { getGpu, hasGpu, vertexBuffer } from './runtime/gpu.js';
export { createStage } from './runtime/stage.js';
export { createPass, onto } from './runtime/pass.js';
export { createFeedback } from './runtime/feedback.js';
export { repaint } from './runtime/repaint.js';
export { createMesh, STRIDE } from './runtime/mesh.js';
export { isoCamera, ISO_PITCH } from './runtime/iso-camera.js';
export { seededRandom, parkMiller, randomFrom, RANDOMS } from './runtime/random.js';
export { createHeightField, WGSL_HEIGHT_FIELD, MAX_PUSHES } from './runtime/height-field.js';
export { createPoints, projectPoint, WGSL_PROJECT } from './runtime/points.js';
export { createTrackers } from './runtime/trackers.js';
export { drawShape, samplePoints, gridPoints, distanceField, blurField, fontAt } from './runtime/shape.js';
export { gpuGlyphs, GLYPH_SETS, WGSL_GLYPHS } from './runtime/glyphs.js';
export { RAMP, WGSL_RAMP } from './runtime/ramp.js';
export { WGSL_OKLAB, WGSL_PALETTE, WGSL_QUIET, WGSL_COVER, WGSL_NOISE, WGSL_HASH33, WGSL_GRADIENT_NOISE, WGSL_NOISE_FIELD, WGSL_BAYER, paletteList, paletteUniform, quietUniform } from './runtime/wgsl.js';
export { createFluid, stir } from './runtime/fluid.js';
export { parseColor, toHex, toOklab, fromOklab, mixOklab, paletteAt, turnHue } from './runtime/color.js';
export { animate } from './runtime/loop.js';
export { audioSignal } from './runtime/audio.js';
export { pointerIn, trail, pressAt, CLICK_IGNORE } from './runtime/pointer.js';
export { pixelRatio, isMobileGpu, prefersReducedMotion, canHover } from './runtime/device.js';
export { mount, readConfig, watchColors } from './runtime/mount.js';

/**
 * Changes the colours of a WebGPU effect (`<LightField>`, `<Ink>`,
 * `<AsciiRain>`, `<FlutedGlass>`, `<GlassGlyph>`, `<LiquidMetal>`,
 * `<ParticleLogo>`, `<PointCloud>`, `<VoxelLogo>`, `<HaloRing>`, `<SilkRibbon>`, `<RadiantGlass>`, `<Topography>`, `<Caustics>`, `<RainOnGlass>`, `<MosaicReveal>`, `<Ocean>`, `<IsoCity>`, `<Scene>`): a light
 * eases to them in about a second, the others take them from their next frame.
 *
 * @param {Element | null} el The effect's element (`[data-effect-light-field]` and so on).
 * @param {string[]} colors The new palette, as CSS hex, in the order the effect's `colors` takes.
 * @param {string} [glint] A light field's new glint colour.
 */
export function setColors(el, colors, glint) {
	if (!(el instanceof HTMLElement)) return;
	el.dataset.colors = JSON.stringify(glint ? { colors, glint } : { colors });
}
