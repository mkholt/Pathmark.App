import { sha256Text } from '../../graph-codec/src/sha256.ts';
import { canonicalJson } from '../../graph-codec/src/index.ts';
import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';
import { unionIntervals } from './intervals.ts';
export interface AdjacentPathAssociation {
  id: string;
  pathEdgeKey: string;
  roadwayEdgeKey: string;
  /** Explicit reviewed correspondence; increasing path offsets, monotone road offsets. */
  anchors: { pathOffsetM: number; roadwayOffsetM: number }[];
  basis: string;
}
export interface ReviewedPathCoverage {
  schemaVersion: 1;
  policyId: string;
  graphFingerprint: string;
  reviewedOn: string;
  authority: 'user-reviewed-adjacent-path-roadway-relevance';
  associations: AdjacentPathAssociation[];
}
export interface CoverageRelevance {
  policyId: string;
  policyFingerprint: string;
  associations: ReviewedPathCoverage['associations'];
  map(intervals: readonly Interval[]): Interval[];
  mappedOnly(intervals: readonly Interval[]): Interval[];
}
const digest = (value: unknown) => sha256Text(canonicalJson(value));
/** Runtime-portable reviewed relevance mapping. Never used for route candidate scoring. */
export function coverageRelevance(
  graph: GraphPackage,
  policy?: ReviewedPathCoverage,
): CoverageRelevance {
  if (!policy)
    return {
      policyId: 'direct-roadway-v1',
      policyFingerprint: digest({ policyId: 'direct-roadway-v1' }),
      associations: [],
      map: (i) => unionIntervals(i),
      mappedOnly: () => [],
    };
  if (
    policy.schemaVersion !== 1 ||
    policy.authority !== 'user-reviewed-adjacent-path-roadway-relevance' ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(policy.policyId) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(policy.reviewedOn) ||
    policy.graphFingerprint !== digest(graph) ||
    !Array.isArray(policy.associations) ||
    policy.associations.length > 100
  )
    throw new Error('Coverage relevance policy identity/graph mismatch');
  const ids = new Set<string>();
  const resolved = policy.associations.map((association) => {
    const source = graph.edges.find((e) => e.key === association.pathEdgeKey),
      target = graph.edges.find((e) => e.key === association.roadwayEdgeKey);
    if (
      !/^[A-Za-z0-9_-]{1,100}$/.test(association.id) ||
      ids.has(association.id) ||
      !source ||
      source.required ||
      !target?.required ||
      typeof association.basis !== 'string' ||
      !association.basis.trim() ||
      !Array.isArray(association.anchors) ||
      association.anchors.length < 2 ||
      association.anchors.length > 100
    )
      throw new Error('Invalid reviewed adjacent-path association');
    ids.add(association.id);
    let direction = 0;
    for (let n = 0; n < association.anchors.length; n++) {
      const a = association.anchors[n];
      if (
        !Number.isFinite(a.pathOffsetM) ||
        !Number.isFinite(a.roadwayOffsetM) ||
        a.pathOffsetM < 0 ||
        a.pathOffsetM > source.lengthM ||
        a.roadwayOffsetM < 0 ||
        a.roadwayOffsetM > target.lengthM
      )
        throw new Error('Adjacent-path anchor outside graph edge');
      if (n) {
        const previous = association.anchors[n - 1],
          change = a.roadwayOffsetM - previous.roadwayOffsetM;
        if (
          a.pathOffsetM <= previous.pathOffsetM ||
          change === 0 ||
          (direction && Math.sign(change) !== direction)
        )
          throw new Error('Adjacent-path anchors must be monotone');
        direction = Math.sign(change);
      }
    }
    return { source, target, anchors: association.anchors.map((a) => ({ ...a })) };
  });
  // Prevent accidental broadening: source intervals cannot be mapped to several roadways
  // or through overlapping associations merely because they are nearby.
  for (let a = 0; a < resolved.length; a++)
    for (let b = a + 1; b < resolved.length; b++) {
      const x = resolved[a],
        y = resolved[b];
      if (
        x.source.id === y.source.id &&
        Math.min(x.anchors.at(-1)!.pathOffsetM, y.anchors.at(-1)!.pathOffsetM) -
          Math.max(x.anchors[0].pathOffsetM, y.anchors[0].pathOffsetM) >
          1e-8
      )
        throw new Error('Overlapping source-path coverage associations');
    }
  const mappedOnly = (intervals: readonly Interval[]): Interval[] => {
    const output: Interval[] = [];
    for (const interval of intervals) {
      const low = Math.min(interval.startM, interval.endM),
        high = Math.max(interval.startM, interval.endM);
      for (const link of resolved) {
        if (interval.edgeId !== link.source.id) continue;
        for (let n = 1; n < link.anchors.length; n++) {
          const a = link.anchors[n - 1],
            b = link.anchors[n],
            start = Math.max(low, a.pathOffsetM),
            end = Math.min(high, b.pathOffsetM);
          if (end - start <= 1e-8) continue;
          const project = (offset: number) =>
            a.roadwayOffsetM +
            ((offset - a.pathOffsetM) / (b.pathOffsetM - a.pathOffsetM)) *
              (b.roadwayOffsetM - a.roadwayOffsetM);
          output.push({ edgeId: link.target.id, startM: project(start), endM: project(end) });
        }
      }
    }
    return unionIntervals(output);
  };
  return {
    policyId: policy.policyId,
    policyFingerprint: digest(policy),
    associations: policy.associations.map((a) => ({
      ...a,
      anchors: a.anchors.map((p) => ({ ...p })),
    })),
    mappedOnly,
    map: (i) => unionIntervals([...i, ...mappedOnly(i)]),
  };
}
