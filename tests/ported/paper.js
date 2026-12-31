/** Paper's shaders, all in one file: name, the function that starts it, and settings that use all of it. */
const image = '/photo.webp';
/** One of them. */
const paper = (config) => ({ file: 'paper', start: 'paperShader', config });

export default {
	'paper: dithering': paper({ shader: 'dithering' }),
	'paper: fluted-glass': paper({ shader: 'fluted-glass', image }),
	'paper: gem-smoke': paper({ shader: 'gem-smoke' }),
	'paper: god-rays': paper({ shader: 'god-rays' }),
	'paper: grain-gradient': paper({ shader: 'grain-gradient' }),
	'paper: mesh-gradient': paper({ shader: 'mesh-gradient', colors: ['#ff0000', '#00ff00', '#0000ff'] }),
	'paper: neuro-noise': paper({ shader: 'neuro-noise' }),
	'paper: paper-texture': paper({ shader: 'paper-texture', image }),
	'paper: pulsing-border': paper({ shader: 'pulsing-border' }),
	'paper: warp': paper({ shader: 'warp' }),
};
