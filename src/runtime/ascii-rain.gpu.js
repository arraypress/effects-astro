/**
 * @module @arraypress/effects-astro/ascii-rain.gpu
 *
 * A data readout drawn in text characters, a drifting cloud of data or
 * streaks running on a rippling surface, drawn with WebGPU: the shader and
 * what feeds it. The patterns, the settings and the pointer's ripples are in
 * ./ascii-rain.js.
 */

import { createGpuStage } from './gpu-stage.js';
import { COOL, rainGlyphs, rainPointer, rainSettings } from './ascii-rain.js';
import { WGSL_GLYPHS, gpuGlyphs } from './glyphs.gpu.js';
import { WGSL_NOISE, WGSL_PALETTE, WGSL_QUIET, paletteList } from './wgsl.js';
import { paletteUniform, quietUniform } from './glsl.js';
import { canHover } from './device.js';
import { watchColors } from './mount.js';
import { pickColors } from './palettes.js';
import { frameNow } from './loop.js';

/** What the shader reads, as `u.name`. Places are canvas px from the bottom left. */
const UNIFORMS = {
	/** A character cell, canvas px. */
	cell: 'vec2f',
	/** How many glyphs the set holds. */
	count: 'f32',
	/** Seconds, at the rain's speed. */
	time: 'f32',
	/** Where the pointer's ripples are. */
	ptr: 'vec2f',
	/** How strong they are, 0–1. */
	lean: 'f32',
	/** Where the last press was, and when, on `time`. */
	click: 'vec3f',
	/** Which way the streaks run across the surface. */
	dir: 'vec2f',
	/** Streak lanes across it. */
	lines: 'f32',
	/** A streak's length, a share of the gap between them. */
	trail: 'f32',
	/** How many lanes have a streak at any time. */
	density: 'f32',
	/** A lane's streak width, a share of the lane. */
	width: 'f32',
	/** How much each lane's speed differs. */
	variance: 'f32',
	/** How tall the surface's waves are. */
	ripple: 'f32',
	/** How close together they are. */
	waves: 'f32',
	/** How far the surface leans back, radians. */
	tilt: 'f32',
	/** How much of it fills the frame. */
	zoom: 'f32',
	/** How strongly the waves are lit and shaded. */
	lighting: 'f32',
	/** How far blue bleeds left and red right of each glyph, canvas px. */
	aberration: 'f32',
	/** 0 for the cloud, 1 for the waves. */
	pattern: 'f32',
	/** How often rows jump sideways. */
	glitch: 'f32',
	/** The colours the glyphs take, Oklab. */
	pal: 'array<vec3f, 3>',
	/** The quiet area, as `quietUniform` gives it. */
	quiet: 'vec4f',
};

