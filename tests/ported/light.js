/** The light effects: name, the function that starts it, and settings that use all of it. */

// the shader background reads the accent and background tokens off its element
globalThis.getComputedStyle ??= /** @type {any} */ (() => ({ getPropertyValue: () => '' }));

export default {
	caustics: { start: 'caustics', config: { interactive: true } },
	'fluid-folds': { start: 'fluidFolds', config: { quiet: { x: 0.4 } } },
	'fluted-bokeh': { start: 'flutedBokeh', config: { quiet: { x: 0.4 } } },
	'fluted-glass': { start: 'flutedGlass', config: {} },
	'fluted-glow': { start: 'flutedGlow', config: { quiet: { x: 0.4 } } },
	'lens-flare': { start: 'lensFlare', config: { quiet: { x: 0.4 } } },
	'light-leak': { start: 'lightLeak', config: { quiet: { x: 0.4 }, warp: 1 } },
	'moire-lines': { start: 'moireLines', config: { quiet: { x: 0.4 }, bend: 0.3 } },
	ocean: { start: 'ocean', config: { quiet: { x: 0.4 } } },
	'radiant-glass': { start: 'radiantGlass', config: {} },
	'shader-background': { start: 'shaderBackground', config: { effect: 'grain-gradient', interactive: true } },
	'silk-ribbon': { start: 'silkRibbon', config: {} },
	'sun-wall': { start: 'sunWall', config: { quiet: { x: 0.4 } } },
	'water-surface': { start: 'waterSurface', config: { quiet: { x: 0.4 }, rings: 3, foam: 0.5 } },
};
