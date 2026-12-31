/**
 * @module @arraypress/effects-astro/glass-drop
 *
 * A logo arriving as liquid glass: a drop forms, lands with rings running
 * out across the ground, and spreads into a glass tile with the logo rising
 * under it (or, with `form: 'mark'`, into the logo's own shape, the logo
 * itself made of tinted glass). The glass bends what is under it, hardest
 * at its rim, splits colour there, mirrors a small studio along its bevels
 * and focuses light at its edge. It holds, then melts away, and the logo is
 * left flat on the ground at its resting size. It plays once, or loops.
 *
 * Our own construction after the idea of a logo intro in liquid glass (see
 * docs/credits.md): the glass is a height field over a signed distance —
 * a circle, a rounded square or the logo's own field, mixed as the drop
 * spreads — lit by the shared studio (./glass-optics.js).
 *
 * Over a `backdrop` photo it is clear glass: the photo shows through it,
 * magnified in its flat middle and bent hard at its bevel, the colours
 * parting there, darker in a band inside the rim, tinted the logo's colour
 * as light through tinted glass is, casting a shadow with a caustic in it.
 * `flow` swells its top slowly, like liquid, and `lightDrift` moves the light.
 *
 * Opaque: it paints its `background` everywhere. Without WebGPU the canvas
 * goes and the element's background shows. With reduced motion it is one
 * still frame: the final state (the logo at rest, or the glass held).
 */

import { createStage } from './stage.js';
import { gpuBytes, gpuImage } from './texture.js';
import { WGSL_COVER } from './wgsl.js';
import { WGSL_STUDIO, loadBackdrop, lightVector } from './glass-optics.js';
import { DROP_SIZE, dropAt, dropLayout } from './glass-drop-plan.js';
import { parseColor } from './color.js';
import { coverScale } from './image.js';
import { latest } from './latest.js';
import { frameNow } from './loop.js';
import { drawShape, distanceField, blurField } from './shape.js';

/**
 * @typedef {import('./glass-drop.js').GlassDropConfig} GlassDropConfig
 */

/**
 * The defaults: a white logo under dark navy glass on black, lit from the top left. The glass's size and timing have
 * theirs in glass-drop-plan.
 *
 * @type {Readonly<Required<Omit<GlassDropConfig, 'src' | 'text' | 'font' | 'area' | 'form' | 'size' | 'markScale' | 'restScale' | 'speed' | 'delay' | 'hold' | 'loop' | 'loopDelay' | 'backdrop' | 'rest'>>>}
 */
const DROP_DEFAULTS = Object.freeze({
	background: '#000000',
	color: '#ffffff',
	plate: '#0a1020',
	light: '#ffffff',
	radius: 0.24,
	depth: 1,
	dispersion: 1,
	bevel: 0.1,
	highlights: 1,
	caustics: 1,
	bloom: 0.5,
	ripples: 1,
	tint: 0.88,
	lightAngle: 125,
	dim: 0.82,
	flow: 0,
	magnify: 0.05,
	shadow: 0,
	lightDrift: 0,
	soften: 0,
});

/** The finest the logo's mask and field are drawn, in pixels across. */
const MASK_MAX = 1024;
const FIELD_MAX = 360;

/** How far from the logo's edge its field reaches, in the field's pixels, and as a share of its box. */
const FIELD_REACH = Math.round(FIELD_MAX / 9);
const FIELD_SPREAD = FIELD_REACH / FIELD_MAX;

/**
 * The logo as the shader reads it, one byte a pixel, rows from the top.
 *
 * @typedef {object} DropShapes
 * @property {{ size: number, bytes: Uint8ClampedArray }} mask Its coverage, and the mask's edge in pixels (square).
 * @property {{ size: number, bytes: Uint8Array } | null} field Its signed distance (0.5 at the edge, more inside,
 *   `FIELD_SPREAD` of the box to either end), with `form: 'mark'`.
 */

/**
 * Draws the logo for a canvas: its mask at the larger of its two sizes, so it is never magnified, and its field when
 * the glass takes its shape.
 *
 * @param {GlassDropConfig} config The settings.
 * @param {import('./glass-drop-plan.js').DropLayout} layout Where the glass and the logo sit.
 * @param {number} height The canvas's height, pixels.
 * @returns {Promise<DropShapes>} The logo.
 * @throws {Error} When its image cannot be loaded.
 */
