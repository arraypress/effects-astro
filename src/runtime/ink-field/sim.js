/**
 * @module @arraypress/effects-astro/ink-field/sim
 *
 * The ink field's fluid: a small stable-fluids sim (velocity, pressure,
 * dye) that six ambient emitters keep moving and the pointer stirs
 * (./motion.js).
 * Adapted from Trirat's ink shader for LumiThemes (smoke-sim.ts), itself
 * ported from a reference stable-fluids sim; its passes are his, unchanged.
 *
 * - Velocity and pressure live on a coarse grid; the dye on one DYE_SCALE
 *   times finer, for sharper edges.
 * - Forces and decay are scaled by the frame time, not the frame.
 * - The grid is a fixed size, whatever the device pixel ratio.
 * - It renders into float textures (half-float where float cannot be
 *   filtered): `createInkSim` returns null when the GPU has neither.
 *
 * Runs in WebGL 1 or 2. Every pass leaves its own program, framebuffer and
 * viewport bound: whoever draws the dye restores theirs.
 */

import { createProgram, bindTriangle, VERTEX } from '../gl.js';
import { inkMotion, DYE_SCALE, PRESSURE_ITERATIONS, CURL_STRENGTH, STRIPES } from './motion.js';
import { ADVECT, DIVERGENCE, PRESSURE, GRADIENT, CURL, VORTICITY, SPLAT } from './shaders.js';

/**
 * @typedef {import('../gl.js').GL} GL
 * @typedef {import('../gl.js').Program} Program
 */

/**
 * A texture and the framebuffer that draws into it.
 *
 * @typedef {object} Target
 * @property {WebGLFramebuffer} fbo The framebuffer.
 * @property {WebGLTexture} tex The texture.
 * @property {number} w Its width, texels.
 * @property {number} h Its height, texels.
 */

/**
 * Two targets, read from one and written to the other, then swapped.
 *
 * @typedef {object} Pair
 * @property {Target} read The one read this pass.
 * @property {Target} write The one written this pass.
 * @property {() => void} swap Swaps them.
 */

/**
 * A float texture format the GPU can render to and filter.
 *
 * @typedef {object} Format
 * @property {number} internal The internal format.
 * @property {number} type The texel type.
 */

/**
 * @typedef {object} InkSim
 * @property {(width: number, height: number) => void} resize Fits the grid to
 *   a canvas's shape; rebuilds (and reseeds) the sim if the grid changed.
 * @property {(dt: number) => void} step Advances the sim by `dt` seconds, emitters included.
 * @property {(x: number, y: number, dx: number, dy: number, dt: number) => void} stir
 *   Stirs the ink at a point (0–1 across, 0–1 up) by how far the pointer
 *   just moved (dx, dy, the same units) in `dt` seconds.
 * @property {(x: number, y: number) => void} drop Drops a dollop of ink at a
 *   point (0–1 across, 0–1 up), pushed out on every side so it blooms open.
 * @property {(strength: number) => void} kick Stirs the whole field at once, as a beat would: every
 *   emitter pushes hard along its way, and lays a little ink. `strength` 0–1.
 * @property {(frames: number) => void} warm Runs `frames` steps of 1/60 s at once.
 * @property {(unit: number) => [number, number]} bindDye Binds the dye to a
 *   texture unit, for the display; returns its texel size.
 * @property {() => void} destroy Frees its textures, framebuffers, programs and buffer.
 */

/**
 * The float formats this context offers for render targets, best first:
 * full float where it can be filtered, then half float.
 *
 * @param {GL} gl The context.
 * @returns {Format[]} The candidates (not yet proven complete).
 */
function floatFormats(gl) {
	/** @type {Format[]} */
	const formats = [];
	if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
		const color = gl.getExtension('EXT_color_buffer_float');
		if (color && gl.getExtension('OES_texture_float_linear')) formats.push({ internal: gl.RGBA32F, type: gl.FLOAT });
		if (color || gl.getExtension('EXT_color_buffer_half_float')) formats.push({ internal: gl.RGBA16F, type: gl.HALF_FLOAT });
		return formats;
	}
	const full = gl.getExtension('OES_texture_float');
	if (full && gl.getExtension('OES_texture_float_linear')) {
		gl.getExtension('WEBGL_color_buffer_float');
		formats.push({ internal: gl.RGBA, type: gl.FLOAT });
	}
	const half = gl.getExtension('OES_texture_half_float');
	if (half && gl.getExtension('OES_texture_half_float_linear')) {
		gl.getExtension('EXT_color_buffer_half_float');
		formats.push({ internal: gl.RGBA, type: half.HALF_FLOAT_OES });
	}
	return formats;
}

/**
 * Builds the sim, or returns null when this GPU cannot render to a float
 * (or half-float) texture it can also filter, or a pass will not compile.
 *
 * @param {GL} gl The context to draw with.
 * @returns {InkSim | null} The sim, or null.
 */
