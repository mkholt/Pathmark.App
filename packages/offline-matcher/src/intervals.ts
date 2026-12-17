import type { Interval } from '../../graph-codec/src/types.ts';
export function unionIntervals(intervals: readonly Interval[]): Interval[] {
  const ordered = intervals
    .map((i) => ({
      edgeId: i.edgeId,
      startM: Math.min(i.startM, i.endM),
      endM: Math.max(i.startM, i.endM),
    }))
    .filter((i) => i.endM - i.startM > 1e-8)
    .sort((a, b) => a.edgeId - b.edgeId || a.startM - b.startM);
  const result: Interval[] = [];
  for (const item of ordered) {
    const tail = result[result.length - 1];
    if (tail && tail.edgeId === item.edgeId && item.startM <= tail.endM + 1e-8)
      tail.endM = Math.max(tail.endM, item.endM);
    else result.push({ ...item });
  }
  return result;
}
export function commonIntervals(alternatives: readonly (readonly Interval[])[]): Interval[] {
  if (!alternatives.length) return [];
  let common = unionIntervals(alternatives[0]);
  for (const alternative of alternatives.slice(1)) {
    const next: Interval[] = [];
    for (const a of common)
      for (const b of unionIntervals(alternative)) {
        if (a.edgeId !== b.edgeId) continue;
        const startM = Math.max(a.startM, b.startM),
          endM = Math.min(a.endM, b.endM);
        if (endM - startM > 1e-8) next.push({ edgeId: a.edgeId, startM, endM });
      }
    common = unionIntervals(next);
  }
  return common;
}
