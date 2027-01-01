/** The first three ports: name, the function that starts it, and settings that use all of it. */
export default {
	'blown-water': { start: 'blownWater', config: { seed: 3 } },
	'ricochet-sparks': { start: 'ricochetSparks', config: { seed: 3 } },
	'draped-net': { start: 'drapedNet', config: { shape: 'funnel', quiet: { x: 0.4 } } },
	'layered-waves': { start: 'layeredWaves', config: { suns: 2, quiet: { x: 0.4 } } },
	'light-dome': { start: 'lightDome', config: { quiet: { x: 0.4 } } },
	'long-shadow': { start: 'longShadow', config: { mark: '/a.svg' } },
	'pixel-drift': { start: 'pixelDrift', config: { src: '/a.webp', quiet: { x: 0.4 } } },
	'ribbed-wave': { start: 'ribbedWave', config: { quiet: { x: 0.4 } } },
	'photo-glitch': { start: 'photoGlitch', config: { src: '/a.webp' } },
};
