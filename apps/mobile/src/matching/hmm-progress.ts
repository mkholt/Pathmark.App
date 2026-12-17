import type { MatcherBundle } from '../../../../packages/graph-codec/src/matcher-bundle.ts';
import {
  validateRollingCheckpoint,
  rollingIdentity,
} from '../../../../packages/offline-matcher/src/rolling.ts';
import type { RollingCheckpoint } from '../../../../packages/offline-matcher/src/rolling.ts';
import type { ReviewedPathCoverage } from '../../../../packages/offline-matcher/src/coverage-relevance.ts';
import type { WalkSnapshot } from './walk-model.ts';
import type { LocalProgress } from './local-progress.ts';
import { emptyMatchDiagnostics } from './diagnostics.ts';
export interface HmmLocalProgress extends LocalProgress {
  policyFingerprint: string;
  matcherProfile: string;
  tailState: string;
  analysisCount: number;
  analysisAbstentions: number;
  continuityLosses: number;
}
export function hmmLocalProgress(
  snapshot: WalkSnapshot<RollingCheckpoint>,
  bundle: MatcherBundle,
  policy: ReviewedPathCoverage,
  tentative: readonly number[] = [],
  validatedIdentity = rollingIdentity(bundle.graph, policy),
): HmmLocalProgress {
  const identity = validatedIdentity;
  let checkpoint: RollingCheckpoint | null = null;
  if (snapshot.checkpoint)
    checkpoint = validateRollingCheckpoint(
      bundle.graph,
      { walkId: snapshot.state.sessionId, ...identity },
      snapshot.checkpoint,
    );
  if (snapshot.state.sessionId && !snapshot.archivedGraph && (!checkpoint || !snapshot.diagnostics))
    throw new Error('HMM local state unavailable');
  const ids = checkpoint?.confirmedChunkIds ?? [],
    required = bundle.graph.chunks.filter((c) => c.required);
  return {
    walkId: snapshot.state.sessionId,
    previousGraph: snapshot.archivedGraph,
    graphFingerprint: bundle.graphFingerprint,
    policyFingerprint: identity.policyFingerprint,
    settingsFingerprint: identity.settingsFingerprint,
    matcherProfile: 'rolling-roadway-hmm-v1',
    confirmedChunkIds: ids,
    tentativeChunkIds:
      checkpoint && !checkpoint.sealed
        ? [...new Set(tentative)].filter(
            (id) => bundle.graph.chunks[id - 1]?.required && !ids.includes(id),
          )
        : [],
    confirmedLengthM: required
      .filter((c) => ids.includes(c.id))
      .reduce((n, c) => n + c.endM - c.startM, 0),
    requiredLengthM: required.reduce((n, c) => n + c.endM - c.startM, 0),
    requiredChunkCount: required.length,
    sealed: checkpoint?.sealed ?? true,
    diagnostics: snapshot.diagnostics ?? emptyMatchDiagnostics(),
    tailState: checkpoint?.tailState ?? 'none',
    analysisCount: checkpoint?.analyses ?? 0,
    analysisAbstentions: checkpoint?.abstentions ?? 0,
    continuityLosses: checkpoint?.continuityLosses ?? 0,
  };
}

/** Cache identity only for validated immutable bundled public data, not every UI refresh. */
export function createHmmProgressReader(bundle: MatcherBundle, policy: ReviewedPathCoverage) {
  const identity = rollingIdentity(bundle.graph, policy);
  return (snapshot: WalkSnapshot<RollingCheckpoint>, tentative: readonly number[] = []) =>
    hmmLocalProgress(snapshot, bundle, policy, tentative, identity);
}
