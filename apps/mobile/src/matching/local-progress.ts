import type { MatcherBundle } from '../../../../packages/graph-codec/src/matcher-bundle.ts';
import { validateMatcherCheckpoint } from '../../../../packages/matcher/src/checkpoint.ts';
import { emptyMatchDiagnostics, validateMatchDiagnostics } from './diagnostics.ts';
import type { MatchDiagnostics } from './diagnostics.ts';
import type { WalkSnapshot } from './walk-model.ts';
export interface LocalProgress {
  walkId: string;
  previousGraph?: boolean;
  policyFingerprint?: string;
  settingsFingerprint?: string;
  matcherProfile?: string;
  tailState?: string;
  analysisCount?: number;
  analysisAbstentions?: number;
  continuityLosses?: number;
  finalizationFailed?: boolean;
  maxCallbackComputeMs?: number;
  graphFingerprint: string;
  confirmedChunkIds: number[];
  tentativeChunkIds: number[];
  confirmedLengthM: number;
  requiredLengthM: number;
  requiredChunkCount: number;
  sealed: boolean;
  diagnostics: MatchDiagnostics;
}
/** Local display/report read model; no raw positions, account data or shared authority. */
export function localProgress(
  snapshot: WalkSnapshot,
  bundle: MatcherBundle,
  tentative: readonly number[] = [],
): LocalProgress {
  if (
    snapshot.state.sessionId &&
    !snapshot.archivedGraph &&
    (!snapshot.checkpoint || !snapshot.diagnostics)
  )
    throw new Error('Local progress is unavailable, not zero coverage');
  const required = bundle.graph.chunks.filter((chunk) => chunk.required);
  const checkpoint = snapshot.checkpoint
    ? validateMatcherCheckpoint(
        bundle.graph,
        { walkId: snapshot.state.sessionId, graphFingerprint: bundle.graphFingerprint },
        snapshot.checkpoint,
      )
    : null;
  const confirmed = checkpoint?.confirmedChunkIds ?? [];
  const known = new Set(required.map((chunk) => chunk.id));
  const preview =
    checkpoint && !checkpoint.sealed && ['starting', 'tracking'].includes(snapshot.state.phase)
      ? [...new Set(tentative)]
          .filter((id) => known.has(id) && !confirmed.includes(id))
          .sort((a, b) => a - b)
      : [];
  return {
    walkId: snapshot.state.sessionId,
    previousGraph: snapshot.archivedGraph,
    graphFingerprint: bundle.graphFingerprint,
    confirmedChunkIds: [...confirmed],
    tentativeChunkIds: preview,
    confirmedLengthM: required
      .filter((chunk) => confirmed.includes(chunk.id))
      .reduce((sum, chunk) => sum + chunk.endM - chunk.startM, 0),
    requiredLengthM: required.reduce((sum, chunk) => sum + chunk.endM - chunk.startM, 0),
    requiredChunkCount: required.length,
    sealed: checkpoint?.sealed ?? true,
    diagnostics: snapshot.diagnostics
      ? validateMatchDiagnostics(snapshot.diagnostics)
      : emptyMatchDiagnostics(),
  };
}
