/**
 * @module @arraypress/effects-astro/export/video
 *
 * Frames to a video file in the browser: each frame drawn onto a canvas
 * by the caller, encoded with WebCodecs and muxed by mediabunny (an
 * optional peer dependency, loaded only when a recording starts). MP4
 * (H.264) where the browser can encode it, else WebM (VP9, VP8 or AV1).
 * Frames are added one at a time with exact timestamps, so a slow frame
 * never stutters the result.
 */

/**
 * @typedef {object} VideoOptions
 * @property {number} width Pixels (made even: H.264 wants it).
 * @property {number} height Pixels (made even).
 * @property {number} [fps] Frames a second. Default 30.
 * @property {number} duration Seconds.
 * @property {(t: number, canvas: HTMLCanvasElement) => Promise<void> | void} draw Draws the frame at `t` seconds onto the canvas.
 * @property {(done: number) => void} [progress] Called after each frame with the share done, 0–1.
 * @property {AbortSignal} [signal] Stops the recording when it aborts.
 */

/** @typedef {{ blob: Blob, ext: 'mp4' | 'webm', type: string }} Video A finished video: the file, its extension and its media type. */

/**
 * Whether this browser can encode video at all (WebCodecs).
 *
 * @returns {boolean} Whether it can.
 */
export const canRecord = () => typeof window !== 'undefined' && 'VideoEncoder' in window;

/**
 * A size made even, as H.264 wants it (an odd side loses its last pixel).
 *
 * @param {number} width Pixels.
 * @param {number} height Pixels.
 * @returns {{ width: number, height: number }} The even size.
 */
export const evenSize = (width, height) => ({ width: width - (width % 2), height: height - (height % 2) });

/**
 * The first container and codec this browser can encode at a size: MP4
 * with H.264, else WebM with VP9, VP8 or AV1.
 *
 * @param {any} mb The mediabunny module (or anything with its `getFirstEncodableVideoCodec`, `Mp4OutputFormat` and `WebMOutputFormat`).
 * @param {{ width: number, height: number }} size The video's size.
 * @returns {Promise<{ codec: string, format: any }>} The codec and an output format for it.
 * @throws {Error} When the browser can encode none of them.
 */
export async function pickFormat(mb, size) {
	const avc = await mb.getFirstEncodableVideoCodec(['avc'], size);
	if (avc) return { codec: avc, format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) };
	const web = await mb.getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], size);
	if (web) return { codec: web, format: new mb.WebMOutputFormat() };
	throw new Error('export: this browser cannot encode video');
}

/**
 * Steps through a recording's frames in order, one at a time, each at its
 * exact time; stops with an `AbortError` as soon as the signal aborts.
 *
 * @param {{ frames: number, fps: number, signal?: AbortSignal, progress?: (done: number) => void }} o How many frames, at what rate, a signal to stop at, and what to tell after each.
 * @param {(t: number, dt: number) => Promise<void>} frame Makes the frame at `t` seconds, `dt` long.
 * @returns {Promise<void>} Once every frame is made.
 */
export async function eachFrame({ frames, fps, signal, progress }, frame) {
	for (let i = 0; i < frames; i++) {
		if (signal?.aborted) throw new DOMException('Recording stopped', 'AbortError');
		await frame(i / fps, 1 / fps);
		progress?.((i + 1) / frames);
	}
}

/** Seconds from one whole frame (a keyframe) to the next. */
const KEY_EVERY = 2;
/** The frames tried first, to see how heavy the video would be. */
const TRIAL = 12;
/** The most a video may weigh, in bits a pixel a frame: 12 Mbps for a 4:5 post, 1080 px wide at 30 frames a second. */
const CEILING = 0.275;

/**
 * The bitrate a video would come to if it went on as its first frames did: a whole frame every `KEY_EVERY` seconds and
 * the changes between, which are far smaller.
 *
 * @param {{ type: string, byteLength: number }[]} packets The first frames, encoded: a `key` and the `delta`s after it.
 * @param {number} fps Frames a second.
 * @returns {number} Bits a second.
 */
