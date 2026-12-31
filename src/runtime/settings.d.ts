/** Fills settings in from an effect's defaults. One given as undefined or null counts as not given. */
export declare function withDefaults<D extends object, C extends object>(defaults: D, config: C): D & C;
