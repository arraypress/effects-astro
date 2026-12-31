import type { SignalLinesConfig, WaveBarsConfig } from './waves.js';

export type { SignalLinesConfig, WaveBarsConfig } from './waves.js';

/** Starts signal lines on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function signalLines(el: HTMLElement, config: SignalLinesConfig): () => void;

/** Starts tuning wave bars on an element (its first canvas); without WebGPU the canvas is removed and the element's background stays. Returns a function that stops it. */
export declare function waveBars(el: HTMLElement, config: WaveBarsConfig): () => void;
