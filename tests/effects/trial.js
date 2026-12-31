/** The first three ports: name, the function that starts it, and settings that use all of it. */
export default {
	'blown-water': { start: 'blownWater', config: { seed: 3 } },
	'ricochet-sparks': { start: 'ricochetSparks', config: { seed: 3 } },
	'ribbed-wave': { start: 'ribbedWave', config: { quiet: { x: 0.4 } } },
	'photo-glitch': { start: 'photoGlitch', config: { src: '/a.webp' } },
};
