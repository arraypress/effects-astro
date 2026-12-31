/**
 * @module @arraypress/effects-astro/shader-backgrounds/waves.gpu
 *
 * Waves: three glowing waveform lines across the middle: a signal, on brand for
 * audio shops.
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';

/** The waves shader background: its fragment shader (WGSL) and the settings it reads. */
export const WAVES = {
	uniforms: { time: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32', mouse: 'vec2f' },
	shader: `${SHADER_BACKGROUND_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = fromBottom(pos) / u.res;
	let ar = u.res.x / u.res.y;
	let t = u.time;
	var col = vec3f(0.0);
	for (var i = 0; i < 3; i++) {
		let fi = f32(i);
		let yy = 0.5 + (fi - 1.0) * 0.15 + (u.mouse.y - 0.5) * 0.05;
		let w = sin(uv.x * (4.5 + fi * 1.4) * ar * 0.6 + t * (0.45 + fi * 0.2) + fi * 2.1)
		      * sin(uv.x * 1.6 * ar - t * 0.3 + fi * 0.7);
		let amp = 0.09 + 0.045 * fi;
		let d = abs(uv.y - yy - w * amp);
		col += u.colors[i] * (0.005 / (d + 0.004)) * 0.55;
	}
	col *= u.intensity;
	return premultiply(col, max(max(col.r, col.g), col.b) * 1.2);
}
`,
};
