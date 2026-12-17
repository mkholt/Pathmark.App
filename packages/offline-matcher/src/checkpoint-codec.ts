import type { GraphPackage } from '../../graph-codec/src/types.ts';
import type { MatcherCheckpoint } from '../../matcher/src/checkpoint.ts';
import { Matcher } from '../../matcher/src/index.ts';
import { validateMatcherCheckpoint } from '../../matcher/src/checkpoint.ts';
import type { RollingCheckpoint, RollingOptions } from './rolling.ts';
import { RollingMatcher, rollingIdentity, validateRollingCheckpoint } from './rolling.ts';
import type { ReviewedPathCoverage } from './coverage-relevance.ts';
export interface CheckpointCodec<
  C extends { sealed: boolean; lastSeenTimestampMs: number | null; walkId: string },
> {
  algorithmVersion: string;
  policyFingerprint?: string;
  settingsFingerprint?: string;
  compatible(value: unknown): boolean;
  empty(walkId: string, sealed: boolean, watermark: number | null): C;
  validate(walkId: string, value: unknown): C;
}
export function legacyCodec(
  graph: GraphPackage,
  graphFingerprint: string,
): CheckpointCodec<MatcherCheckpoint> {
  return {
    algorithmVersion: 'm0-greedy-v1',
    compatible: (value) =>
      !!value &&
      typeof value === 'object' &&
      (value as MatcherCheckpoint).algorithmVersion === 'm0-greedy-v1',
    empty: (walkId, sealed, watermark) => {
      const m = new Matcher(graph, { walkId, graphFingerprint });
      if (sealed) m.stop();
      return { ...m.checkpoint({ walkId, graphFingerprint }), lastSeenTimestampMs: watermark };
    },
    validate: (walkId, value) =>
      validateMatcherCheckpoint(graph, { walkId, graphFingerprint }, value),
  };
}
export function rollingCodec(
  graph: GraphPackage,
  policy: ReviewedPathCoverage,
  options: Partial<RollingOptions> = {},
): CheckpointCodec<RollingCheckpoint> {
  const identity = rollingIdentity(graph, policy, options);
  return {
    algorithmVersion: 'rolling-roadway-hmm-v1',
    policyFingerprint: identity.policyFingerprint,
    settingsFingerprint: identity.settingsFingerprint,
    compatible: (value) =>
      !!value &&
      typeof value === 'object' &&
      (value as RollingCheckpoint).algorithmVersion === 'rolling-roadway-hmm-v1' &&
      (value as RollingCheckpoint).policyFingerprint === identity.policyFingerprint &&
      (value as RollingCheckpoint).settingsFingerprint === identity.settingsFingerprint,
    empty: (walkId, sealed, watermark) => {
      const m = new RollingMatcher(graph, walkId, policy, options);
      if (sealed) m.seal(false);
      return { ...m.checkpoint(), lastSeenTimestampMs: watermark };
    },
    validate: (walkId, value) =>
      validateRollingCheckpoint(
        graph,
        {
          walkId,
          graphFingerprint: identity.graphFingerprint,
          policyFingerprint: identity.policyFingerprint,
          settingsFingerprint: identity.settingsFingerprint,
        },
        value,
      ),
  };
}
