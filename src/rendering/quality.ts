export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  pixelRatio: number;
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
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { pixelRatio: 0.75, msaa: 0, shadowMap: 1024, secondShadow: false, grassBlades: 0, grassRadius: 0, crowdDensity: 0.45, ao: false, bloom: false, depthOfField: false },
  medium: { pixelRatio: 1, msaa: 2, shadowMap: 2048, secondShadow: false, grassBlades: 60000, grassRadius: 5, crowdDensity: 0.75, ao: false, bloom: true, depthOfField: false },
  high: { pixelRatio: 1.5, msaa: 4, shadowMap: 2048, secondShadow: true, grassBlades: 150000, grassRadius: 7, crowdDensity: 1, ao: true, bloom: true, depthOfField: true },
  ultra: { pixelRatio: 2, msaa: 4, shadowMap: 4096, secondShadow: true, grassBlades: 320000, grassRadius: 9, crowdDensity: 1, ao: true, bloom: true, depthOfField: true },
};
