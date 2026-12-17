import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { createOsmReview, OsmReviewError, osmRoadwayIds } from '@pathmark/maps/server';
import {
  BOUNDARY_BUDGET_MESSAGE,
  boundaryVertexCount,
  MAX_BOUNDARY_VERTICES,
} from '@pathmark/maps/boundary';
import { decodeBoundary } from '@pathmark/maps/clipping';
import { areaMetricSrid, metricProjection } from '../../../packages/graph-codec/src/projection.ts';
import { canonicalJson } from '../../../packages/graph-codec/src/index.ts';
import { sha256Text } from '../../../packages/graph-codec/src/sha256.ts';
import { makeMapPacket, type MapPacket } from '../../../packages/maps/src/index.ts';
import type { ReviewedPathCoverage } from '../../../packages/offline-matcher/src/coverage-relevance.ts';
import type { AreaImportCode } from './diagnostic-registry.ts';
export const boundarySchema = z
  .object({
    type: z.literal('Feature'),
    properties: z.record(z.string(), z.unknown()).optional(),
    geometry: z
      .object({
        type: z.literal('Polygon'),
        coordinates: z
          .array(
            z
              .array(
                z.tuple([
                  z.number().finite().min(-180).max(180),
                  z.number().finite().min(-80).max(84),
                ]),
              )
              .min(4)
              .max(MAX_BOUNDARY_VERTICES + 1, BOUNDARY_BUDGET_MESSAGE),
          )
          .min(1)
          .max(Math.floor(MAX_BOUNDARY_VERTICES / 3), BOUNDARY_BUDGET_MESSAGE)
          .refine(
            (rings) => boundaryVertexCount(rings) - rings.length <= MAX_BOUNDARY_VERTICES,
            BOUNDARY_BUDGET_MESSAGE,
          ),
      })
      .strict(),
  })
  .strict();
export type AreaBoundary = z.infer<typeof boundarySchema>;
export interface OsmSource {
  xml: string;
  url: string;
  retrievedAt: string;
  dataAsOf?: string;
}
export interface AreaDraft {
  id: string;
  mapId: string;
  baseGraphId: string | null;
  boundary: AreaBoundary;
  metricSrid: number;
  source: OsmSource;
  roads: {
    id: string;
    name: string;
    highway: string;
    eligible: boolean;
    selected: boolean;
    lengthM: number;
    warning: string | null;
    geometry: { type: 'LineString'; coordinates: (readonly [number, number])[] };
    requiredGeometry?: { type: 'MultiLineString'; coordinates: [number, number][][] };
  }[];
}
export function areaBounds(value: AreaBoundary): [number, number, number, number] {
  const boundary = decodeBoundary(value),
    points = boundary.geometry.coordinates[0];
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const bounds: [number, number, number, number] = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ];
  if (bounds[2] - bounds[0] > 0.5 || bounds[3] - bounds[1] > 0.5)
    throw new Error('Choose a smaller area (maximum half a degree in either direction).');
  const srid = areaMetricSrid((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2),
    projection = metricProjection(srid);
  const metric = points.map((p) => projection.forward([...p]));
  const area =
    Math.abs(
      metric.slice(0, -1).reduce((n, p, i) => {
        const next = metric[i + 1];
        return n + p[0] * next[1] - next[0] * p[1];
      }, 0),
    ) / 2;
  if (area < 100 || area > 50_000_000)
    throw new Error('Area must be between 100 square metres and 50 square kilometres.');
  return bounds;
}
type AreaDraftFailure = Exclude<AreaImportCode<'build_draft'>, 'build_draft_failed'>;

export class AreaDraftError extends Error {
  readonly reason: AreaDraftFailure;
  readonly candidateRoadCount?: number;

  constructor(reason: AreaDraftFailure, candidateRoadCount?: number, cause?: unknown) {
    super(reason, { cause });
    this.reason = reason;
    this.candidateRoadCount = candidateRoadCount;
  }
}

