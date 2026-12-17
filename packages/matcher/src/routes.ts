import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';
export interface Position {
  edgeId: number;
  offsetM: number;
}
export interface Route {
  lengthM: number;
  intervals: Interval[];
}
// M0 bounded exhaustive simple-node search. No geometric-crossing connectivity.
// If the budget is exhausted, discard ALL routes rather than selecting a partial winner.
export function routesBetween(
  graph: GraphPackage,
  a: Position,
  b: Position,
  limitM: number,
  budget = 512,
): { routes: Route[]; exhausted: boolean } {
  const first = graph.edges[a.edgeId - 1],
    last = graph.edges[b.edgeId - 1];
  const routes: Route[] = [];
  const interval = (edgeId: number, startM: number, endM: number) => ({ edgeId, startM, endM });
  if (
    a.edgeId === b.edgeId &&
    (b.offsetM >= a.offsetM ? first.forwardAllowed : first.backwardAllowed)
  )
    routes.push({
      lengthM: Math.abs(b.offsetM - a.offsetM),
      intervals: [interval(a.edgeId, a.offsetM, b.offsetM)],
    });
  type State = { node: string; lengthM: number; intervals: Interval[]; seen: Set<string> };
  const queue: State[] = [];
  if (first.backwardAllowed)
    queue.push({
      node: first.from,
      lengthM: a.offsetM,
      intervals: [interval(first.id, a.offsetM, 0)],
      seen: new Set([first.from]),
    });
  if (first.forwardAllowed)
    queue.push({
      node: first.to,
      lengthM: first.lengthM - a.offsetM,
      intervals: [interval(first.id, a.offsetM, first.lengthM)],
      seen: new Set([first.to]),
    });
  let expansions = 0;
  while (queue.length) {
    if (++expansions > budget) return { routes: [], exhausted: true };
    const state = queue.shift()!;
    if (state.lengthM > limitM) continue;
    for (const [node, allowed, offset] of [
      [last.from, last.forwardAllowed, 0],
      [last.to, last.backwardAllowed, last.lengthM],
    ] as [string, boolean, number][]) {
      const lengthM = state.lengthM + Math.abs(b.offsetM - offset);
      if (state.node === node && allowed && lengthM <= limitM)
        routes.push({
          lengthM,
          intervals: [...state.intervals, interval(last.id, offset, b.offsetM)],
        });
    }
    for (const edge of graph.edges) {
      if (edge.id === first.id || edge.id === last.id) continue;
      const forward = state.node === edge.from && edge.forwardAllowed;
      const backward = state.node === edge.to && edge.backwardAllowed;
      if (!forward && !backward) continue;
      const next = forward ? edge.to : edge.from,
        lengthM = state.lengthM + edge.lengthM;
      if (state.seen.has(next) || lengthM > limitM) continue;
      queue.push({
        node: next,
        lengthM,
        intervals: [
          ...state.intervals,
          interval(edge.id, forward ? 0 : edge.lengthM, forward ? edge.lengthM : 0),
        ],
        seen: new Set([...state.seen, next]),
      });
    }
  }
  // Collapse endpoint zero-length duplicates, not distinct edge routes.
  const unique = new Map<string, Route>();
  for (const route of routes.filter((r) => r.lengthM <= limitM)) {
    route.intervals = route.intervals.filter((i) => Math.abs(i.endM - i.startM) > 1e-8);
    // Projection round-trips can put a physical endpoint nanometres above zero.
    // Canonicalize only the dedup key at the existing zero-interval tolerance;
    // retain actual offsets for confirmation and keep different edge routes distinct.
    const key = JSON.stringify(
      route.intervals.map((item) => ({
        edgeId: item.edgeId,
        startM: Math.round(item.startM * 1e8) / 1e8,
        endM: Math.round(item.endM * 1e8) / 1e8,
      })),
    );
    if (!unique.has(key)) unique.set(key, route);
  }
  return { routes: [...unique.values()].sort((x, y) => x.lengthM - y.lengthM), exhausted: false };
}
