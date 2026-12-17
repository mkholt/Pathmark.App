import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';
import type { Position, Route } from '../../matcher/src/routes.ts';
export interface RoutingResult {
  route: Route | null;
  tiedRoute: Route | null;
  tiedRoutes: Route[];
  exhausted: boolean;
}
interface Arc {
  to: string;
  lengthM: number;
  interval: Interval;
}
interface Path {
  node: string;
  lengthM: number;
  intervals: Interval[];
  nodes: string[];
}
/** Offline metric shortest-path routing. Only shared source node IDs create connectivity. */
export class OfflineRouter {
  private graph: GraphPackage;
  private adjacency = new Map<string, Arc[]>();
  private cache = new Map<string, { paths: Path[]; exhausted: boolean }>();
  private budget: number;
  constructor(graph: GraphPackage, budget = 4096) {
    this.graph = graph;
    this.budget = budget;
    for (const edge of graph.edges) {
      const add = (from: string, to: string, startM: number, endM: number) => {
        const list = this.adjacency.get(from) ?? [];
        list.push({ to, lengthM: edge.lengthM, interval: { edgeId: edge.id, startM, endM } });
        this.adjacency.set(from, list);
      };
      if (edge.forwardAllowed) add(edge.from, edge.to, 0, edge.lengthM);
      if (edge.backwardAllowed) add(edge.to, edge.from, edge.lengthM, 0);
    }
    for (const list of this.adjacency.values())
      list.sort((a, b) => a.interval.edgeId - b.interval.edgeId || a.to.localeCompare(b.to));
  }
  private paths(from: string, to: string, excluded: readonly number[]) {
    const key = JSON.stringify([from, to, ...excluded]);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const queue: Path[] = [{ node: from, lengthM: 0, intervals: [], nodes: [from] }];
    const best = new Map<string, number>(),
      signatures = new Map<string, Set<string>>();
    const paths: Path[] = [];
    let work = 0,
      exhausted = false;
    while (queue.length) {
      queue.sort((a, b) => b.lengthM - a.lengthM);
      const current = queue.pop()!;
      if (paths.length && current.lengthM > paths[0].lengthM + 1e-7) break;
      if (++work > this.budget) {
        exhausted = true;
        break;
      }
      const previous = best.get(current.node);
      if (previous !== undefined && current.lengthM > previous + 1e-7) continue;
      if (previous === undefined) best.set(current.node, current.lengthM);
      const signature = JSON.stringify(current.intervals.map((i) => [i.edgeId, i.startM, i.endM]));
      const seen = signatures.get(current.node) ?? new Set<string>();
      if (seen.has(signature)) continue;
      // Equal shortest paths must all be represented; saturation is abstention,
      // not permission to ignore an unvisited alternative branch.
      if (seen.size >= 16) {
        exhausted = true;
        break;
      }
      seen.add(signature);
      signatures.set(current.node, seen);
      if (current.node === to) {
        paths.push(current);
        if (paths.length > 16) {
          exhausted = true;
          break;
        }
        continue;
      }
      for (const arc of this.adjacency.get(current.node) ?? []) {
        if (excluded.includes(arc.interval.edgeId) || current.nodes.includes(arc.to)) continue;
        queue.push({
          node: arc.to,
          lengthM: current.lengthM + arc.lengthM,
          intervals: [...current.intervals, { ...arc.interval }],
          nodes: [...current.nodes, arc.to],
        });
      }
    }
    const result = { paths: exhausted ? [] : paths, exhausted };
    // Bounded optimization only; a cache eviction never changes topology/results.
    if (this.cache.size >= 20000) this.cache.clear();
    this.cache.set(key, result);
    return result;
  }
  between(a: Position, b: Position, maximumM: number): RoutingResult {
    const first = this.graph.edges[a.edgeId - 1],
      last = this.graph.edges[b.edgeId - 1];
    if (!first || !last) throw new Error('Unknown routing edge');
    const choices: Route[] = [];
    if (
      a.edgeId === b.edgeId &&
      (b.offsetM >= a.offsetM ? first.forwardAllowed : first.backwardAllowed)
    )
      choices.push({
        lengthM: Math.abs(b.offsetM - a.offsetM),
        intervals: [{ edgeId: a.edgeId, startM: a.offsetM, endM: b.offsetM }],
      });
    const exits = [
      {
        node: first.from,
        lengthM: a.offsetM,
        allowed: first.backwardAllowed,
        interval: { edgeId: first.id, startM: a.offsetM, endM: 0 },
      },
      {
        node: first.to,
        lengthM: first.lengthM - a.offsetM,
        allowed: first.forwardAllowed,
        interval: { edgeId: first.id, startM: a.offsetM, endM: first.lengthM },
      },
    ];
    const entries = [
      {
        node: last.from,
        lengthM: b.offsetM,
        allowed: last.forwardAllowed,
        interval: { edgeId: last.id, startM: 0, endM: b.offsetM },
      },
      {
        node: last.to,
        lengthM: last.lengthM - b.offsetM,
        allowed: last.backwardAllowed,
        interval: { edgeId: last.id, startM: last.lengthM, endM: b.offsetM },
      },
    ];
    for (const exit of exits)
      for (const entry of entries) {
        if (!exit.allowed || !entry.allowed || exit.lengthM + entry.lengthM > maximumM) continue;
        // A same-edge endpoint out/back is not observed travel; preserve external loops only.
        if (a.edgeId === b.edgeId && exit.node === entry.node) continue;
        const found = this.paths(exit.node, entry.node, [first.id, last.id]);
        if (found.exhausted)
          return { route: null, tiedRoute: null, tiedRoutes: [], exhausted: true };
        for (const path of found.paths) {
          const lengthM = exit.lengthM + path.lengthM + entry.lengthM;
          if (lengthM <= maximumM)
            choices.push({
              lengthM,
              intervals: [exit.interval, ...path.intervals, entry.interval],
            });
        }
      }
    const unique = new Map<string, Route>();
    for (const route of choices) {
      route.intervals = route.intervals.filter((i) => Math.abs(i.endM - i.startM) > 1e-8);
      const key = JSON.stringify(
        route.intervals.map((i) => [
          i.edgeId,
          Math.round(i.startM * 1e7),
          Math.round(i.endM * 1e7),
        ]),
      );
      if (route.lengthM <= maximumM && !unique.has(key)) unique.set(key, route);
    }
    const routes = [...unique.values()].sort(
      (a, b) =>
        a.lengthM - b.lengthM ||
        JSON.stringify(a.intervals).localeCompare(JSON.stringify(b.intervals)),
    );
    const tiedRoutes = routes
      .slice(1)
      .filter((route) => Math.abs(route.lengthM - routes[0].lengthM) <= 1e-7);
    return {
      route: routes[0] ?? null,
      tiedRoute: tiedRoutes[0] ?? null,
      tiedRoutes,
      exhausted: false,
    };
  }
}
