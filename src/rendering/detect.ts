import type { QualityName } from './quality';

export interface Machine {
  /** Name of the graphics chip as the browser gives it, if it does. */
  gpu: string;
  /** Gigabytes, 0 when the browser does not say. */
  memory: number;
  cores: number;
  touch: boolean;
}

const ORDER = ['low', 'medium', 'high', 'ultra'] as const;
export const lower = (q: QualityName): QualityName => ORDER[Math.max(0, ORDER.indexOf(q) - 1)]!;

/** A first guess from what the browser tells. Measured frame times correct it downward while playing. */
export function guessQuality(m: Machine): QualityName {
  const g = m.gpu.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(g)) return 'low';
  if (m.touch) return /apple|adreno.*\b[78]\d\d\b|immortalis|mali-g(7[7-9]|[6-9]1\d)|xclipse/.test(g) || m.memory >= 8 ? 'medium' : 'low';
  if (/rtx|radeon.*(rx|pro) ?[5-9]\d{3}|\barc\b.*[ab]\d{3}|apple m\d+ (pro|max|ultra)/.test(g)) return 'ultra';
  if (/nvidia|geforce|radeon.*rx|apple/.test(g)) return 'high';
  if (/intel|uhd|iris|vega|radeon/.test(g)) return 'medium';
  // Nothing known: a machine with plenty of cores and memory is probably a proper computer.
  return m.cores >= 8 && (m.memory === 0 || m.memory >= 8) ? 'high' : 'medium';
}

/** Asks this browser. Creates a small context of its own and lets it go again. */
export function thisMachine(): Machine {
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl) gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Unknown is a fair answer.
  }
  const n = navigator as Navigator & { deviceMemory?: number };
  return { gpu, memory: n.deviceMemory ?? 0, cores: n.hardwareConcurrency ?? 0, touch: matchMedia('(pointer: coarse)').matches };
}
