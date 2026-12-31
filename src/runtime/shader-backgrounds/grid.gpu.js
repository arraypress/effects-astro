/**
 * @module @arraypress/effects-astro/shader-backgrounds/grid.gpu
 *
 * Grid: a perspective floor grid scrolling towards a glowing horizon: retro,
 * synthwave.
 */

import { SHADER_BACKGROUND_WGSL } from './common.gpu.js';

/** The grid shader background: its fragment shader (WGSL) and the settings it reads. */
export const GRID = {
	uniforms: { time: 'f32', colors: 'array<vec3f, 4>', intensity: 'f32' },
	shader: `${SHADER_BACKGROUND_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = fromBottom(pos) / u.res;
	let ar = u.res.x / u.res.y;
	let horizon = 0.62;
	var col = vec3f(0.0);
	if (uv.y < horizon) {
		let z = (horizon - uv.y) + 0.015;
		let pz = 1.0 / z;
		let g = vec2f((uv.x - 0.5) * ar * pz * 0.9, pz * 0.5 + u.time * 1.1);
		let dx = abs(fract(g.x + 0.5) - 0.5);
		let dy = abs(fract(g.y + 0.5) - 0.5);
		let fog = smoothstep(0.0, 0.45, z);
		let line = (0.022 / (dx + 0.018) + 0.022 / (dy + 0.018)) * 0.5;
		col += u.colors[0] * line * fog * 0.85;
	}
	col += u.colors[1] * exp(-abs(uv.y - horizon) * 22.0) * 0.55;
	col += u.colors[2] * exp(-abs(uv.y - horizon) * 5.0) * 0.10;
	col *= u.intensity;
	return premultiply(col, max(max(col.r, col.g), col.b) * 1.35);
}
`,
};