/** The shader: a pixel's cell and its neighbours' brightness in the pattern, and the light their glyphs give, colour by colour. */
const SHADER = `
${WGSL_NOISE}
${WGSL_PALETTE}
${WGSL_QUIET}
${WGSL_GLYPHS}

// The camera: above the surface, leaning back by u.tilt, looking at its middle.
fn camPos() -> vec3f { return vec3f(0.0, 2.6 * sin(u.tilt), -2.6 * cos(u.tilt)) / u.zoom; }
fn camDir(s: vec2f) -> vec3f {
	let forward = normalize(-camPos());
	let right = normalize(cross(vec3f(0.0, 1.0, 0.0), forward));
	let up = cross(forward, right);
	return normalize(forward * 1.6 + right * s.x + up * s.y);
}

// Where the pointer and the last click are on the surface (where their rays meet y = 0).
fn onSurface(px: vec2f) -> vec2f {
	let s = (px - 0.5 * u.res) / u.res.y;
	let o = camPos();
	let d = camDir(s);
	return (o + d * (-o.y / min(d.y, -1e-3))).xz;
}

// The surface's height: two rolling swells, the pointer's ripples and the click's ring.
fn height(q: vec2f, ptr: vec2f, click: vec2f) -> f32 {
	let f = u.waves * 1.6;
	var h = sin(q.x * f + u.time * 0.6) * cos(q.y * f * 0.8 - u.time * 0.45) * 0.6
		+ sin((q.x + q.y) * f * 1.7 + u.time * 0.9) * 0.22;
	let d = length(q - ptr);
	h += u.lean * sin(d * 10.0 - u.time * 6.0) * exp(-d * 2.2) * 0.8;
	let age = u.time - u.click.z;
	let ring = length(q - click) - age * 1.3;
	h += step(0.0, age) * exp(-ring * ring * 20.0) * exp(-age * 0.8) * 1.4;
	return h * 0.18 * u.ripple;
}

// The streaks on the surface: lanes across u.dir, each with its own speed
// and phase; bright at the head, fading along the trail.
fn streaks(q: vec2f) -> f32 {
	let across = dot(q, vec2f(-u.dir.y, u.dir.x)) * u.lines;
	let v = dot(q, u.dir);
	let lane = floor(across);
	let local = fract(across);
	let r = hash(vec2f(lane, 7.1));
	let pace = 1.0 + (r - 0.5) * u.variance * 2.0;
	let flow = v * 0.6 - fract(u.time * 0.25 * pace) - hash(vec2f(lane, 2.3));
	let along = fract(flow);
	// Each pass of a streak is there or not, so whole lanes sit empty for a while.
	let on = step(1.0 - u.density, hash(vec2f(lane, floor(flow))));
	let x = along / max(u.trail, 1e-3);
	// A run of full brightness with soft ends, so it fades out through
	// outlines both ways; some runs are dimmer and never reach solid.
	let body = smoothstep(0.0, 0.22, x) * (1.0 - smoothstep(0.72, 1.0, x));
	let strength = 0.6 + 1.0 * hash(vec2f(lane, floor(flow) + 3.7));
	let wide = 1.0 - smoothstep(u.width * 0.5 - 0.06, u.width * 0.5, abs(local - 0.5));
	return step(x, 1.0) * on * wide * body * strength;
}

// How bright the rain is where a pixel's ray meets the surface: marched
// through the band the waves can reach, then refined.
fn rain(px: vec2f) -> f32 {
	let s = (px - 0.5 * u.res) / u.res.y;
	let o = camPos();
	let d = camDir(s);
	if (d.y > -0.02) { return 0.0; }
	let ptr = onSurface(u.ptr);
	let click = onSurface(u.click.xy);
	let top = 0.25 * u.ripple + 0.05;
	let t0 = (top - o.y) / d.y;
	let t1 = (-top - o.y) / d.y;
	var t = t0;
	let dt = (t1 - t0) / 16.0;
	var lo = t0;
	for (var i = 0; i < 16; i++) {
		let p = o + d * t;
		if (p.y < height(p.xz, ptr, click)) { break; }
		lo = t;
		t += dt;
	}
	var hi = t;
	for (var i = 0; i < 5; i++) {
		let mid = (lo + hi) * 0.5;
		let p = o + d * mid;
		if (p.y < height(p.xz, ptr, click)) { hi = mid; } else { lo = mid; }
	}
	let hit = o + d * hi;
	// Lit by the slope: light from the upper left, a sheen on the crests.
	let e = 0.02;
	let hx = height(hit.xz + vec2f(e, 0.0), ptr, click) - height(hit.xz - vec2f(e, 0.0), ptr, click);
	let hz = height(hit.xz + vec2f(0.0, e), ptr, click) - height(hit.xz - vec2f(0.0, e), ptr, click);
	let n = normalize(vec3f(-hx, 2.0 * e, -hz));
	let diffuse = max(dot(n, normalize(vec3f(-0.5, 0.8, 0.3))), 0.0);
	// Strongly lit: crests catch the light (solid bars), troughs fall away.
	let lit = mix(1.0, 0.2 + 1.5 * diffuse * diffuse, u.lighting);
	// Further away is dimmer.
	let fog = exp(-max(hi - 1.5, 0.0) * 0.35);
	return clamp(streaks(hit.xz) * lit * fog, 0.0, 1.0);
}

// The cloud: data gathered where a slow, large noise is high, and within
// that, noise squashed along the rows so it reads as short dashes and
// blocks rather than texture. Each row streams sideways at its own pace;
// the cloud itself drifts far more slowly.
fn cloud(px: vec2f) -> f32 {
	let uv = px / u.res.y;
	let pace = 0.6 + 0.8 * hash(vec2f(floor(px.y / u.cell.y), 3.7));
	let gather = smoothstep(0.32, 0.6, fbm(uv * 1.0 + vec2f(3.1 - u.time * 0.02, 7.7)));
	let dashes = smoothstep(0.5, 0.78, fbm(vec2f((uv.x - u.time * 0.35 * pace) * 3.2, uv.y * 20.0)));
	// Gaps: some cells stay dark however bright the cloud is there.
	let gap = step(0.08, hash(floor(px / u.cell) + 17.0));
	// Faint cells only where a run is ending, not scattered over the dark.
	return smoothstep(0.12, 0.85, clamp(gather * dashes * gap * 2.4, 0.0, 1.0));
}

// A cell's brightness: the pattern where its centre is, flickering
// a little as a readout refreshes. The quiet area lowers it before a glyph
// is chosen, so the rain thins out there rather than turning grey.
fn level(cell: vec2f) -> f32 {
	let centre = (cell + 0.5) * u.cell;
	let open = mix(1.0 - u.quiet.w, 1.0, quietOpen((centre - 0.5 * u.res) / u.res.y, u.quiet));
	var b = 0.0;
	if (u.pattern > 0.5) { b = rain(centre); } else { b = cloud(centre); }
	return b * (0.9 + 0.2 * hash(cell + floor(u.time * 12.0))) * open * open;
}

// How much light the glyph under a pixel gives, given the brightness of
// the pixel's own cell and its neighbours either side (lv.x left, lv.y
// own, lv.z right). Faint glyphs are dim; outlines and solids are full.
fn ink(px: vec2f, column: f32, lv: vec3f) -> f32 {
	let dx = floor(px.x / u.cell.x) - column;
	let b = select(select(lv.y, lv.z, dx > 0.5), lv.x, dx < -0.5);
	let inCell = fract(px / u.cell);
	return glyph(vec2f(inCell.x, 1.0 - inCell.y), b, u.count) * select(1.0, b * 0.9, b < 0.5);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// The camera and the cells count y up from the bottom.
	let at = vec2f(pos.x, u.res.y - pos.y);
	// Glitches: now and then a row jumps a few cells sideways for a moment,
	// its colours split wider while it does.
	let row = floor(at.y / u.cell.y);
	let tick = floor(u.time * 6.0);
	let jolt = step(1.0 - 0.02 * u.glitch, hash(vec2f(row, tick)));
	let cells = floor((hash(vec2f(row + 7.0, tick)) - 0.5) * 8.0);
	let px = at + vec2f(cells * u.cell.x * jolt, 0.0);
	let cell = floor(px / u.cell);
	let lv = vec3f(level(cell - vec2f(1.0, 0.0)), level(cell), level(cell + vec2f(1.0, 0.0)));
	if (max(lv.x, max(lv.y, lv.z)) < 0.01) {
		return vec4f(0.0);
	}
	// Each channel softened a little; red moved right and blue left, so a
	// bar shades blue, cyan, white, yellow, red across, and an outline's
	// inside fills purple.
	let shift = vec2f(u.aberration * (1.0 + 2.0 * jolt), 0.0);
	var r = 0.0;
	var g = 0.0;
	var bl = 0.0;
	var sum = 0.0;
	for (var i = -2; i <= 2; i++) {
		let w = 3.0 - abs(f32(i));
		let k = vec2f(f32(i) * u.aberration * 0.35, 0.0);
		r += w * ink(px - shift + k, cell.x, lv);
		g += w * ink(px + k, cell.x, lv);
		bl += w * ink(px + shift + k, cell.x, lv);
		sum += w;
	}
	let centre = (cell + 0.5) * u.cell;
	// Dim cells take the palette; the brightest go nearly white, keeping a cast of it.
	let tint = mix(pal(hash(cell.yy) * 0.4 + centre.x / u.res.x * 0.4 + u.time * 0.02, u.pal), vec3f(1.0), smoothstep(0.3, 0.9, lv.y) * 0.7);
	let col = tint * vec3f(r, g, bl) / sum;
	return vec4f(col, clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0));
}
`;

