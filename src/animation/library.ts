import { Clips } from './clips';

let shared: Clips | null = null;
/** The one motion library everybody moves by. Given its bytes once, by the page or by a test. */
export function useClips(file: ArrayBuffer): Clips {
  return (shared = new Clips(file));
}
export function clips(): Clips {
  if (!shared) throw new Error('Motion library not loaded');
  return shared;
}