export function prepareAreaDraft(
  mapId: string,
  name: string,
  boundary: AreaBoundary,
  source: OsmSource,
  baseGraphId: string | null,
): AreaDraft {
  const bounds = areaBounds(boundary),
    metricSrid = areaMetricSrid((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2);
  let ids: string[];
  try {
    ids = osmRoadwayIds(source.xml);
  } catch (cause) {
    throw new AreaDraftError(
      cause instanceof OsmReviewError ? cause.reason : 'source_parse_failed',
      undefined,
      cause,
    );
  }
  if (!ids.length || ids.length > 2000)
    throw new AreaDraftError(
      ids.length ? 'too_many_candidate_roads' : 'no_eligible_roads',
      ids.length,
    );
  let result: ReturnType<typeof createOsmReview>;
  try {
    result = createOsmReview(
      source.xml,
      { url: source.url, retrievedAt: source.retrievedAt },
      name,
      boundary,
      { requiredWayIds: ids, roadwayOnly: true },
      metricSrid,
    );
  } catch (cause) {
    throw new AreaDraftError(
      cause instanceof OsmReviewError ? cause.reason : 'graph_build_failed',
      ids.length,
      cause,
    );
  }
  const { review, graph } = result;
  if (
    graph.edges.length > 5000 ||
    graph.chunks.length > 10000 ||
    review.qa.requiredChunkCount > 5000
  )
    throw new AreaDraftError('geometry_limit', ids.length);
  const eligible = new Set(ids);
  const toWgs84 = metricProjection(metricSrid).inverse;
  const requiredLines = new Map<string, [number, number][][]>();
  for (const edge of graph.edges) {
    if (!edge.required) continue;
    const wayId = edge.key.split('/')[0].slice('osm-way:'.length);
    const lines = requiredLines.get(wayId) ?? [];
    lines.push(edge.geometry.map((p) => toWgs84([...p])));
    requiredLines.set(wayId, lines);
  }
  return {
    id: randomUUID(),
    mapId,
    baseGraphId,
    boundary,
    metricSrid,
    source,
    roads: review.roads.features.map((f) => ({
      id: f.properties.osmWayId,
      name: f.properties.name,
      highway: f.properties.highway,
      eligible: eligible.has(f.properties.osmWayId) && f.properties.includedLengthM > 0,
      selected: eligible.has(f.properties.osmWayId) && f.properties.includedLengthM > 0,
      lengthM: f.properties.includedLengthM,
      warning: f.properties.warning,
      requiredGeometry: {
        type: 'MultiLineString' as const,
        coordinates: requiredLines.get(f.properties.osmWayId) ?? [],
      },
      geometry: {
        type: 'LineString' as const,
        coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]]),
      },
    })),
  };
}
export function draftView(draft: AreaDraft) {
  const { source: _source, ...view } = draft;
  return {
    ...view,
    source: {
      retrievedAt: draft.source.retrievedAt,
      ...(draft.source.dataAsOf ? { dataAsOf: draft.source.dataAsOf } : {}),
      attribution: '© OpenStreetMap contributors',
      license: 'ODbL-1.0',
    },
    requiredLengthM: draft.roads.filter((r) => r.selected).reduce((n, r) => n + r.lengthM, 0),
  };
}
export class InvalidRoadwaySelection extends Error {}

export function convertAreaDraft(draft: AreaDraft, name: string, selectedIds: string[]): MapPacket {
  if (
    !selectedIds.length ||
    new Set(selectedIds).size !== selectedIds.length ||
    selectedIds.some((id) => !draft.roads.some((r) => r.id === id && r.eligible))
  )
    throw new InvalidRoadwaySelection(
      'Select at least one eligible roadway; context paths cannot be required.',
    );
  const { review, graph } = createOsmReview(
    draft.source.xml,
    { url: draft.source.url, retrievedAt: draft.source.retrievedAt },
    name,
    draft.boundary,
    { requiredWayIds: selectedIds, roadwayOnly: true },
    draft.metricSrid,
  );
  graph.boundaryReview = 'approved';
  const reviewedOn = new Date().toISOString().slice(0, 10),
    fingerprint = sha256Text(canonicalJson(graph));
  const matcher = {
    schemaVersion: 1 as const,
    status: 'reviewed-local-matcher-not-published' as const,
    graphFingerprint: fingerprint,
    boundarySha256: review.boundarySha256!,
    reviewedOn,
    requiredChunkIds: graph.chunks.filter((c) => c.required).map((c) => c.id),
    graph,
  };
  const policy: ReviewedPathCoverage = {
    schemaVersion: 1,
    policyId: 'direct-roadway-v1',
    graphFingerprint: fingerprint,
    reviewedOn,
    authority: 'user-reviewed-adjacent-path-roadway-relevance',
    associations: [],
  };
  const roadNames = new Map(
    review.roads.features.map(({ properties: { osmWayId, name } }) => [osmWayId, name.trim()]),
  );
  const pieces = review.chunks.features
    .filter((f) => f.properties.required)
    .map((f) => {
      const roadName = roadNames.get(f.properties.osmWayId);
      return {
        type: 'Feature' as const,
        id: f.id,
        properties: {
          chunkId: f.id,
          edgeId: f.properties.edgeId,
          osmWayId: f.properties.osmWayId,
          ...(roadName && roadName !== '(unnamed)' ? { roadName } : {}),
          lengthM: f.properties.lengthM,
          terminalAt: f.properties.terminalAt as 'start' | 'end' | 'both' | null,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]]),
        },
      };
    });
  const points = pieces.flatMap((f) => f.geometry.coordinates),
    xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const overlay = {
    schemaVersion: 1 as const,
    status: 'reviewed-geometry-not-published' as const,
    name,
    reviewedOn,
    source: {
      attribution: review.source.attribution,
      license: review.source.license,
      sha256: review.source.sha256,
      retrievedAt: review.source.retrievedAt,
    },
    graphFingerprint: fingerprint,
    boundarySha256: matcher.boundarySha256,
    requiredChunkCount: pieces.length,
    requiredLengthM: review.qa.requiredLengthM,
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [
      number,
      number,
      number,
      number,
    ],
    pieces: { type: 'FeatureCollection' as const, features: pieces },
    boundary: {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: { reviewStatus: 'draft' },
          geometry: {
            type: 'Polygon' as const,
            coordinates: review.boundary!.geometry.coordinates.map((ring) =>
              ring.map((p) => [p[0], p[1]]),
            ),
          },
        },
      ],
    },
  };
  return makeMapPacket(randomUUID(), name, matcher, policy, overlay);
}
