/** Effects made of cells and dots: name, the function that starts it, and settings that use all of it. */
const background = '#0b0b0b';
const quiet = { x: 0.4, y: 0.6, radius: 0.5, depth: 0.9 };

export default {
	'truchet-field': { start: 'truchetField', config: { background, quiet } },
	'pixel-horizon': { start: 'pixelHorizon', config: { background, side: 'left', quiet } },
	'dither-field': { start: 'ditherField', config: { background, offset: [3, 4], quiet } },
	'dither-gradient': { start: 'ditherGradient', config: { background, shape: 'pill', mode: 'halftone', steps: 6, quiet } },
	'cascade-grid': { start: 'cascadeGrid', config: { background, cols: 24, quiet } },
	'kinetic-grid': { start: 'kineticGrid', config: { cols: 28, drops: 6, pulses: 4, quiet } },
	'voronoi-mesh': { start: 'voronoiMesh', config: { offset: [5, 2], quiet } },
	'halo-ring': { start: 'haloRing', config: { background, quiet } },
	'ascii-noise': { start: 'asciiNoise', config: { background, cols: 40, quiet } },
	'ascii-rain': { start: 'asciiRain', config: { pattern: 'waves', quiet } },
};
