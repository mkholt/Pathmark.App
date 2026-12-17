import { metricProjection } from '@pathmark/graph-codec/projection';
import type { Fix } from '../../../../packages/matcher/src/index.ts';

export interface IncomingFix {
  timestamp: number;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  mocked: boolean;
}
/** Browser/mobile-safe projection of transient input; no importer, Node I/O or diagnostics. */
export function projectFix(fix: IncomingFix, metricSrid = 25832): Fix {
  let x = NaN,
    y = NaN;
  if (
    Number.isFinite(fix.longitude) &&
    Number.isFinite(fix.latitude) &&
    fix.longitude >= -180 &&
    fix.longitude <= 180 &&
    fix.latitude >= -80 &&
    fix.latitude <= 84
  ) {
    [x, y] = metricProjection(metricSrid).forward([fix.longitude, fix.latitude]);
  }
  return { x, y, accuracyM: fix.accuracy ?? NaN, timestampMs: fix.timestamp, mocked: fix.mocked };
}
