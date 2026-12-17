import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
import { Matcher } from '../../packages/matcher/src/index.ts';
import type { Fix, Reason } from '../../packages/matcher/src/index.ts';
import type { GraphPackage } from '../../packages/graph-codec/src/types.ts';
export interface ReplayTrace {
  schemaVersion: 1;
  name: string;
  kind: 'synthetic' | 'consented-field';
  graphFingerprint: string;
  groundTruthMethod: string;
  fixes: Fix[];
  expectedVisitedChunkIds: number[];
}
export function replay(graph: GraphPackage, trace: ReplayTrace) {
  if (trace.graphFingerprint !== sha256(canonicalJson(graph)))
    throw new Error('Trace belongs to a different graph snapshot');
  if (graph.source.kind === 'synthetic' && trace.kind !== 'synthetic')
    throw new Error('Synthetic graph results cannot be labelled field evidence');
  if (
    trace.schemaVersion !== 1 ||
    !trace.name?.trim() ||
    !['synthetic', 'consented-field'].includes(trace.kind) ||
    !trace.groundTruthMethod?.trim() ||
    !Array.isArray(trace.fixes)
  )
    throw new Error('Invalid trace metadata');
  if (
    !Array.isArray(trace.expectedVisitedChunkIds) ||
    trace.expectedVisitedChunkIds.some(
      (id) => !Number.isSafeInteger(id) || !graph.chunks[id - 1]?.required,
    )
  )
    throw new Error('Ground truth must reference required chunks in this graph');
  const matcher = new Matcher(graph),
    rejections: Partial<Record<Reason, number>> = {};
  for (const fix of trace.fixes) {
    const result = matcher.ingest(fix);
    if (result.rejection) rejections[result.rejection] = (rejections[result.rejection] ?? 0) + 1;
  }
  const confirmed = matcher.stop().confirmedChunkIds,
    expected = new Set(trace.expectedVisitedChunkIds);
  const truePositiveIds = confirmed.filter((id) => expected.has(id)),
    falsePositiveIds = confirmed.filter((id) => !expected.has(id));
  const falseNegativeIds = [...expected]
    .filter((id) => !confirmed.includes(id))
    .sort((a, b) => a - b);
  const requiredCount = graph.chunks.filter((c) => c.required).length;
  return {
    schemaVersion: 1,
    name: trace.name,
    evidenceKind: trace.kind,
    groundTruthMethod: trace.groundTruthMethod,
    matcherVersion: 'm0-junction-observation-v6',
    graphFingerprint: trace.graphFingerprint,
    fixCount: trace.fixes.length,
    confirmedChunkIds: confirmed,
    truePositiveIds,
    falsePositiveIds,
    falseNegativeIds,
    // No predictions / no positive ground truth is undefined, not a misleading perfect score.
    precision: confirmed.length ? truePositiveIds.length / confirmed.length : null,
    recall: expected.size ? truePositiveIds.length / expected.size : null,
    falsePositiveRate:
      requiredCount - expected.size
        ? falsePositiveIds.length / (requiredCount - expected.size)
        : null,
    rejections,
    pilotGatePassed: false,
    warning:
      'Synthetic and initial greedy results cannot decide the field precision or greedy-versus-HMM gate.',
  };
}
