/**
 * @module @arraypress/effects-astro/fluid
 *
 * A real fluid, simulated on the GPU: Jos Stam's Stable Fluids, after Pavel
 * Dobryakov's WebGL-Fluid-Simulation (MIT).
 *
 * Two fields live in textures across the element: the velocity of the
 * fluid and the dye it carries. Each step swirls the velocity (vorticity
 * confinement keeps eddies alive after a stroke ends), makes it
 * incompressible (a pressure solve), then moves both fields along it and
 * lets them fade. `splat` pushes the fluid and drops dye at a point.
 *
 * Both fields have y up, as the pointer gives it: their first row is the
 * element's bottom. Whoever draws them reads them at (x, 1 - y) of a canvas
 * coordinate that runs down.
 *
 * A splat may come at any time (a click between two frames): it waits, and
 * is laid in order at the start of the next `step`.
 *
 * `stir` connects a fluid to the pointer: strokes push it and leave a trace
 * of ink, clicks drop a bloom that bursts open and curls. Ink colours loop
 * through a palette, blended in Oklab.
 *
 * @example
 * const fluid = keep(await createFluid(gpu));
 * fluid.splat(0.5, 0.5, 300, 0, [0.4, 0.1, 0.9]);
 * // each frame
 * fluid.step(encoder, dt);
 * bind({ dye: fluid.dye(), velocity: fluid.velocity() });
 */

import { createPass } from './pass.js';
import { createFeedback } from './feedback.js';
import { paletteAt } from './color.js';
import { trail, pressAt, CLICK_IGNORE } from './pointer.js';
import { canHover } from './device.js';

/** The velocity grid, cells a side: the motion is smooth, so it can be coarse. */
const SIM = 128;
/** The dye grid, cells a side: finer, as the dye is what is seen. */
const DYE = 512;
/** How many rounds the pressure is solved in, each step. */
const PRESSURE_ITERATIONS = 20;
/** Pressure carried into the next solve, a share of the last. */
const PRESSURE = 0.8;

/**
 * @typedef {object} FluidOptions
 * @property {number} [curl=28] Swirl kept alive between strokes (vorticity confinement).
 * @property {number} [velocityFade=0.25] How fast motion dies away, per second.
 * @property {number} [inkFade=0.55] How fast the dye fades, per second.
 * @property {number} [diffusion=0] How much the dye spreads and softens as it moves, 0–1.
 */

/**
 * A fluid's character, with every default filled in.
 *
 * @param {FluidOptions} [options] What is given.
 * @returns {Required<FluidOptions>} All of it.
 */
function fluidOptions({ curl = 28, velocityFade = 0.25, inkFade = 0.55, diffusion = 0 } = {}) {
	return { curl, velocityFade, inkFade, diffusion };
}

/**
 * @typedef {object} StirOptions
 * @property {Rgb[]} colors The ink's palette, looped through as it is laid.
 * @property {number} [force=1] How hard the pointer pushes the fluid.
 * @property {number} [trail=0.16] How much ink a stroke leaves, 0 for none.
 * @property {boolean} [drops=true] Whether a click or tap drops a bloom of ink.
 * @property {number} [radius=1] The size of a stroke's splats and of a drop, 1 as standard.
 * @property {string} [ignore] Clicks on these are theirs, not the fluid's (default: links, buttons,
 *   form fields and `[data-effect-ignore]`).
 */

/** How hard a stroke pushes at force 1: velocity added per element-size of travel. */
const PUSH = 5000;
/** Ink laid per 1% of the element's size travelled, at trail 1. */
const INK_PER_STEP = 0.3;

/**
 * Connects a fluid to the pointer over an element: strokes push it and leave
 * a trace of ink (with a hovering pointer), clicks and taps drop a bloom.
 *
 * @param {Pick<Fluid, 'splat'>} fluid The fluid.
 * @param {HTMLElement} el The element it covers.
 * @param {StirOptions} options How it is stirred.
 * @returns {{ update: (dt: number) => void, bloom: (x: number, y: number) => void, setColors: (colors: Rgb[]) => void, destroy: () => void }}
 *   `update(dt)` lays the strokes since the last frame (call it before
 *   `fluid.step`); `bloom(x, y)` drops ink at a point in the fluid's 0–1
 *   space, as a click would; `setColors` changes the ink's palette;
 *   `destroy` stops listening.
 */
