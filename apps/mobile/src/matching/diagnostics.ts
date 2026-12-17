import { canonicalJson } from '../../../../packages/graph-codec/src/index.ts';
import type { Reason } from '../../../../packages/matcher/src/index.ts';
export const MATCH_REASONS: readonly Reason[] = [
  'poor-accuracy',
  'stale',
  'gap',
  'no-candidate',
  'ambiguous',
  'impossible-transition',
  'stationary',
  'search-budget',
  'mocked',
  'invalid-fix',
];
export interface MatchDiagnostics {
  schemaVersion: 1;
  processedFixCount: number;
  samplingGapCount: number;
  longestSamplingGapMs: number;
  stateRestoreCount: number;
  commitConflictCount: number;
  lastRejection: Reason | null;
  rejectionCounts: Record<Reason, number>;
}
export function emptyMatchDiagnostics(): MatchDiagnostics {
  return {
    schemaVersion: 1,
    processedFixCount: 0,
    samplingGapCount: 0,
    longestSamplingGapMs: 0,
    stateRestoreCount: 0,
    commitConflictCount: 0,
    lastRejection: null,
    rejectionCounts: Object.fromEntries(MATCH_REASONS.map((reason) => [reason, 0])) as Record<
      Reason,
      number
    >,
  };
}
export function validateMatchDiagnostics(value: unknown): MatchDiagnostics {
  if (!value || typeof value !== 'object') throw new Error('Missing matcher diagnostics');
  const data = value as MatchDiagnostics;
  if (
    data.schemaVersion !== 1 ||
    !data.rejectionCounts ||
    (data.lastRejection !== null && !MATCH_REASONS.includes(data.lastRejection))
  )
    throw new Error('Invalid matcher diagnostics');
  const result = emptyMatchDiagnostics();
  for (const key of [
    'processedFixCount',
    'samplingGapCount',
    'longestSamplingGapMs',
    'stateRestoreCount',
    'commitConflictCount',
  ] as const) {
    if (!Number.isSafeInteger(data[key]) || data[key] < 0)
      throw new Error('Invalid diagnostic counter');
    result[key] = data[key];
  }
  result.lastRejection = data.lastRejection;
  for (const reason of MATCH_REASONS) {
    const count = data.rejectionCounts[reason];
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid rejection counter');
    result.rejectionCounts[reason] = count;
  }
  if (
    Object.values(result.rejectionCounts).reduce((sum, count) => sum + count, 0) >
      result.processedFixCount ||
    result.samplingGapCount > result.processedFixCount ||
    (result.samplingGapCount === 0
      ? result.longestSamplingGapMs !== 0
      : result.longestSamplingGapMs <= 30000) ||
    canonicalJson(data) !== canonicalJson(result)
  )
    throw new Error('Noncanonical matcher diagnostics');
  return result;
}