async function dropShapes(config, layout, height) {
	const size = Math.max(64, Math.min(MASK_MAX, Math.round(Math.max(layout.mark, layout.rest) * height)));
	const source = { text: config.text, font: config.font, src: config.src, padding: 0 };
	const [full, small] = await Promise.all([drawShape(source, size, size), config.form === 'mark' ? drawShape(source, FIELD_MAX, FIELD_MAX) : null]);
	return {
		mask: { size, bytes: full.alpha },
		field: small && { size: FIELD_MAX, bytes: blurField(distanceField(small, FIELD_REACH), FIELD_MAX, FIELD_MAX, FIELD_MAX / 160) },
	};
}

/**
 * Where the light comes from at a moment: it drifts slowly about its angle, so the glass's rims and reflections move.
 *
 * @param {{ lightAngle: number, lightDrift: number }} settings Its angle and how far it swings, degrees.
 * @param {number} seconds Seconds since it started; 0 for a still frame.
 * @returns {[number, number]} A unit vector on the screen, y up.
 */
function dropLight({ lightAngle, lightDrift }, seconds) {
	const swing = seconds ? Math.sin(seconds * 0.23) * lightDrift * 0.7 + Math.sin(seconds * 0.11 + 1.3) * lightDrift * 0.3 : 0;
	return lightVector(lightAngle + swing);
}

/**
 * What the shader reads, as `u.name`. Those named after a setting are that setting; colours are sRGB, and lengths
 * shares of the element's height.
 */
const UNIFORMS = {
	centre: 'vec2f', // the glass's middle, y up
	edge: 'f32', // the tile's edge
	markBox: 'f32', // the logo's box under the glass
	scale: 'f32', // the logo's size now, times that box
	form: 'f32', // 1 for the logo made of glass, 0 for the tile
	radius: 'f32',
	drop: 'f32', // the drop's radius now
	morph: 'f32', // how far the drop has spread (`dropAt`)
	wobble: 'f32', // how much its edge ripples
	time: 'f32', // seconds
	ripple: 'f32', // seconds since it landed
	markIn: 'f32', // how far the logo has risen
	glass: 'f32', // how much glass there is, 1 whole to 0 melted
	ground: 'vec3f', // `background`
	ink: 'vec3f', // `color`
	plate: 'vec3f',
	light: 'vec3f',
	depth: 'f32',
	dispersion: 'f32',
	bevel: 'f32',
	highlights: 'f32',
	caustics: 'f32',
	bloom: 'f32',
	ripples: 'f32',
	tint: 'f32',
	lightDir: 'vec2f', // `dropLight`
	hasPhoto: 'f32', // 1 with a backdrop
	aspect: 'f32', // the element's width over its height
	cover: 'vec2f', // how the photo is cropped to cover (`coverScale`)
	dim: 'f32',
	soft: 'f32', // `soften`
	flow: 'f32',
	magnify: 'f32',
	shadow: 'f32',
};

