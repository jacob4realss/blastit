import type { Volumes } from '../audio/audio';
import { defaultControls, type ControlSettings } from '../controls/devices';
import { VIEWS, type View } from '../cameras/broadcast';
import { defaultHelp, type Help } from '../football/human';
import type { ShotTiming } from './config';
import type { WeatherName } from '../rendering/environment';
import type { QualityName } from '../rendering/quality';
import { defaultTouch, type TouchSettings } from '../ui/fieldPad';

export interface HudToggles {
  reticle: boolean;
  accuracy: boolean;
  power: boolean;
  timing: boolean;
  scoreboard: boolean;
  hints: boolean;
}
export interface FieldSettings {
  view: View;
  /** Of the match camera, 1 as designed. */
  zoom: number;
  height: number;
  radar: boolean;
  radarSize: number;
  radarOpacity: number;
  /** Ring over the player the switch button would pick. */
  nextMarker: boolean;
  help: Help;
  /** The picture goes behind the goalkeeper while a person steers one. */
  keeperView: boolean;
  /** Seconds an early press is remembered in a match. */
  buffer: number;
  /** Touch buttons, or a bare picture for a controller and a television. Automatic follows whatever was used last. */
  interface: 'auto' | 'touch' | 'pad';
  touch: TouchSettings;
}
export interface Settings {
  field: FieldSettings;
  /** Automatic picks a level for this device and lowers it if the picture cannot keep up. */
  quality: QualityName | 'auto';
  /** What automatic has settled on here, empty until it has. */
  tuned: QualityName | '';
  dynamicResolution: boolean;
  weather: WeatherName;
  /** Lightning swells softly once instead of flashing twice. */
  reducedFlashing: boolean;
  camera: 'shooter' | 'broadcast';
  assist: number;
  shotTiming: ShotTiming;
  replays: boolean;
  volumes: Volumes;
  hud: HudToggles;
  controls: ControlSettings;
}

const KEY = 'penalty-sim.settings.v1';
export const defaults = (): Settings => ({
  field: { view: 'broadcast', zoom: 1, height: 1, radar: true, radarSize: 1, radarOpacity: 0.7, nextMarker: true, help: defaultHelp(), keeperView: true, buffer: 0.12, interface: 'auto', touch: defaultTouch() },
  quality: 'auto',
  tuned: '',
  dynamicResolution: true,
  weather: 'dry',
  reducedFlashing: !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  camera: 'shooter',
  assist: 0,
  shotTiming: 'ring',
  replays: true,
  volumes: { master: 0.8, crowd: 0.7, effects: 0.9, interface: 0.7 },
  hud: { reticle: true, accuracy: true, power: true, timing: true, scoreboard: true, hints: true },
  controls: defaultControls(),
});

/** Saved values over defaults, so settings from an older version never lose new fields. */
function merge<T>(base: T, saved: unknown): T {
  if (typeof base !== 'object' || base === null) return (typeof saved === typeof base ? saved : base) as T;
  if (typeof saved !== 'object' || saved === null) return base;
  const out = (Array.isArray(base) ? [...base] : { ...base }) as Record<string, unknown>;
  for (const k of Object.keys(out)) out[k] = merge(out[k], (saved as Record<string, unknown>)[k]);
  return out as T;
}

export function loadSettings(): Settings {
  try {
    const s = merge(defaults(), JSON.parse(localStorage.getItem(KEY) ?? 'null'));
    // A camera that no longer exists.
    if (!VIEWS.includes(s.field.view)) s.field.view = 'close';
    return s;
  } catch {
    return defaults();
  }
}
export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private windows may refuse storage; the session still works.
  }
}
