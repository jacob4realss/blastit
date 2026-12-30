export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  /** Pixels drawn at most, in millions: a small dense screen stays sharp, a large one affordable. */
  pixels: number;
  msaa: number;
  shadowMap: number;
  /** Second floodlight that also casts a shadow. */
  secondShadow: boolean;
  grassBlades: number;
  grassRadius: number;
  crowdDensity: number;
  ao: boolean;
  bloom: boolean;
  depthOfField: boolean;
  /** Extra blades packed round the point of interest. */
  grassNear: number;
  /** Quads across the visible turf mesh. */
  turfMesh: number;
  turfMap: number;
  /** Height of the mirrored picture for wet ground, 0 for none. */
  reflection: number;
  /** Steps through the air per pixel, 0 for simple light cones. */
  airSteps: number;
  particles: number;
  rain: number;
  /** Turf pieces that can lie about at once. */
  shards: number;
  seats: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { pixels: 0.9, msaa: 0, shadowMap: 1024, secondShadow: false, grassBlades: 0, grassRadius: 0, crowdDensity: 0.45, ao: false, bloom: false, depthOfField: false, grassNear: 0, turfMesh: 80, turfMap: 512, reflection: 0, airSteps: 0, particles: 512, rain: 1200, shards: 40, seats: false },
  medium: { pixels: 1.7, msaa: 2, shadowMap: 2048, secondShadow: false, grassBlades: 70000, grassRadius: 5, crowdDensity: 0.75, ao: false, bloom: true, depthOfField: false, grassNear: 40000, turfMesh: 140, turfMap: 1024, reflection: 256, airSteps: 0, particles: 1536, rain: 3000, shards: 100, seats: true },
  high: { pixels: 3.4, msaa: 4, shadowMap: 2048, secondShadow: true, grassBlades: 180000, grassRadius: 7, crowdDensity: 1, ao: true, bloom: true, depthOfField: true, grassNear: 90000, turfMesh: 200, turfMap: 2048, reflection: 360, airSteps: 14, particles: 3072, rain: 6000, shards: 180, seats: true },
  ultra: { pixels: 6.5, msaa: 4, shadowMap: 4096, secondShadow: true, grassBlades: 320000, grassRadius: 9, crowdDensity: 1, ao: true, bloom: true, depthOfField: true, grassNear: 160000, turfMesh: 260, turfMap: 2048, reflection: 540, airSteps: 22, particles: 4096, rain: 9000, shards: 260, seats: true },
};
