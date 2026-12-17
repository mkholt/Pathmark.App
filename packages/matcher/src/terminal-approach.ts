import { distance, projectCandidates } from '../../graph-codec/src/geometry.ts';
import type { GraphPackage, Point } from '../../graph-codec/src/types.ts';
import type { Fix } from './index.ts';
export const TERMINAL_EVIDENCE_WINDOW_MS = 15000;
export interface TerminalTouch {
  edgeId: number;
  endpoint: 'start' | 'end';
  offsetM: number;
  tangent: Point;
  timestampMs: number;
}
interface Approach {
  edgeId: number;
  endpoint: 'start' | 'end';
  firstDistanceM: number;
  closestDistanceM: number;
  observations: number;
  firstTimestampMs: number;
  lastTimestampMs: number;
}
/** Volatile map-relative approach evidence; neither coordinates nor candidates are serialized. */
export class TerminalApproach {
  private approach: Approach | null = null;
  reset(): void {
    this.approach = null;
  }
  observe(graph: GraphPackage, fix: Fix): TerminalTouch | null {
    if (
      !Number.isFinite(fix.timestampMs) ||
      fix.timestampMs < 0 ||
      !Number.isFinite(fix.x) ||
      !Number.isFinite(fix.y) ||
      fix.mocked ||
      !Number.isFinite(fix.accuracyM) ||
      fix.accuracyM <= 0 ||
      fix.accuracyM > 10
    ) {
      this.reset();
      return null;
    }
    if (this.approach && fix.timestampMs <= this.approach.lastTimestampMs) return null;
    // Far from any terminal: avoid the extra full projection pass during most of a walk.
    if (
      !graph.edges.some(
        (edge) =>
          edge.required &&
          ((edge.startKind === 'dead-end' && distance(edge.geometry[0], [fix.x, fix.y]) <= 15) ||
            (edge.endKind === 'dead-end' &&
              distance(edge.geometry[edge.geometry.length - 1], [fix.x, fix.y]) <= 15)),
      )
    ) {
      this.reset();
      return null;
    }
    const candidates = graph.edges
      .flatMap((edge) =>
        projectCandidates(edge.geometry, [fix.x, fix.y]).map((projection) => ({
          edge,
          ...projection,
        })),
      )
      .sort((a, b) => a.distanceM - b.distanceM || a.edge.id - b.edge.id);
    const radius = Math.min(50, Math.max(2 * fix.accuracyM, 30));
    if (candidates.filter((candidate) => candidate.distanceM <= radius).length > 8) {
      this.reset();
      return null;
    }
    const best = candidates[0];
    if (!best || !best.edge.required) {
      this.reset();
      return null;
    }
    const sigma = Math.max(5, fix.accuracyM),
      other = candidates[1];
    if (other && (other.distanceM ** 2 - best.distanceM ** 2) / sigma ** 2 < 1) {
      this.reset();
      return null;
    }
    const edge = best.edge;
    const endpoints = (['start', 'end'] as const).filter(
      (endpoint) =>
        (endpoint === 'start' ? edge.startKind : edge.endKind) === 'dead-end' &&
        (endpoint === 'start' ? edge.backwardAllowed : edge.forwardAllowed),
    );
    const near = endpoints
      .map((endpoint) => ({
        endpoint,
        radialM: distance(
          endpoint === 'start' ? edge.geometry[0] : edge.geometry[edge.geometry.length - 1],
          [fix.x, fix.y],
        ),
      }))
      .sort((a, b) => a.radialM - b.radialM);
    if (
      !near.length ||
      near[0].radialM > 15 ||
      (near.length > 1 && near[1].radialM - near[0].radialM < 3)
    ) {
      this.reset();
      return null;
    }
    const { endpoint, radialM } = near[0];
    const previous = this.approach;
    if (
      !previous ||
      previous.edgeId !== edge.id ||
      previous.endpoint !== endpoint ||
      fix.timestampMs - previous.firstTimestampMs > TERMINAL_EVIDENCE_WINDOW_MS ||
      radialM > previous.closestDistanceM + 1
    ) {
      this.approach = {
        edgeId: edge.id,
        endpoint,
        firstDistanceM: radialM,
        closestDistanceM: radialM,
        observations: 1,
        firstTimestampMs: fix.timestampMs,
        lastTimestampMs: fix.timestampMs,
      };
      return null;
    }
    previous.lastTimestampMs = fix.timestampMs;
    if (radialM <= previous.closestDistanceM - 0.5) previous.observations++;
    previous.closestDistanceM = Math.min(radialM, previous.closestDistanceM);
    const endpointOffsetM = endpoint === 'start' ? best.offsetM : edge.lengthM - best.offsetM;
    // Tight geometry bounds, not an accuracy-radius snap. A single close point is insufficient.
    if (
      previous.observations < 3 ||
      fix.timestampMs - previous.firstTimestampMs < 2000 ||
      previous.firstDistanceM - radialM < 4 ||
      radialM > Math.min(3, edge.lengthM * 0.2) ||
      endpointOffsetM > Math.min(2, edge.lengthM * 0.1)
    )
      return null;
    this.reset();
    return {
      edgeId: edge.id,
      endpoint,
      offsetM: best.offsetM,
      tangent: best.tangent,
      timestampMs: fix.timestampMs,
    };
  }
}
