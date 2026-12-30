/** Set only by the single-file build, which carries every character file inside the page. */
const inlined = (globalThis as { __ASSETS?: Record<string, string> }).__ASSETS;

export const assetUrl = (file: string): string => inlined?.[file] ?? `${import.meta.env.BASE_URL}assets/characters/${file}`;
export const motionUrl = (): string => inlined?.['clips.glb'] ?? `${import.meta.env.BASE_URL}assets/motion/clips.glb`;
