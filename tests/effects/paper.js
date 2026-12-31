/** Paper's shaders, all in one file: name, the function that starts it, and settings that use all of it. */
const image = '/photo.webp';
/** One of them. */
const paper = (config) => ({ file: 'paper', start: 'paperShader', config });

export default {
	'paper: color-panels': paper({ shader: 'color-panels' }),
	'paper: dithering': paper({ shader: 'dithering' }),
	'paper: dot-grid': paper({ shader: 'dot-grid' }),
	'paper: dot-orbit': paper({ shader: 'dot-orbit' }),
	'paper: fluted-glass': paper({ shader: 'fluted-glass', image }),
	'paper: gem-smoke': paper({ shader: 'gem-smoke' }),
	'paper: god-rays': paper({ shader: 'god-rays' }),
	'paper: grain-gradient': paper({ shader: 'grain-gradient' }),
	'paper: halftone-cmyk': paper({ shader: 'halftone-cmyk', image }),
	'paper: halftone-dots': paper({ shader: 'halftone-dots', image }),
	'paper: heatmap': paper({ shader: 'heatmap' }),
	'paper: image-dithering': paper({ shader: 'image-dithering', image }),
	'paper: lens-distortion': paper({ shader: 'lens-distortion', image }),
	'paper: liquid-metal': paper({ shader: 'liquid-metal' }),
	'paper: mesh-gradient': paper({ shader: 'mesh-gradient', colors: ['#ff0000', '#00ff00', '#0000ff'] }),
	'paper: metaballs': paper({ shader: 'metaballs' }),
	'paper: neuro-noise': paper({ shader: 'neuro-noise' }),
	'paper: paper-texture': paper({ shader: 'paper-texture', image }),
	'paper: perlin-noise': paper({ shader: 'perlin-noise' }),
	'paper: pulsing-border': paper({ shader: 'pulsing-border' }),
	'paper: simplex-noise': paper({ shader: 'simplex-noise' }),
	'paper: smoke-ring': paper({ shader: 'smoke-ring' }),
	'paper: spiral': paper({ shader: 'spiral' }),
	'paper: static-mesh-gradient': paper({ shader: 'static-mesh-gradient' }),
	'paper: static-radial-gradient': paper({ shader: 'static-radial-gradient' }),
	'paper: swirl': paper({ shader: 'swirl' }),
	'paper: voronoi': paper({ shader: 'voronoi' }),
	'paper: warp': paper({ shader: 'warp' }),
	'paper: water': paper({ shader: 'water', image }),
	'paper: waves': paper({ shader: 'waves' }),
};
