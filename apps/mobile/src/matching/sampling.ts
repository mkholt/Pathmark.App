/** Controlled next-walk profile. Android treats both interval and distance as request constraints. */
export const WALK_SAMPLING = {
  profile: 'walk-dense-2s-2m-v1',
  timeInterval: 2000,
  distanceInterval: 2,
} as const;
