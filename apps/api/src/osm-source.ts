import type { OsmSource } from './areas.ts';
import type { AreaImportCode } from './diagnostic-registry.ts';

export type OsmBounds = readonly [number, number, number, number];
export type OsmFetcher = (bounds: OsmBounds) => Promise<OsmSource>;
export const maxOsmResponseBytes = 10_000_000;

export function paddedOsmBounds([west, south, east, north]: OsmBounds): OsmBounds {
  const padding = 0.002;
  return [
    Math.max(-180, west - padding),
    Math.max(-80, south - padding),
    Math.min(180, east + padding),
    Math.min(84, north + padding),
  ];
}

export function isRecentOsmData(timestamp: string, now = Date.now()) {
  const age = now - Date.parse(timestamp);
  return age >= -300_000 && age <= 48 * 60 * 60 * 1000;
}

export class OsmFetchError extends Error {
  readonly reason: Exclude<AreaImportCode<'fetch_source'>, 'fetch_source_failed'>;

  constructor(reason: OsmFetchError['reason']) {
    super(reason);
    this.reason = reason;
  }
}
