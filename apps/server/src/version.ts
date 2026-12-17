import pkg from "../package.json" with { type: "json" };

/** The published package version (inlined at build time). */
export const VERSION: string = pkg.version;
