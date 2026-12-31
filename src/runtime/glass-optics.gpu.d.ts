/** WGSL: `studio(dir, lightDir, light)`, the light a mirror facing `dir` sees in a dark studio (a softbox on the light's side, a strip light opposite, a dim fill), and `schlick(cosine, f0)`, Schlick's fresnel. */
export declare const WGSL_STUDIO: string;

/** Loads the photo behind the glass, which looks right without one too: null without an address, or (with a warning) when it can't be loaded. */
export declare function loadBackdrop(src: string | undefined): Promise<HTMLImageElement | null>;
