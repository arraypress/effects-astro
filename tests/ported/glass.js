/** Effects made of pictures, distance fields and tables of bytes: name, the function that starts it, and settings that use all of it. */
const src = '/photo.webp';
const mark = '/mark.svg';
const text = 'R';
const quiet = { x: 0.4, y: 0.6, radius: 0.5, depth: 0.9 };

export default {
	'glass-drop': { start: 'glassDrop', config: { text, backdrop: src, plate: '#ffffff', rest: 'glass' } },
	'glass-glyph': { start: 'glassGlyph', config: { text, halftone: true } },
	'glass-plates': { start: 'glassPlates', config: { text, backdrop: src, plates: 4 } },
	'glass-stack': { start: 'glassStack', config: { text, backdrop: src, slabs: 12 } },
	'light-projection': { start: 'lightProjection', config: { photo: src, depth: '/depth.webp', mark, tiles: 4, quiet } },
	'mosaic-reveal': { start: 'mosaicReveal', config: { transition: 'dissolve', autoplay: false } },
	'photo-bokeh': { start: 'photoBokeh', config: { src, quiet } },
	planet: { start: 'planet', config: { kind: 'earth', day: src, aux: '/aux.webp', quiet } },
	'rain-on-glass': { start: 'rainOnGlass', config: { src, colors: ['#ff3ea5'] } },
	topography: { start: 'topography', config: { labels: true, quiet } },
	'signal-lines': { file: 'waves', start: 'signalLines', config: { quiet } },
	'wave-bars': { file: 'waves', start: 'waveBars', config: { quiet } },
};