/** The fragment shader: the glass as a height over a signed distance, what is under it bent through it, then its light and its shadow. */
const SHADER = `
${WGSL_COVER}
${WGSL_STUDIO}

// How far the logo's field reaches from its edge, a share of its box.
const SPREAD = ${FIELD_SPREAD};

// the mip bias the backdrop is read at: soft round the glass, sharp through it (a lens brings what is behind into focus)
var<private> gBias = 0.0;

// The logo's coverage at p (heights from the glass's middle), its box 'box' high.
fn markCover(p: vec2f, box: f32) -> f32 {
	let uv = p / box + 0.5;
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return 0.0; }
	return textureSampleLevel(mask, maskSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).r;
}

// The logo's signed distance, in heights, positive inside.
fn markField(p: vec2f) -> f32 {
	let uv = p / u.markBox + 0.5;
	let c = clamp(uv, vec2f(0.0), vec2f(1.0));
	let d = (textureSampleLevel(sdf, sdfSampler, vec2f(c.x, 1.0 - c.y), 0.0).r - 0.5) * 2.0 * SPREAD * u.markBox;
	return d - length(uv - c) * u.markBox;
}

// A rounded square's signed distance, positive inside.
fn roundBox(p: vec2f, hw: f32, r: f32) -> f32 {
	let q = abs(p) - vec2f(hw - r);
	return -(length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r);
}

// The glass's signed distance now: the drop, becoming the tile or the logo, its edge still rippling.
fn glassField(p: vec2f) -> f32 {
	let drop = u.drop - length(p);
	var shape: f32;
	if (u.form < 0.5) { shape = roundBox(p, u.edge * 0.5, u.edge * u.radius); } else { shape = markField(p); }
	let a = atan2(p.y, p.x);
	let wave = sin(a * 3.0 + u.time * 5.0) * 0.6 + sin(a * 5.0 - u.time * 7.3) * 0.4;
	return mix(drop, shape, u.morph) + wave * u.wobble * (u.drop * 0.1 + u.edge * 0.012 * clamp(u.morph, 0.0, 1.0));
}

// The bevel's reach now: the whole drop while it is a drop, the set bevel once it has spread.
fn bevelNow() -> f32 {
	let shape = select(u.markBox, u.edge, u.form < 0.5);
	return max(mix(u.drop, u.bevel * shape, clamp(u.morph, 0.0, 1.0)), 1e-4);
}

// The glass's height, 0 at its edge rising to 1 past the bevel: a quarter round, so the rim is steep.
fn heightAt(g: f32, b: f32) -> f32 {
	let s = clamp(g / b, 0.0, 1.0);
	return sqrt(s * (2.0 - s));
}

// A slow swell over the glass's top, like liquid still settling: a height to add inside the bevel.
fn flowAt(p: vec2f) -> f32 {
	if (u.flow <= 0.0) { return 0.0; }
	let t = u.time;
	return u.flow * 0.05 * (sin(p.x * 17.0 + t * 0.9) * cos(p.y * 13.0 - t * 0.7) + 0.6 * sin((p.x + p.y) * 23.0 - t * 1.3));
}

// The ground: its colour, a faint pool of light about the middle, and the rings the drop sent out.
fn groundAt(p: vec2f) -> vec3f {
	var col = u.ground + (u.light - u.ground) * 0.03 * u.glass * exp(-dot(p, p) * 5.0);
	if (u.hasPhoto > 0.5) {
		// a photo behind the glass, covering the element as CSS 'cover' does, dimmed so the glass reads over it
		let sp = p + u.centre;
		let uv = coverUv(vec2f(sp.x / u.aspect, 1.0 - sp.y), u.cover);
		col = textureSampleBias(photo, photoSampler, clamp(uv, vec2f(0.001), vec2f(0.999)), gBias).rgb * u.dim;
	}
	if (u.ripple > 0.0) {
		let r = length(p);
		for (var k = 0; k < 3; k++) {
			let age = u.ripple - f32(k) * 0.32;
			if (age <= 0.0) { continue; }
			let at = u.drop * 1.1 + age * 0.42;
			let w = 0.004 + age * 0.006;
			let off = (r - at) / w;
			let ring = exp(-off * off);
			col += mix(u.light, u.ink, 0.35) * ring * exp(-age * 1.6) * 0.28 * u.ripples / (1.0 + f32(k));
		}
	}
	return col;
}

// What lies under the glass (and, once it melts, what is left): the ground, the tile's plate, the logo.
fn scene(p: vec2f, plateCover: f32) -> vec3f {
	var col = groundAt(p);
	col = mix(col, u.plate, plateCover * u.glass);
	return mix(col, u.ink, markCover(p, u.markBox * u.scale) * u.markIn);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	// heights from the glass's middle, y up
	let p = vec2f(pos.x, u.res.y - pos.y) / u.res.y - u.centre;
	let px = 1.0 / u.res.y;
	let b = bevelNow();
	let g = glassField(p);

	// The slope of the glass, from its height either side.
	let e = vec2f(px * 1.5, 0.0);
	let hx = heightAt(glassField(p + e.xy), b) - heightAt(glassField(p - e.xy), b);
	let hy = heightAt(glassField(p + e.yx), b) - heightAt(glassField(p - e.yx), b);
	var slope = vec2f(hx, hy) / (2.0 * e.x) * b;
	let inGlass = smoothstep(0.0, b, g);
	slope += vec2f(flowAt(p + e.xy) - flowAt(p - e.xy), flowAt(p + e.yx) - flowAt(p - e.yx)) / (2.0 * e.x) * b * inGlass;
	let h = heightAt(g, b);
	let n = normalize(vec3f(-slope * u.depth * 0.55 * u.glass, 1.0));
	var outward = vec2f(0.0);
	if (length(slope) > 1e-5) { outward = -normalize(slope); }

	let cover = clamp(g / (px * 1.2) + 0.5, 0.0, 1.0);
	let plate = select(0.0, cover, u.form < 0.5);

	// Through the glass: magnified a little, bent at the rim, the colours parting there.
	// (over a photo the bend is stronger, so it visibly bends and magnifies what is behind; the colours part as far as it bends)
	let rim = n.xy * u.depth * mix(0.06, 0.11, u.hasPhoto);
	let lens = p * (1.0 - h * u.magnify * u.glass);
	let split = u.dispersion * mix(0.3, 0.45, u.hasPhoto);
	gBias = 0.0;
	var through = vec3f(
		scene(lens - rim * (1.0 + split), plate).r,
		scene(lens - rim, plate).g,
		scene(lens - rim * (1.0 - split), plate).b,
	);
	if (u.form > 0.5) {
		// The logo made of glass: the ground through it, tinted the logo's colour, deepest where it is thickest.
		if (u.hasPhoto > 0.5) {
			// clear glass over a photo: the photo through it, taking the logo's colour as light does through tinted glass
			// (deeper where it is thicker), lifted, as glass gathers light from the room round it: over a dark part of the
			// photo it still glows a little, never a black hole
			let absorb = pow(max(u.ink, vec3f(0.02)), vec3f((0.35 + 0.9 * h) * u.tint));
			through = through * mix(vec3f(1.0), absorb, u.glass) * (1.0 + 0.3 * u.glass) + mix(u.light, u.ink, 0.35) * 0.07 * u.glass;
		} else {
			let tint = mix(1.0, u.tint * (0.75 + 0.25 * h), u.glass);
			through = mix(through, u.ink * (0.82 + 0.18 * h + 0.12 * (1.0 - u.glass)), tint);
		}
	}

	// What the glass mirrors: the studio, along the bevels as they turn toward it.
	let view = vec3f(0.0, 0.0, -1.0);
	let mirrored = studio(reflect(view, n), u.lightDir, u.light);
	let fres = schlick(n.z, 0.04);
	var col = through * (1.0 - fres * 0.6) + mirrored * (0.25 + fres * 1.6) * u.highlights * u.glass;
	if (u.hasPhoto > 0.5) {
		// the room the glass mirrors on its face too: a soft window of light swept across it from the light's side, and a
		// faint lit inner edge all round, so the glass reads even over the darkest part of the photo
		let across = dot(p, u.lightDir) / max(u.markBox, 1e-4);
		let window = smoothstep(-0.1, 0.45, across) * (1.0 - smoothstep(0.45, 0.75, across));
		col += u.light * window * (0.07 + 0.18 * h) * u.highlights * u.glass;
		col += mix(u.light, u.ink, 0.4) * 0.16 * u.glass * (1.0 - smoothstep(b * 0.05, b * 0.7, g)) * smoothstep(0.0, px * 2.0, g);
	}

	// Thick glass goes dark in a band just inside its rim, where the view inside reflects back off the far wall.
	col *= 1.0 - 0.26 * u.hasPhoto * u.glass * (1.0 - smoothstep(b * 0.2, b * 0.85, g)) * smoothstep(0.0, px * 2.5, g);
	// The lip: a hairline brightest facing the light; light gathered just inside the rim on the far side.
	let facing = dot(outward, u.lightDir);
	let lipAt = g / (px * 1.3);
	let lip = exp(-lipAt * lipAt);
	col += u.light * lip * (0.25 + 0.55 * max(facing, 0.0)) * u.highlights * u.glass;
	let inner = (1.0 - smoothstep(0.0, b * 0.9, g)) * smoothstep(0.0, px * 3.0, g);
	col += mix(u.light, u.ink, 0.5) * inner * max(-facing, 0.0) * 0.32 * u.caustics * u.glass;

	// Outside: the ground, the light the glass focuses onto it on the side away from the light, and a soft bloom.
	gBias = u.soft;
	var outside = scene(p, 0.0);
	// (the logo's own field stops a little way out, so its glow stays closer)
	let reach = select(u.markBox * 0.4, u.edge, u.form < 0.5);
	let near = exp(min(g, 0.0) / (reach * 0.05 + 1e-4));
	outside += mix(u.light, u.ink, 0.6) * near * max(-facing, 0.0) * 0.14 * u.caustics * u.glass;
	outside += mix(u.light, u.ink, 0.5) * exp(min(g, 0.0) / (reach * 0.09 + 1e-4)) * 0.12 * u.bloom * u.glass;
	if (u.shadow > 0.0) {
		// its shadow on what is behind, cast away from the light, and the light the glass focuses into it
		let gs = glassField(p + u.lightDir * reach * 0.07);
		let shade = smoothstep(-reach * 0.05, reach * 0.03, gs);
		outside *= 1.0 - 0.5 * u.shadow * shade * u.glass;
		let gc = glassField(p + u.lightDir * reach * 0.035) / (reach * 0.012 + 1e-4);
		let focus = exp(-gc * gc) * step(g, 0.0);
		outside += mix(u.light, u.ink, 0.45) * focus * 0.35 * u.shadow * u.caustics * u.glass;
	}

	return vec4f(mix(outside, col, cover), 1.0);
}
`;

