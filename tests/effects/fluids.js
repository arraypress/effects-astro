/** The effects with a simulation under them: name, the function that starts it, and settings that use all of it. */
export default {
	ink: { start: 'ink', config: { idle: 0.1, diffusion: 0.5, dark: true } },
	'light-field': { start: 'lightField', config: { fluid: { diffusion: 0.5 }, quiet: { x: 0.4 } } },
	'ink-field': { start: 'inkField', config: { palette: 'Ruby', drops: true } },
	'liquid-metal': { start: 'liquidMetal', config: { text: 'A', tint: 'gold' } },
	'image-ripple': { start: 'imageRipple', config: { src: '/a.webp', fit: 'contain' }, wake: (seen) => seen.fire('pointermove', { clientX: 120, clientY: 150 }) },
};