export function stir(fluid, el, options) {
	const {
		force = 1,
		trail: inkTrail = 0.16,
		drops = true,
		radius = 1,
		ignore = CLICK_IGNORE,
	} = options;
	let colors = options.colors;
	let along = Math.random();
	const strokes = canHover() ? trail(el) : null;

	/**
	 * The next colour of ink, a step further round the palette.
	 *
	 * @param {number} strength How much dye, 1 for a full drop.
	 * @returns {Rgb} The dye.
	 */
	const ink = (strength) => {
		along = (along + 0.006) % 1;
		const c = paletteAt(colors, along);
		return [c[0] * strength, c[1] * strength, c[2] * strength];
	};

	/**
	 * A drop of ink: a bloom of colour, and a ring of pushes outward with a
	 * turn to them, so it bursts open and curls.
	 *
	 * @param {number} x Across, 0–1 in the fluid's space.
	 * @param {number} y Up, 0–1 in the fluid's space.
	 */
	const bloom = (x, y) => {
		const box = el.getBoundingClientRect();
		const aspect = box.width / box.height;
		fluid.splat(x, y, 0, 0, ink(1.1), 0.01 * radius);
		const spin = Math.random() < 0.5 ? 1 : -1;
		for (let k = 0; k < 8; k++) {
			const a = (k / 8) * Math.PI * 2;
			const cx = Math.cos(a);
			const cy = Math.sin(a);
			const vx = (cx - spin * cy * 0.7) * 520 * force;
			const vy = (cy + spin * cx * 0.7) * 520 * force;
			fluid.splat(x + (cx * 0.03 * radius) / aspect, y + cy * 0.03 * radius, vx / aspect, vy, [0, 0, 0], 0.003 * radius);
		}
	};
	/**
	 * A click or tap: a bloom where it landed, unless it was on something of its own.
	 *
	 * @param {PointerEvent} e The press.
	 */
	const drop = (e) => {
		const at = pressAt(el, e, ignore);
		if (at) bloom(at.x, at.y);
	};
	if (drops) document.addEventListener('pointerdown', drop);

	return {
		update(dt) {
			if (!strokes) return;
			const time = dt || 1 / 60;
			const points = strokes.read(time);
			if (!points.length) return;
			// Ink and push go by the distance travelled, shared between the
			// stroke's splats, so a fast flick is a ribbon rather than a pile-up
			// and the amount is the same whatever the frame rate.
			const travel = Math.hypot(points[0].dx, points[0].dy) * time;
			const each = travel / points.length;
			for (const p of points) {
				/** @type {Rgb} */
				const dye = inkTrail > 0 ? ink(inkTrail * INK_PER_STEP * (each / 0.01)) : [0, 0, 0];
				const push = (PUSH * force * time) / points.length;
				fluid.splat(p.x, p.y, p.dx * push, p.dy * push, dye, 0.0025 * radius);
			}
		},
		bloom,
		setColors(next) {
			colors = next;
		},
		destroy() {
			document.removeEventListener('pointerdown', drop);
		},
	};
}

/** What the velocity is kept in, the dye, and the fields of one number (pressure, divergence, curl). */
const VELOCITY_FORMAT = 'rg16float';
const DYE_FORMAT = 'rgba16float';
const SCALAR_FORMAT = 'r16float';

/** WGSL: `cellAt(pos, size)`, a pixel of a field as 0–1 coordinates: itself (`uv`) and its four neighbours (`l`, `r`, `t`, `b`), one cell away. */
export const WGSL_CELL = `
struct Cell { uv: vec2f, l: vec2f, r: vec2f, t: vec2f, b: vec2f }
fn cellAt(pos: vec4f, size: vec2u) -> Cell {
	let texel = 1.0 / vec2f(size);
	let uv = pos.xy * texel;
	return Cell(uv, uv - vec2f(texel.x, 0.0), uv + vec2f(texel.x, 0.0), uv + vec2f(0.0, texel.y), uv - vec2f(0.0, texel.y));
}
`;

