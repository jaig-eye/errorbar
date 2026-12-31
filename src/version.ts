// Replaced with the package.json version at build time (see scripts/build.mjs and vitest.config.ts).
declare const __VERSION__: string;

export const VERSION: string = __VERSION__;

/** How to run the CLI without installing it, for messages that suggest a next step. */
export const NPX = 'npx github:jaig-eye/evalfence';