/**
 * Starts ASCII rain on an element: a transparent canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {import('./ascii-rain.js').AsciiRainConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function asciiRain(el, config) {
	const waves = config.pattern === 'waves';
	const speed = config.speed ?? 1;
	const { glyphs, aspect } = rainGlyphs(config);
	let pal = paletteList(paletteUniform(pickColors(config, COOL)));
	const start = frameNow();
	const pointer = rainPointer(el);
	/**
	 * The shader's clock.
	 *
	 * @param {number} now The time, ms.
	 * @returns {number} Seconds since the start, at the rain's speed.
	 */
	const clock = (now) => ((now - start) / 1000) * speed;

	const { stage, stop } = createGpuStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { glyphs: 'linear' },
		// A still cloud needs no loop at all: one frame, drawn again only on a resize.
		still: !waves && speed <= 0,
		async setup({ gpu, set, bind, keep, canvas, still }) {
			const strip = keep(await gpuGlyphs(gpu, glyphs, { font: config.font, aspect }));
			bind({ glyphs: strip.view });
			set({ ...rainSettings(config), count: strip.count });
			if (!waves || config.interactive === false || still) return;
			/**
			 * Drops a ring where the element is pressed.
			 *
			 * @param {PointerEvent} e The press.
			 */
			const drop = (e) => pointer.drop(e, canvas, clock(frameNow()));
			document.addEventListener('pointerdown', drop);
			return () => document.removeEventListener('pointerdown', drop);
		},
		resize({ set, canvas, ratio }) {
			const h = (config.cell ?? 14) * ratio;
			set({
				cell: [Math.round(h * aspect), Math.round(h)],
				aberration: (config.aberration ?? 3) * ratio,
				quiet: quietUniform(config.quiet, canvas.width / canvas.height),
			});
		},
		frame({ set, canvas }, now, dt) {
			// The ripples follow the pointer while it is over the element.
			if (dt > 0) pointer.step(canvas, waves && config.interactive !== false && canHover());
			set({ time: clock(now), ptr: pointer.ptr, lean: pointer.lean, click: pointer.click, pal });
		},
	});
	if (!stage) return stop;

	const unwatch = watchColors(el, (next) => {
		pal = paletteList(paletteUniform(next.colors));
		if (stage.still) stage.redraw();
	});
	return () => {
		stop();
		unwatch();
	};
}
