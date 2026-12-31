/** Effects made of points and solids: name, the function that starts it, and settings that use all of it. */
const text = 'R';
const quiet = { x: 0.4, y: 0.6, radius: 0.5, depth: 0.9 };

export default {
	'dot-surface': { start: 'dotSurface', config: { colors: ['#ff8a1f', '#ff2bd1', '#4a6cff'], quiet } },
	'particle-logo': { start: 'particleLogo', config: { text, aberration: 2 } },
	'point-cloud': { start: 'pointCloud', config: { text, trackers: 3 } },
	'neon-swarm': { start: 'neonSwarm', config: { text, count: 200 } },
	'nebula-logo': { start: 'nebulaLogo', config: { text, stars: 2 } },
	'voxel-logo': { start: 'voxelLogo', config: { text, markers: 4 } },
	'iso-city': { start: 'isoCity', config: { night: true, cars: 12, quiet } },
};
