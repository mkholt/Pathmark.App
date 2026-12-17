import type { MatchDiagnostics } from './diagnostics.ts';
import type { MatcherCheckpoint } from '../../../../packages/matcher/src/index.ts';
import type { StateStore, TrackingState } from '../tracking-model.ts';
export interface WalkSnapshot<C = MatcherCheckpoint> {
  revision: number;
  archivedGraph?: boolean;
  state: TrackingState;
  checkpoint: C | null;
  diagnostics: MatchDiagnostics | null;
}
export interface WalkStore<C = MatcherCheckpoint> extends StateStore {
  readWalk(): Promise<WalkSnapshot<C>>;
  commitBatch(
    before: WalkSnapshot<C>,
    state: TrackingState,
    checkpoint: C,
    diagnostics: MatchDiagnostics,
  ): Promise<boolean>;
}