/** Adds a gaussian of a value to a field. */
const SPLAT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = cellAt(pos, textureDimensions(field)).uv;
	var d = uv - u.point;
	d.x *= u.aspect;
	let base = textureSampleLevel(field, fieldSampler, uv, 0.0).xyz;
	return vec4f(base + exp(-dot(d, d) / u.radius) * u.colour, 1.0);
}
`;

/** Moves a field along the velocity, fading it. */
const ADVECT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = cellAt(pos, textureDimensions(field)).uv;
	let velocityTexel = 1.0 / vec2f(textureDimensions(velocity));
	let back = uv - u.dt * textureSampleLevel(velocity, velocitySampler, uv, 0.0).xy * velocityTexel;
	return textureSampleLevel(field, fieldSampler, back, 0.0) / (1.0 + u.fade * u.dt);
}
`;

/** The velocity's curl: how fast it turns at each cell. */
const CURL = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(velocity, velocitySampler, cell.l, 0.0).y;
	let r = textureSampleLevel(velocity, velocitySampler, cell.r, 0.0).y;
	let t = textureSampleLevel(velocity, velocitySampler, cell.t, 0.0).x;
	let b = textureSampleLevel(velocity, velocitySampler, cell.b, 0.0).x;
	return vec4f(0.5 * (r - l - t + b), 0.0, 0.0, 1.0);
}
`;

/** Vorticity confinement: pushes along the curl, so eddies keep turning. */
const VORTICITY = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(curl, curlSampler, cell.l, 0.0).x;
	let r = textureSampleLevel(curl, curlSampler, cell.r, 0.0).x;
	let t = textureSampleLevel(curl, curlSampler, cell.t, 0.0).x;
	let b = textureSampleLevel(curl, curlSampler, cell.b, 0.0).x;
	let c = textureSampleLevel(curl, curlSampler, cell.uv, 0.0).x;
	var force = 0.5 * vec2f(abs(t) - abs(b), abs(r) - abs(l));
	force /= length(force) + 1e-4;
	force *= u.strength * c;
	force.y *= -1.0;
	let v = textureSampleLevel(velocity, velocitySampler, cell.uv, 0.0).xy + force * u.dt;
	return vec4f(clamp(v, vec2f(-1000.0), vec2f(1000.0)), 0.0, 1.0);
}
`;

/** The velocity's divergence: how much flows out of each cell. */
const DIVERGENCE = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	var l = textureSampleLevel(velocity, velocitySampler, cell.l, 0.0).x;
	var r = textureSampleLevel(velocity, velocitySampler, cell.r, 0.0).x;
	var t = textureSampleLevel(velocity, velocitySampler, cell.t, 0.0).y;
	var b = textureSampleLevel(velocity, velocitySampler, cell.b, 0.0).y;
	let c = textureSampleLevel(velocity, velocitySampler, cell.uv, 0.0).xy;
	// The walls reflect: what would flow out comes back.
	if (cell.l.x < 0.0) { l = -c.x; }
	if (cell.r.x > 1.0) { r = -c.x; }
	if (cell.t.y > 1.0) { t = -c.y; }
	if (cell.b.y < 0.0) { b = -c.y; }
	return vec4f(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}
`;

/** Bleeds a field into its neighbours. */
const DIFFUSE = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(field));
	let c = textureSampleLevel(field, fieldSampler, cell.uv, 0.0);
	let around = (textureSampleLevel(field, fieldSampler, cell.l, 0.0) + textureSampleLevel(field, fieldSampler, cell.r, 0.0) + textureSampleLevel(field, fieldSampler, cell.t, 0.0) + textureSampleLevel(field, fieldSampler, cell.b, 0.0)) * 0.25;
	return mix(c, around, u.amount);
}
`;

/** A share of a field: what is carried on into the next pressure solve. */
const SCALE = `
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f { return u.value * textureLoad(field, vec2i(pos.xy), 0); }
`;

