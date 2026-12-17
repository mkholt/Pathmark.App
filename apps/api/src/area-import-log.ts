import { AreaDraftError } from './areas.ts';
import { OsmFetchError } from './osm-source.ts';
import { randomUUID } from 'node:crypto';
import type { AreaImportCode, AreaImportStage } from './diagnostic-registry.ts';
import { logAreaImportEvent } from './operation-log.ts';

export function logAreaImportFailure(
  stage: AreaImportStage,
  source: 'upload' | 'snapshot',
  started: number,
  error: unknown,
  sourceBytes?: number,
  reviewRoadCount?: number,
) {
  const fetchFailure = stage === 'fetch_source' && error instanceof OsmFetchError ? error : null;
  const draftFailure = stage === 'build_draft' && error instanceof AreaDraftError ? error : null;
  const reason: AreaImportCode<AreaImportStage> =
    fetchFailure?.reason ?? draftFailure?.reason ?? `${stage}_failed`;
  // Only pass fields defined here, never exception messages, request data or provider responses.
  logAreaImportEvent(reason, {
    importId: randomUUID(),
    stage,
    source,
    elapsedMs: Math.round(performance.now() - started),
    sourceBytes,
    candidateRoadCount: draftFailure?.candidateRoadCount,
    reviewRoadCount,
  });
}
