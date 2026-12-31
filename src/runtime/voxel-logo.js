/**
 * @module @arraypress/effects-astro/voxel-logo
 *
 * A logo built of cubes: the shape is cut into a grid, each filled cell
 * extruded into a short column of voxels, and the solid rocks slowly in
 * perspective, turning towards the pointer. Faces are lit by which way
 * they point, every cube is outlined where it meets the next, and the
 * whole is dithered down to two inks, the way a one-colour print or an
 * old screen would show it. Optionally (`markers`), crosshair markers
 * ring the solid, tracking it as it turns.
 *
 * Each pixel's ray is walked through the voxel grid on the GPU (a
 * DDA, cell to cell), so the solid is exact at any size.
 *
 * Opaque: the effect is the whole background of what it fills. Without
 * WebGPU it removes its canvas and the element's background shows.
 */

import { createStage } from './stage.js';
import { gpuBytes } from './texture.js';
import { canHover } from './device.js';
import { pointerIn } from './pointer.js';
import { watchColors } from './mount.js';
import { frameNow } from './loop.js';
import { drawShape } from './shape.js';
import { createTrackers } from './trackers.js';
import { projectPoint } from './points.js';
import { parseColor } from './color.js';
import { pickColors } from './palettes.js';

/**
 * @typedef {object} VoxelLogoConfig
 * @property {string} [text] A character or word to build in cubes.
 * @property {string} [font] Its CSS font, without the size (default: the page's, bold).
 * @property {string} [src] An image (an SVG logo) to build instead.
 * @property {{ x: number, y: number, width: number, height: number }} [area]
 *   Where the solid sits, each 0–1 from the top left (default: the right half).
 * @property {string[]} [colors] The ink, then the paper (default mint on near-black).
 * @property {string} [palette] A shared palette by name (PALETTES; any case), when there are no `colors`. Its first colour is the ink.
 * @property {number} [size=1.3] How large the solid is in its area (1 just fits when face-on).
 * @property {number} [cells=28] Cubes across the shape.
 * @property {number} [depth=4] Cubes deep.
 * @property {number} [dither=2] The dither's pixel size, CSS px; 0 for smooth shading.
 * @property {number} [markers=0] Tracking markers ringing the solid (try 6); 0 for none.
 * @property {number} [rock=1] How far it rocks and turns towards the pointer.
 */

/** The default colours: mint ink on near-black paper. */
const COLORS = ['#a7f3d0', '#08090a'];
/** Where the solid sits by default: the right half, so copy can sit on the left. */
const AREA = { x: 0.42, y: 0.04, width: 0.56, height: 0.92 };
/** A marker's side, CSS px. */
const MARKER = 28;

/**
 * The settings, filled with the defaults.
 *
 * @param {VoxelLogoConfig} config The settings given.
 * @returns {{ colors: string[], area: { x: number, y: number, width: number, height: number }, size: number, cells: number, depth: number, dither: number, markers: number, rock: number }}
 *   All of them but the shape's own.
 */
function voxelSettings(config) {
	return {
		colors: pickColors(config, COLORS, (p) => [p.colors[0], COLORS[1]]),
		area: config.area ?? AREA,
		size: config.size ?? 1.3,
		cells: config.cells ?? 28,
		depth: config.depth ?? 4,
		dither: config.dither ?? 2,
		markers: Math.max(0, config.markers ?? 0),
		rock: config.rock ?? 1,
	};
}

/**
 * The colours as the shader takes them, a paper not given filled in.
 *
 * @param {string[]} colors The ink, then the paper.
 * @returns {{ ink: import('./color.js').Rgb, paper: import('./color.js').Rgb }} Their channels.
 */
const voxelColors = (colors) => ({ ink: parseColor(colors[0]), paper: parseColor(colors[1] ?? COLORS[1]) });

/**
 * The shape at one pixel a cube: drawn into a square, so cubes stay cubes.
 *
 * @param {VoxelLogoConfig} config The settings.
 * @param {number} cells Cubes across.
 * @returns {Promise<import('./shape.js').Mask>} It: a cube wherever a pixel is more than half covered.
 */
const voxelMask = (config, cells) => drawShape({ text: config.text, font: config.font, src: config.src, padding: 0.04 }, cells, cells);

/**
 * How the solid turns: a slow rock, leaning towards the pointer when there is one, easing frame by frame.
 *
 * @param {number} rock How far.
 * @returns {{ x: number, y: number, step: (t: number, p: { x: number, y: number, inside: boolean } | null) => void }} The turn about the
 *   vertical (`x`) and the horizontal (`y`) axis, radians, and `step`, which moves it on a frame: `t` seconds in, with the pointer over the
 *   element (or null).
 */
function voxelTurn(rock) {
	/** @type {ReturnType<typeof voxelTurn>} */
	const turn = {
		x: 0,
		y: 0,
		step(t, p) {
			const goal = {
				x: (Math.sin(t * 0.45) * 0.45 + (p?.inside ? (p.x - 0.5) * 0.9 : 0)) * rock,
				y: (Math.sin(t * 0.31) * 0.18 + (p?.inside ? (p.y - 0.5) * 0.5 : 0)) * rock,
			};
			turn.x += (goal.x - turn.x) * 0.05;
			turn.y += (goal.y - turn.y) * 0.05;
		},
	};
	return turn;
}

/**
 * Crosshair markers on a ring round the solid, turning with it.
 *
 * @param {HTMLElement} el The effect's element.
 * @param {ReturnType<typeof voxelSettings>} o The settings.
 * @returns {{ place: (t: number, turn: { x: number, y: number }, aspect: number) => void, destroy: () => void }} `place` puts them round the
 *   solid `t` seconds in, on a canvas `aspect` times as wide as it is tall; `destroy` removes them.
 */
function voxelMarkers(el, { markers: count, area, size }) {
	const markers = createTrackers(el, count, { kind: 'marker' });
	return {
		place(t, turn, aspect) {
			const w = el.clientWidth;
			const h = el.clientHeight;
			for (let i = 0; i < count; i++) {
				const a = (i / count) * Math.PI * 2 + t * 0.05;
				const ring = 0.62 * size;
				const at = projectPoint([Math.cos(a) * ring, Math.sin(a) * ring, 0], turn.x * 0.8, turn.y * 0.8, (area.width / area.height) * aspect);
				const x = (area.x + at.x * area.width) * w;
				const y = (area.y + at.y * area.height) * h;
				const label = `${String(i + 1).padStart(2, '0')} · ${Math.round(40 + 50 * (0.5 + 0.5 * Math.sin(t * 0.7 + i)))}`;
				markers.place(i, { x: x - MARKER / 2, y: y - MARKER / 2, w: MARKER, h: MARKER }, label);
			}
		},
		destroy: markers.destroy,
	};
}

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
 * @param {VoxelLogoConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function voxelLogo(el, config) {
	const o = voxelSettings(config);
	const { area, cells } = o;
	let colors = voxelColors(o.colors);
	const start = frameNow();
	const turn = voxelTurn(o.rock);
	const markers = o.markers ? voxelMarkers(el, o) : null;

	const { stage, stop } = createStage(el, {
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