export function rateOf(packets, fps) {
	const mean = (/** @type {{ byteLength: number }[]} */ list) => list.reduce((sum, p) => sum + p.byteLength, 0) / (list.length || 1);
	const run = Math.max(1, Math.round(KEY_EVERY * fps));
	return ((mean(packets.filter((p) => p.type === 'key')) + (run - 1) * mean(packets.filter((p) => p.type !== 'key'))) * 8 * fps) / run;
}

/**
 * The most a video may weigh at a size, whatever is in it.
 *
 * @param {{ width: number, height: number }} size Its size.
 * @param {number} fps Frames a second.
 * @returns {number} Bits a second.
 */
export const ceilingOf = ({ width, height }, fps) => Math.round(width * height * fps * CEILING);

/**
 * Records a video, frame by frame.
 *
 * It is encoded at one quality, so a calm picture makes a small file. Fine moving lines would make a huge one (80 MB for 12
 * seconds of a wire net) and look no better for it, so the first frames are encoded once on their own: where they are
 * heading over the ceiling, the video is held to it instead.
 *
 * @param {VideoOptions} o Its size, rate and length, and how to draw a frame.
 * @returns {Promise<Video>} The video.
 * @throws {Error} When the browser cannot encode video, or (an `AbortError`) when it was stopped.
 */
export async function record(o) {
	const mb = await import('mediabunny');
	const { Output, BufferTarget, CanvasSource, QUALITY_HIGH } = mb;
	const fps = o.fps ?? 30;
	const size = evenSize(o.width, o.height);
	const { codec, format } = await pickFormat(mb, size);
	const canvas = document.createElement('canvas');
	canvas.width = size.width;
	canvas.height = size.height;
	const ceiling = ceilingOf(size, fps);
	/** What is being written now: the trial, then the video. @type {any} */
	let output;
	/** Starts writing what the canvas shows, at a quality or a bitrate. */
	const begin = async (/** @type {any} */ bitrate, /** @type {(packet: any) => void} */ onEncodedPacket = () => {}) => {
		const target = new BufferTarget();
		output = new Output({ format, target });
		const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: KEY_EVERY, onEncodedPacket });
		output.addVideoTrack(source, { frameRate: fps });
		await output.start();
		return { target, source };
	};
	const frames = Math.round(o.duration * fps);
	/** The trial's frames, kept: what draws them may not be able to go back. @type {ImageBitmap[]} */
	const kept = [];
	/** @type {{ type: string, byteLength: number }[]} */
	const packets = [];
	let { target, source } = await begin(QUALITY_HIGH, (p) => packets.push({ type: p.type, byteLength: p.byteLength }));
	try {
		await eachFrame({ frames, fps, signal: o.signal, progress: o.progress }, async (t, dt) => {
			await o.draw(t, canvas);
			await source.add(t, dt);
			if (kept.length === TRIAL || frames <= TRIAL) return;
			kept.push(await createImageBitmap(canvas));
			if (kept.length < TRIAL) return;
			await output.finalize();
			({ target, source } = await begin(rateOf(packets, fps) > ceiling ? ceiling : QUALITY_HIGH));
			const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
			ctx.reset();
			for (const [i, frame] of kept.entries()) {
				ctx.clearRect(0, 0, size.width, size.height);
				ctx.drawImage(frame, 0, 0);
				await source.add(i / fps, dt);
			}
		});
		await output.finalize();
	} catch (e) {
		await output.cancel().catch(() => {});
		throw e;
	} finally {
		for (const frame of kept) frame.close();
	}
	return { blob: new Blob([/** @type {ArrayBuffer} */ (target.buffer)], { type: format.mimeType }), ext: format.fileExtension.slice(1), type: format.mimeType };
}