/** One round of the pressure solve (Jacobi's). */
const SOLVE = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(pressure));
	let l = textureSampleLevel(pressure, pressureSampler, cell.l, 0.0).x;
	let r = textureSampleLevel(pressure, pressureSampler, cell.r, 0.0).x;
	let t = textureSampleLevel(pressure, pressureSampler, cell.t, 0.0).x;
	let b = textureSampleLevel(pressure, pressureSampler, cell.b, 0.0).x;
	let div = textureSampleLevel(divergence, divergenceSampler, cell.uv, 0.0).x;
	return vec4f((l + r + b + t - div) * 0.25, 0.0, 0.0, 1.0);
}
`;

/** Takes the pressure's slope off the velocity, which leaves it flowing without piling up. */
const GRADIENT = `
${WGSL_CELL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let cell = cellAt(pos, textureDimensions(velocity));
	let l = textureSampleLevel(pressure, pressureSampler, cell.l, 0.0).x;
	let r = textureSampleLevel(pressure, pressureSampler, cell.r, 0.0).x;
	let t = textureSampleLevel(pressure, pressureSampler, cell.t, 0.0).x;
	let b = textureSampleLevel(pressure, pressureSampler, cell.b, 0.0).x;
	let v = textureSampleLevel(velocity, velocitySampler, cell.uv, 0.0).xy - vec2f(r - l, t - b);
	return vec4f(v, 0.0, 1.0);
}
`;

/**
 * @typedef {import('./color.js').Rgb} Rgb
 * @typedef {import('./feedback.js').Feedback} Feedback
 * @typedef {import('./pass.js').Pass} Pass
 */

/**
 * @typedef {object} Fluid
 * @property {(x: number, y: number, dx: number, dy: number, dye: Rgb, radius?: number) => void} splat
 *   Pushes the fluid at a point (x 0–1 across, y 0–1 up) by (dx, dy), in
 *   velocity-grid cells a second, and adds dye there ([0, 0, 0] for none).
 *   `radius` is the splat's size, a share of the height (default 0.0025).
 *   It is laid at the next `step`.
 * @property {(encoder: GPUCommandEncoder, dt: number) => void} step Lays the splats that are waiting,
 *   then moves the fluid on by `dt` seconds (0 only lays them).
 * @property {() => GPUTextureView} dye The dye now, y up.
 * @property {() => GPUTextureView} velocity The velocity now, y up, in cells a second.
 * @property {(aspect: number) => void} resize Tells it the target's width
 *   over height, so splats stay round.
 * @property {() => void} destroy Frees its textures and buffers.
 */

/**
 * Sets a fluid up, still and clear.
 *
 * @param {import('./gpu.js').Gpu} gpu The device.
 * @param {FluidOptions} [options] Its character.
 * @returns {Promise<Fluid>} The fluid, its shaders compiled.
 */
export async function createFluid(gpu, options) {
	const { curl, velocityFade, inkFade, diffusion } = fluidOptions(options);
	const splatting = { code: SPLAT, uniforms: { aspect: 'f32', point: 'vec2f', colour: 'vec3f', radius: 'f32' }, textures: /** @type {const} */ ({ field: 'linear' }) };
	const advecting = { code: ADVECT, uniforms: { dt: 'f32', fade: 'f32' }, textures: /** @type {const} */ ({ velocity: 'linear', field: 'linear' }) };
	const [fields, passes] = await Promise.all([
		Promise.all(/** @type {GPUTextureFormat[]} */ ([VELOCITY_FORMAT, DYE_FORMAT, SCALAR_FORMAT, SCALAR_FORMAT, SCALAR_FORMAT]).map((format) => createFeedback(gpu, { format }))),
		Promise.all([
			createPass(gpu, { ...splatting, format: VELOCITY_FORMAT }),
			createPass(gpu, { ...splatting, format: DYE_FORMAT }),
			createPass(gpu, { ...advecting, format: VELOCITY_FORMAT }),
			createPass(gpu, { ...advecting, format: DYE_FORMAT }),
			createPass(gpu, { code: CURL, textures: { velocity: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: VORTICITY, uniforms: { strength: 'f32', dt: 'f32' }, textures: { velocity: 'linear', curl: 'linear' }, format: VELOCITY_FORMAT }),
			createPass(gpu, { code: DIVERGENCE, textures: { velocity: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: SCALE, uniforms: { value: 'f32' }, textures: { field: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: SOLVE, textures: { pressure: 'linear', divergence: 'linear' }, format: SCALAR_FORMAT }),
			createPass(gpu, { code: GRADIENT, textures: { pressure: 'linear', velocity: 'linear' }, format: VELOCITY_FORMAT }),
			createPass(gpu, { code: DIFFUSE, uniforms: { amount: 'f32' }, textures: { field: 'linear' }, format: DYE_FORMAT }),
		]),
	]);
	const [velocity, dye, pressure, divergence, spin] = fields;
	const [pushing, inking, flowing, carrying, turning, swirling, diverging, scaling, solving, easing, spreading] = passes;
	for (const field of fields) field.resize(SIM, SIM);
	dye.resize(DYE, DYE);
	swirling.set({ strength: curl });
	scaling.set({ value: PRESSURE });

	let aspect = 1;
	/** Splats waiting for a frame to be laid in, in order. */
	/** @type {((encoder: GPUCommandEncoder) => void)[]} */
	const waiting = [];

	/**
	 * Runs one pass over a whole field.
	 *
	 * @param {GPUCommandEncoder} encoder The frame's encoder.
	 * @param {Pass} pass The pass.
	 * @param {Feedback} into The field it draws: what it held stays readable until the pass is done.
	 * @param {Record<string, Feedback>} from The fields it reads.
	 */
	const run = (encoder, pass, into, from) => {
		pass.bind(Object.fromEntries(Object.entries(from).map(([name, field]) => [name, field.view()])));
		into.draw(encoder, 0, (render) => pass.draw(render));
	};

	/**
	 * Has a gaussian of a value added to a field in the next frame.
	 *
	 * @param {Pass} pass The splat's pass for that field.
	 * @param {Feedback} field The field.
	 * @param {[number, number]} point Where, 0–1 across and up.
	 * @param {ArrayLike<number>} colour What is added at the centre.
	 * @param {number} radius Its size.
	 */
	const stamp = (pass, field, point, colour, radius) => {
		const values = { aspect, point, colour, radius };
		waiting.push((encoder) => {
			pass.set(values);
			run(encoder, pass, field, { field });
		});
	};

	return {
		splat(x, y, dx, dy, colour, radius = 0.0025) {
			// Wide targets stretch the field across: keep the splat round.
			const r = radius * Math.max(aspect, 1);
			stamp(pushing, velocity, [x, y], [dx, dy, 0], r);
			if (colour[0] || colour[1] || colour[2]) stamp(inking, dye, [x, y], colour, r);
		},

		step(encoder, dt) {
			for (const lay of waiting.splice(0)) lay(encoder);
			if (dt <= 0) return;
			run(encoder, turning, spin, { velocity });
			swirling.set({ dt });
			run(encoder, swirling, velocity, { velocity, curl: spin });
			run(encoder, diverging, divergence, { velocity });
			run(encoder, scaling, pressure, { field: pressure });
			for (let i = 0; i < PRESSURE_ITERATIONS; i++) run(encoder, solving, pressure, { pressure, divergence });
			run(encoder, easing, velocity, { pressure, velocity });
			flowing.set({ dt, fade: velocityFade });
			run(encoder, flowing, velocity, { velocity, field: velocity });
			carrying.set({ dt, fade: inkFade });
			run(encoder, carrying, dye, { velocity, field: dye });
			// Diffusion: the dye bleeds into its neighbours, by the second.
			if (diffusion > 0) {
				spreading.set({ amount: Math.min(1, diffusion * dt * 30) });
				run(encoder, spreading, dye, { field: dye });
			}
		},

		dye: () => dye.view(),
		velocity: () => velocity.view(),

		resize(next) {
			aspect = next;
		},

		destroy() {
			for (const made of [...fields, ...passes]) made.destroy();
		},
	};
}
