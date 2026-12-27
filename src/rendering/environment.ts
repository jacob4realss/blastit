import { Vector2, Vector3 } from 'three';
import { Rng } from '../utils/rng';

export type WeatherName = 'dry' | 'damp' | 'rain' | 'storm';
export const WEATHERS: Record<WeatherName, { label: string; wet: number; rain: number; mist: number; wind: number; cloud: number }> = {
  dry: { label: 'Dry', wet: 0, rain: 0, mist: 0.07, wind: 1.2, cloud: 0.25 },
  damp: { label: 'Damp', wet: 0.5, rain: 0, mist: 0.24, wind: 1.6, cloud: 0.55 },
  rain: { label: 'Heavy rain', wet: 1, rain: 1, mist: 0.23, wind: 3.6, cloud: 0.9 },
  storm: { label: 'Thunderstorm', wet: 1, rain: 1, mist: 0.26, wind: 5.5, cloud: 1 },
};

/**
 * Weather as every visible thing sees it: one set of uniforms shared by turf, cloth, rain, flags,
 * particles and air, so a gust or a flash reaches all of them in the same frame. The simulation knows
 * nothing of it: a ball flies the same in every weather.
 */
export class Environment {
  name: WeatherName = 'dry';
  readonly u = {
    uTime: { value: 0 },
    uWet: { value: 0 },
    uRain: { value: 0 },
    uMist: { value: 0.07 },
    uCloud: { value: 0.25 },
    /** Horizontal wind, m/s in x and z. */
    uWind: { value: new Vector2(1, 0.2) },
    uFlash: { value: 0 },
    uFlashFrom: { value: new Vector3(0, 60, -120) },
  };
  /** Same wind as a vector for the cloth and chunks that live on the CPU. */
  readonly wind = new Vector3();
  private readonly rng = new Rng(404);
  private gust = 0;
  private gustTo = 0;
  private next = 0;

  set(name: WeatherName): void {
    this.name = name;
    const w = WEATHERS[name];
    this.u.uWet.value = w.wet;
    this.u.uRain.value = w.rain;
    this.u.uMist.value = w.mist;
    this.u.uCloud.value = w.cloud;
  }

  update(time: number, dt: number): void {
    this.u.uTime.value = time;
    if (time > this.next) {
      this.next = time + this.rng.range(1.2, 4.5);
      this.gustTo = this.rng.range(0.35, 1.5);
    }
    this.gust += (this.gustTo - this.gust) * (1 - Math.exp(-1.3 * dt));
    const s = WEATHERS[this.name].wind * this.gust;
    const a = 0.35 + 0.5 * Math.sin(time * 0.11);
    this.u.uWind.value.set(Math.cos(a) * s, Math.sin(a) * s);
    this.wind.set(this.u.uWind.value.x, 0, this.u.uWind.value.y);
  }
}

/** One sky over everything. */
export const environment = new Environment();