/**
 * Starts the glass drop on an element: an opaque canvas inside it, filling it.
 *
 * @param {HTMLElement} el The element (its first canvas is drawn into).
 * @param {GlassDropConfig} config The settings.
 * @returns {() => void} Stops it.
 */
export function glassDrop(el, config) {
	const c = { ...DROP_DEFAULTS, ...config };
	const start = frameNow();
	/** The logo drawn for the size there is now. */
	const logo = latest();
	/** The logo's mask and field on the device there is now. */
	let mask = /** @type {import('./texture.js').Bytes | null} */ (null);
	let sdf = /** @type {import('./texture.js').Bytes | null} */ (null);
	/** The backdrop, loaded once whatever happens to the device; null without one, or when it can't be loaded. */
	/** @type {Promise<HTMLImageElement | null> | null} */
	let backdrop = null;
	let photoAspect = 1;
	/** The tile's edge, a share of the element's height, from the last resize. */
	let tile = 0;

	const { stage, stop } = createStage(el, {
		shader: SHADER,
		uniforms: UNIFORMS,
		textures: { mask: 'linear', sdf: 'linear', photo: 'linear' },
		alpha: false,
		async setup({ gpu, set, bind, keep }) {
			set({
				form: c.form === 'mark' ? 1 : 0,
				radius: Math.min(0.5, Math.max(0, c.radius)),
				depth: c.depth,
				dispersion: c.dispersion,
				bevel: c.bevel,
				highlights: c.highlights,
				caustics: c.caustics,
				bloom: c.bloom,
				ripples: c.ripples,
				tint: c.tint,
				ground: parseColor(c.background),
				ink: parseColor(c.color),
				plate: parseColor(c.plate),
				light: parseColor(c.light),
				dim: c.dim,
				soft: Math.max(0, Math.min(5, c.soften)),
				flow: Math.max(0, Math.min(2, c.flow)),
				magnify: c.magnify,
				shadow: Math.max(0, Math.min(2, c.shadow)),
			});
			mask = keep(gpuBytes(gpu, { channels: 1 }));
			sdf = keep(gpuBytes(gpu, { channels: 1 }));
			const image = await (backdrop ??= loadBackdrop(c.backdrop));
			if (image) photoAspect = image.naturalWidth / image.naturalHeight;
			const photo = keep(image ? await gpuImage(gpu, image, { mipmap: true }) : gpuBytes(gpu));
			set({ hasPhoto: !!image });
			bind({ mask: mask.view, sdf: sdf.view, photo: photo.view });
			return logo.drop;
		},
		resize({ set, bind, canvas }) {
			const aspect = canvas.width / canvas.height;
			const layout = dropLayout(c, aspect);
			tile = layout.tile;
			set({ aspect, cover: coverScale(photoAspect, aspect), centre: [layout.centre.x * aspect, 1 - layout.centre.y], edge: tile, markBox: layout.mark });
			logo.take(dropShapes(c, layout, canvas.height), (shapes) => {
				mask?.write(shapes.mask.bytes, shapes.mask.size, shapes.mask.size);
				if (shapes.field) sdf?.write(shapes.field.bytes, shapes.field.size, shapes.field.size);
				if (mask && sdf) bind({ mask: mask.view, sdf: sdf.view });
				if (stage?.still) stage.redraw();
			});
		},
		frame({ set, still }, now) {
			const seconds = (now - start) / 1000;
			const s = dropAt(still ? Infinity : seconds, c);
			set({
				time: seconds,
				drop: s.drop * DROP_SIZE * tile,
				morph: s.morph,
				wobble: s.wobble,
				ripple: s.ripple,
				markIn: s.markIn,
				glass: s.glass,
				scale: s.scale,
				lightDir: dropLight(c, still ? 0 : seconds),
			});
		},
	});
	return stop;
}
