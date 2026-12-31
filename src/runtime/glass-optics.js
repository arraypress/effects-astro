/**
 * @module @arraypress/effects-astro/glass-optics
 *
 * The optics the glass logos share (GlassDrop, GlassStack, GlassPlates): a
 * small studio for glass to mirror, and how much a surface mirrors at an
 * angle. Glass looks real when it reflects a room, not when it carries
 * highlight spots, so the bevels pick up a softbox and a strip light as they
 * turn toward them, and a flat face facing the viewer picks up almost nothing.
 * And the photo that can lie behind them.
 */

import { loadImage } from './image.js';

/**
 * A light angle as the shaders take it: a unit vector on the screen, y up.
 *
 * @param {number} degrees Where the light comes from, 0 right, 90 top.
 * @returns {[number, number]} Its direction.
 */
export function lightVector(degrees) {
	const a = (degrees * Math.PI) / 180;
	return [Math.cos(a), Math.sin(a)];
}

/**
 * WGSL: `studio(dir: vec3f, lightDir: vec2f, light: vec3f) -> vec3f`, the
 * light a mirror facing `dir` sees in a dark studio (`dir` points out of the
 * surface; +z is toward the viewer): a broad softbox up toward `lightDir`
 * (a unit vector on the screen, the side the light comes from), a thin
 * strip light opposite it, and a dim fill everywhere. And
 * `schlick(cosine: f32, f0: f32) -> f32`, Schlick's fresnel: how much of
 * the light a surface mirrors when seen at that angle (`f0` head on).
 */
export const WGSL_STUDIO = `
fn studio(dir: vec3f, lightDir: vec2f, light: vec3f) -> vec3f {
	let d = normalize(dir);
	// The softbox: large, high on the light's side, so a face looking straight back sees only its edge.
	let key = normalize(vec3f(lightDir * 0.78, 0.62));
	let box = smoothstep(0.78, 0.93, dot(d, key));
	// The strip: a long, thin light low on the other side, for a rim on the shadowed bevels.
	let across = normalize(vec3f(-lightDir.y, lightDir.x, 0.0));
	let back = normalize(vec3f(-lightDir * 0.9, 0.42));
	let strip = smoothstep(0.86, 0.97, dot(d, back)) * (1.0 - smoothstep(0.2, 0.55, abs(dot(d, across))));
	// The room: a little light everywhere, more from above the horizon of the light's side.
	let fill = 0.035 + 0.05 * clamp(dot(d.xy, lightDir) * 0.5 + 0.5, 0.0, 1.0);
	return light * (box + strip * 0.45 + fill);
}
fn schlick(cosine: f32, f0: f32) -> f32 {
	let m = clamp(1.0 - cosine, 0.0, 1.0);
	return f0 + (1.0 - f0) * m * m * m * m * m;
}
`;

/**
 * Loads the photo behind the glass, which looks right without one too.
 *
 * @param {string | undefined} src Its address (same origin), if there is one.
 * @returns {Promise<HTMLImageElement | null>} It, or null without one, or (with a warning) when it can't be loaded.
 */
export async function loadBackdrop(src) {
	if (!src) return null;
	try {
		return await loadImage(src);
	} catch (error) {
		console.warn('[effects-astro]', error);
		return null;
	}
}