export function createInkSim(gl) {
	/**
	 * Makes a filtered, edge-clamped texture.
	 *
	 * @param {number} w Width, texels.
	 * @param {number} h Height, texels.
	 * @param {Format} format Its format.
	 * @returns {WebGLTexture} The texture.
	 */
	const makeTexture = (w, h, format) => {
		const tex = /** @type {WebGLTexture} */ (gl.createTexture());
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texImage2D(gl.TEXTURE_2D, 0, format.internal, w, h, 0, gl.RGBA, format.type, null);
		return tex;
	};

	/**
	 * Makes a render target, if the framebuffer is complete with this format.
	 *
	 * @param {number} w Width, texels.
	 * @param {number} h Height, texels.
	 * @param {Format} format Its format.
	 * @returns {Target | null} The target, or null (nothing left allocated).
	 */
	const makeTarget = (w, h, format) => {
		const tex = makeTexture(w, h, format);
		const fbo = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
		gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
		const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		if (!ok) {
			gl.deleteFramebuffer(fbo);
			gl.deleteTexture(tex);
			return null;
		}
		return { fbo, tex, w, h };
	};

	/**
	 * Frees a target.
	 *
	 * @param {Target | undefined} t The target, if there is one.
	 */
	const free = (t) => {
		if (!t) return;
		gl.deleteFramebuffer(t.fbo);
		gl.deleteTexture(t.tex);
	};

	const format = floatFormats(gl).find((candidate) => {
		const probe = makeTarget(4, 4, candidate);
		free(probe ?? undefined);
		return probe !== null;
	});
	if (!format) return null;

	/** @type {Program[]} */
	const programs = [];
	/**
	 * Compiles one pass, with the shared vertex shader.
	 *
	 * @param {string} fragment The pass's fragment shader.
	 * @returns {Program | null} The program, or null (the reason in the console).
	 */
	const link = (fragment) => {
		const program = createProgram(gl, VERTEX, fragment);
		if (program) programs.push(program);
		return program;
	};

	/**
	 * Deletes every program made, and the shaders in them.
	 */
	const freePrograms = () => {
		for (const { program } of programs) {
			gl.getAttachedShaders(program)?.forEach((shader) => gl.deleteShader(shader));
			gl.deleteProgram(program);
		}
	};

	const advectP = link(ADVECT);
	const divergenceP = link(DIVERGENCE);
	const pressureP = link(PRESSURE);
	const gradientP = link(GRADIENT);
	const curlP = link(CURL);
	const vorticityP = link(VORTICITY);
	const splatP = link(SPLAT);
	if (!advectP || !divergenceP || !pressureP || !gradientP || !curlP || !vorticityP || !splatP) {
		freePrograms();
		return null;
	}

	// One triangle that covers the target, bound again before each batch of passes.
	const triangle = bindTriangle(gl);

	/**
	 * Binds a texture to a unit and points a sampler at it.
	 *
	 * @param {Program} prog The program in use.
	 * @param {string} name The sampler.
	 * @param {number} unit The texture unit.
	 * @param {WebGLTexture} tex The texture.
	 */
	const bind = (prog, name, unit, tex) => {
		gl.uniform1i(prog.uniform(name), unit);
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, tex);
	};

	/** Draws the triangle: one pass. */
	const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

	/** @type {Pair} */
	let vel;
	/** @type {Pair} */
	let dye;
	/** @type {Pair} */
	let pres;
	/** @type {Target} */
	let div;
	/** @type {Target} */
	let curl;
	let simW = 0;
	let simH = 0;

	/**
	 * Makes a target of the sim's format; it is known to be complete.
	 *
	 * @param {number} w Width, texels.
	 * @param {number} h Height, texels.
	 * @returns {Target} The target.
	 */
	const target = (w, h) => /** @type {Target} */ (makeTarget(w, h, format));

	/**
	 * Makes a read/write pair of targets.
	 *
	 * @param {number} w Width, texels.
	 * @param {number} h Height, texels.
	 * @returns {Pair} The pair.
	 */
	const pair = (w, h) => {
		/** @type {Pair} */
		const p = {
			read: target(w, h),
			write: target(w, h),
			swap() {
				[p.read, p.write] = [p.write, p.read];
			},
		};
		return p;
	};

	/**
	 * Draws into a target from here on.
	 *
	 * @param {Target} t The target.
	 */
	const to = (t) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
		gl.viewport(0, 0, t.w, t.h);
	};

	/**
	 * Clears a target to nothing.
	 *
	 * @param {Target} t The target.
	 */
	const clear = (t) => {
		to(t);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
	};

	/**
	 * Sets a pass's `uTxl`, one velocity-grid cell in uv.
	 *
	 * @param {Program} prog The program in use.
	 */
	const txl = (prog) => gl.uniform2f(prog.uniform('uTxl'), 1 / simW, 1 / simH);

	/**
	 * Moves a field along the velocity, decaying it.
	 *
	 * @param {Pair} field The field.
	 * @param {number} diss What it keeps of itself this step.
	 * @param {number} dt The step, seconds.
	 */
	const advect = (field, diss, dt) => {
		gl.useProgram(advectP.program);
		to(field.write);
		bind(advectP, 'uVel', 0, vel.read.tex);
		bind(advectP, 'uQty', 1, field.read.tex);
		txl(advectP);
		gl.uniform1f(advectP.uniform('uDt'), dt);
		gl.uniform1f(advectP.uniform('uDiss'), diss);
		draw();
		field.swap();
	};

	/**
	 * Adds a soft round splat to a field.
	 *
	 * @param {Pair} field The field.
	 * @param {number} x Where, 0–1 across.
	 * @param {number} y Where, 0–1 up.
	 * @param {number} a What it adds to the first channel.
	 * @param {number} b What it adds to the second.
	 * @param {number} c What it adds to the third, laid in stripes.
	 * @param {number} radius Its size, in uv of the height.
	 * @param {number} [angle=0] The stripes' angle, radians.
	 */
	const splat = (field, x, y, a, b, c, radius, angle = 0) => {
		gl.useProgram(splatP.program);
		to(field.write);
		bind(splatP, 'uSrc', 0, field.read.tex);
		gl.uniform2f(splatP.uniform('uAt'), x, y);
		gl.uniform3f(splatP.uniform('uVal'), a, b, c);
		gl.uniform2f(splatP.uniform('uStripe'), angle, STRIPES);
		gl.uniform1f(splatP.uniform('uRad'), radius);
		gl.uniform1f(splatP.uniform('uAsp'), simW / simH);
		draw();
		field.swap();
	};

	/** Makes the velocity divergence-free: divergence, pressure solve, gradient subtracted. */
	const project = () => {
		gl.useProgram(divergenceP.program);
		to(div);
		bind(divergenceP, 'uVel', 0, vel.read.tex);
		txl(divergenceP);
		draw();

		clear(pres.read);
		clear(pres.write);
		for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
			gl.useProgram(pressureP.program);
			to(pres.write);
			bind(pressureP, 'uPres', 0, pres.read.tex);
			bind(pressureP, 'uDiv', 1, div.tex);
			txl(pressureP);
			draw();
			pres.swap();
		}

		gl.useProgram(gradientP.program);
		to(vel.write);
		bind(gradientP, 'uPres', 0, pres.read.tex);
		bind(gradientP, 'uVel', 1, vel.read.tex);
		txl(gradientP);
		draw();
		vel.swap();
	};

	/**
	 * Vorticity confinement: the curl, then a push along it.
	 *
	 * @param {number} dt The step, seconds.
	 */
	const vorticity = (dt) => {
		gl.useProgram(curlP.program);
		to(curl);
		bind(curlP, 'uVel', 0, vel.read.tex);
		txl(curlP);
		draw();

		gl.useProgram(vorticityP.program);
		to(vel.write);
		bind(vorticityP, 'uVel', 0, vel.read.tex);
		bind(vorticityP, 'uCurl', 1, curl.tex);
		txl(vorticityP);
		gl.uniform1f(vorticityP.uniform('uStrength'), CURL_STRENGTH);
		gl.uniform1f(vorticityP.uniform('uDt'), dt);
		draw();
		vel.swap();
	};

	/** Frees every field (none on the first build). */
	const freeFields = () => {
		// The fields are unset until the first build.
		for (const p of [vel, dye, pres]) {
			if (!p) continue;
			free(p.read);
			free(p.write);
		}
		free(div);
		free(curl);
	};

	/**
	 * Makes every field at a grid size, clear.
	 *
	 * @param {number} w Grid width, cells.
	 * @param {number} h Grid height, cells.
	 */
	const build = (w, h) => {
		freeFields();
		simW = w;
		simH = h;
		vel = pair(w, h);
		dye = pair(w * DYE_SCALE, h * DYE_SCALE);
		pres = pair(w, h);
		div = target(w, h);
		curl = target(w, h);
		[vel.read, vel.write, dye.read, dye.write].forEach(clear);
	};

	const motion = inkMotion({
		build,
		advect: (field, keep, dt) => advect(field === 'dye' ? dye : vel, keep, dt),
		vorticity,
		project,
		splat: (field, { at, value, radius, angle }) => splat(field === 'dye' ? dye : vel, at[0], at[1], value[0], value[1], value[2], radius, angle),
	});

	/**
	 * One of the motion's own, drawn with the triangle the passes share.
	 *
	 * @template {unknown[]} A
	 * @param {(...args: A) => void} run What to run.
	 * @returns {(...args: A) => void} It, with the triangle bound first.
	 */
	const bound = (run) => (...args) => {
		bindTriangle(gl, triangle);
		run(...args);
	};

	return {
		resize: bound(motion.resize),
		step: bound(motion.step),
		stir: bound(motion.stir),
		drop: bound(motion.drop),
		kick: bound(motion.kick),
		warm: bound((frames) => {
			for (let i = 0; i < frames; i++) motion.step(1 / 60);
		}),
		bindDye(unit) {
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, dye.read.tex);
			return [1 / dye.read.w, 1 / dye.read.h];
		},
		destroy() {
			freeFields();
			freePrograms();
			gl.deleteBuffer(triangle);
		},
	};
}
