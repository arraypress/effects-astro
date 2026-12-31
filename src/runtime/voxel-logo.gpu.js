/**
 * @module @arraypress/effects-astro/voxel-logo.gpu
 *
 * A logo built of cubes (./voxel-logo.js), drawn with WebGPU. The settings,
 * the shape cut into cells, how the solid turns and its markers are that
 * file's; here are the shader and what feeds it.
 *
 * Each pixel's ray is walked through the voxel grid on the GPU (a
 * DDA, cell to cell), so the solid is exact at any size.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU, or a shape to build, its canvas is removed and the element's
 * background shows.
 */

import { createGpuStage } from './gpu-stage.js';
import { gpuBytes } from './gpu-texture.js';
import { voxelSettings, voxelColors, voxelMask, voxelTurn, voxelMarkers } from './voxel-logo.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';

/** The solid: a ray a pixel, lit where it lands, and dithered to two inks. */
const SOLID = `
// Is the cell at (x, y, z) filled? Columns of the shape, u.grid.z deep.
fn filled(c: vec3f) -> bool {
	if (any(c < vec3f(0.0)) || any(c >= u.grid)) { return false; }
	return textureLoad(cubes, vec2i(vec2f(c.x, u.grid.y - 1.0 - c.y)), 0).r > 0.5;
}

fn turnY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
fn turnX(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }

// The ordered dither's threshold at a pixel: a 4 x 4 Bayer matrix.
const BAYER = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
fn bayer(px: vec2f) -> f32 {
	let p = vec2u(floor(px)) % 4u;
	var rows = BAYER;
	return (rows[p.y * 4u + p.x] + 0.5) / 16.0;
}

// How light the solid is at a pixel: 0 where there is none.
fn shade(uv: vec2f) -> f32 {
	// The area the solid fills, as a square view onto the grid, centred.
	var local = (uv - u.area.xy) / u.area.zw * 2.0 - 1.0;
	let size = max(u.grid.x, u.grid.y);
	let aspect = u.area.zw * u.res;
	local *= aspect / max(aspect.x, aspect.y);
	// A camera in front, a little perspective; the grid turned about its centre.
	var origin = vec3f(local * 0.5 * size * 1.15 / u.size, -size * 2.2);
	var dir = normalize(vec3f(local * 0.12, 1.0));
	origin = turnX(turnY(origin, -u.turn.x), -u.turn.y) + u.grid * 0.5;
	dir = turnX(turnY(dir, -u.turn.x), -u.turn.y);
	// Into the grid's box.
	let inv = 1.0 / dir;
	let t0 = (vec3f(0.0) - origin) * inv;
	let t1 = (u.grid - origin) * inv;
	let tmin = min(t0, t1);
	let tmax = max(t0, t1);
	let enter = max(max(tmin.x, tmin.y), tmin.z);
	let leave = min(min(tmax.x, tmax.y), tmax.z);
	if (leave < max(enter, 0.0)) { return 0.0; }
	let pos = origin + dir * (max(enter, 0.0) + 1e-3);
	var cell = floor(pos);
	let way = sign(dir);
	let delta = abs(inv);
	var side = (way * (cell - pos) + way * 0.5 + 0.5) * delta;
	var normal = -way * vec3f(tmin >= vec3f(enter));
	for (var i = 0; i < 160; i++) {
		if (filled(cell)) {
			// Lit by the way the face points, and outlined where cubes meet.
			let n = normalize(turnY(turnX(normal, u.turn.y), u.turn.x));
			let light = 0.35 + 0.65 * max(dot(n, normalize(vec3f(-0.4, 0.6, -0.7))), 0.0);
			let hit = origin + dir * (dot(side - delta, vec3f(abs(normal) == vec3f(1.0))) - 1e-3);
			let f = fract(hit);
			var face = f.xy;
			if (abs(normal.x) > 0.5) { face = f.yz; } else if (abs(normal.y) > 0.5) { face = f.xz; }
			let edge = min(min(face.x, 1.0 - face.x), min(face.y, 1.0 - face.y));
			return light * smoothstep(0.03, 0.09, edge);
		}
		if (side.x < side.y && side.x < side.z) {
			cell.x += way.x; side.x += delta.x; normal = vec3f(-way.x, 0.0, 0.0);
		} else if (side.y < side.z) {
			cell.y += way.y; side.y += delta.y; normal = vec3f(0.0, -way.y, 0.0);
		} else {
			cell.z += way.z; side.z += delta.z; normal = vec3f(0.0, 0.0, -way.z);
		}
		if (any(cell < vec3f(-1.0)) || any(cell > u.grid)) { break; }
	}
	return 0.0;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let px = vec2f(pos.x, u.res.y - pos.y);
	let s = shade(px / u.res);
	// Two inks: the shade against the dither's threshold, or smooth without one.
	var ink = s;
	if (u.dither > 0.0) { ink = step(bayer(px / u.dither), s * 1.1); }
	return vec4f(mix(u.paper, u.ink, ink), 1.0);
}
`;

/**
 * Starts a voxel logo on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./voxel-logo.js').VoxelLogoConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function voxelLogo(el, config) {
	const o = voxelSettings(config);
	const { area, cells } = o;
	let colors = voxelColors(o.colors);
	const start = frameNow();
	const turn = voxelTurn(o.rock);
	const markers = o.markers ? voxelMarkers(el, o) : null;

	const { stage, stop } = createGpuStage(el, {
		shader: SOLID,
		uniforms: { grid: 'vec3f', turn: 'vec2f', area: 'vec4f', ink: 'vec3f', paper: 'vec3f', dither: 'f32', size: 'f32' },
		textures: { cubes: 'nearest' },
		alpha: false,
		async setup({ gpu, set, bind, keep }) {
			const mask = await voxelMask(config, cells);
			const cubes = gpuBytes(gpu, { channels: 1 });
			cubes.write(mask.alpha, cells, cells);
			bind({ cubes: keep(cubes).view });
			set({ grid: [cells, cells, o.depth], size: o.size, area: [area.x, 1 - area.y - area.height, area.width, area.height] });
		},
		resize({ set, ratio }) {
			set({ dither: o.dither * ratio });
		},
		frame({ set, canvas }, now, dt) {
			const time = (now - start) / 1000;
			if (dt > 0) turn.step(time, canHover() ? pointerIn(el) : null);
			set({ turn: [turn.x, turn.y], ...colors });
			markers?.place(time, turn, canvas.width / canvas.height);
		},
		giveUp: () => markers?.destroy(),
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		colors = voxelColors(next.colors);
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
		markers?.destroy();
	};
}
