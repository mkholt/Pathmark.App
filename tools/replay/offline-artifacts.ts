import { sliceLine } from '../../packages/graph-codec/src/geometry.ts';
import type { GraphPackage, Interval } from '../../packages/graph-codec/src/types.ts';
import { toWgs84 } from '../import/osm-review.ts';
import type { matchPhoneOffline } from './offline.ts';

type OfflineReport = Awaited<ReturnType<typeof matchPhoneOffline>>;
type MatchResult = OfflineReport['result'];

function intervalGeometry(graph: GraphPackage, interval: Interval) {
  const { edgeId, startM, endM } = interval;
  const edge = graph.edges[edgeId - 1];
  const coordinates = sliceLine(edge.geometry, Math.min(startM, endM), Math.max(startM, endM)).map(
    toWgs84,
  );
  if (endM < startM) {
    coordinates.reverse();
  }
  return { type: 'LineString', coordinates } as const;
}

function featureCollection<T>(features: T[]) {
  return { type: 'FeatureCollection', features } as const;
}

function routeFeatures(graph: GraphPackage, result: MatchResult) {
  const features = [];
  for (const [segmentIndex, segment] of result.segments.entries()) {
    for (const step of segment.steps) {
      for (const interval of step.intervals) {
        features.push({
          type: 'Feature',
          properties: {
            segment: segmentIndex,
            fromFixIndex: step.fromFixIndex,
            toFixIndex: step.toFixIndex,
            edgeId: interval.edgeId,
            movementSupported: step.movementSupported,
            required: graph.edges[interval.edgeId - 1].required,
          },
          geometry: intervalGeometry(graph, interval),
        });
      }
    }
  }
  return featureCollection(features);
}

function avoidingRouteFeatures(graph: GraphPackage, result: MatchResult) {
  const features = [];
  for (const [segmentIndex, segment] of result.segments.entries()) {
    for (const witness of segment.avoidingWitnesses) {
      for (const step of witness.steps) {
        for (const interval of step.intervals) {
          features.push({
            type: 'Feature',
            properties: {
              segment: segmentIndex,
              avoidedChunkId: witness.chunkId,
              avoidanceStatus: witness.status,
              costDelta: witness.costDelta,
              fromFixIndex: step.fromFixIndex,
              toFixIndex: step.toFixIndex,
              edgeId: interval.edgeId,
              required: graph.edges[interval.edgeId - 1].required,
              movementSupported: step.movementSupported,
            },
            geometry: intervalGeometry(graph, interval),
          });
        }
      }
    }
  }
  return featureCollection(features);
}

function coverageFeatures(graph: GraphPackage, result: MatchResult) {
  const relevantChunks = new Set(result.relevanceBestChunkIds);
  const evidenceByChunk = new Map(result.relevancePieceEvidence.map((row) => [row.chunkId, row]));
  const features = [];
  for (const chunk of graph.chunks) {
    if (!relevantChunks.has(chunk.id)) {
      continue;
    }
    const evidence = evidenceByChunk.get(chunk.id);
    if (!evidence) {
      throw new Error('Missing evidence for a relevant chunk');
    }
    const adjacentPathMapped =
      evidence.mappedBestCoveredM > 0 ||
      evidence.relevantLowerBoundCoveredM > evidence.directCoveredM;
    features.push({
      type: 'Feature',
      id: chunk.id,
      properties: {
        chunkId: chunk.id,
        edgeId: chunk.edgeId,
        bestRoute: result.bestRouteChunkIds.includes(chunk.id),
        relevantBestRoute: true,
        motionSupported: result.supportedChunkIds.includes(chunk.id),
        confident: result.confidentChunkIds.includes(chunk.id),
        trajectoryConfident: result.trajectoryConfidentChunkIds.includes(chunk.id),
        relevantTrajectoryConfident: result.relevanceTrajectoryConfidentChunkIds.includes(chunk.id),
        adjacentPathMapped,
      },
      geometry: intervalGeometry(graph, chunk),
    });
  }
  return featureCollection(features);
}

function totalChunkLength(graph: GraphPackage, ids: number[]) {
  let length = 0;
  for (const id of ids) {
    const chunk = graph.chunks[id - 1];
    length = length + chunk.endM - chunk.startM;
  }
  return length;
}

function buildSummary(graph: GraphPackage, report: OfflineReport) {
  const { result } = report;
  return {
    ...report.source,
    segments: result.segments.length,
    breaks: result.breaks,
    bestRoutePieces: result.bestRouteChunkIds.length,
    bestPieceLengthM: totalChunkLength(graph, result.bestRouteChunkIds),
    movementSupportedPieces: result.supportedChunkIds.length,
    supportedPieceLengthM: totalChunkLength(graph, result.supportedChunkIds),
    confidentPieces: result.confidentChunkIds.length,
    confidentPieceLengthM: totalChunkLength(graph, result.confidentChunkIds),
    trajectoryConfidentPieces: result.trajectoryConfidentChunkIds.length,
    trajectoryConfidentPieceLengthM: totalChunkLength(graph, result.trajectoryConfidentChunkIds),
    trajectoryPieceEvidence: result.trajectoryPieceEvidence,
    avoidingWitnessesScope:
      'Direct physical-roadway overlap; these diagnostics do not include adjacent-path roadway equivalence.',
    avoidingWitnesses: result.segments.flatMap((segment) =>
      segment.avoidingWitnesses.map(
        ({ positions: _positions, steps: _steps, ...summary }) => summary,
      ),
    ),
    trajectoryProofBudgetUsed: {
      work: result.segments.reduce((n, s) => n + s.trajectoryConfidence.work, 0),
      atoms: result.segments.reduce((n, s) => n + s.trajectoryConfidence.atoms, 0),
    },
    unresolvedTransitions: result.unresolvedTransitions,
    options: result.options,
    confidenceMeaning: result.confidenceMeaning,
    trajectoryConfidenceMeaning: result.trajectoryConfidenceMeaning,
    coveragePolicy: result.coveragePolicy,
    relevantTrajectoryConfidentPieces: result.relevanceTrajectoryConfidentChunkIds.length,
    relevantTrajectoryPieceLengthM: totalChunkLength(
      graph,
      result.relevanceTrajectoryConfidentChunkIds,
    ),
    relevancePieceEvidence: result.relevancePieceEvidence,
    terminalPolicy: result.terminalPolicy,
  };
}

export function buildOfflineArtifacts(graph: GraphPackage, report: OfflineReport) {
  const { result } = report;
  const summary = buildSummary(graph, report);
  return {
    files: {
      'summary.json': summary,
      'match.json': report,
      'best-route.geojson': routeFeatures(graph, result),
      'coverage.geojson': coverageFeatures(graph, result),
      'avoiding-routes.geojson': avoidingRouteFeatures(graph, result),
    },
    consoleSummary: {
      status: 'private-offline-match-not-live-coverage',
      graphRelinked: summary.graphRelinked,
      observations: summary.matchingObservations,
      segments: summary.segments,
      bestRoutePieces: summary.bestRoutePieces,
      movementSupportedPieces: summary.movementSupportedPieces,
      confidentPieces: summary.confidentPieces,
      trajectoryConfidentPieces: summary.trajectoryConfidentPieces,
      relevantTrajectoryConfidentPieces: summary.relevantTrajectoryConfidentPieces,
      pilotGatePassed: false,
    },
  };
}
