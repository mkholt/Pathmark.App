import type { FeatureCollection, LineString } from 'geojson';
import type { GraphPackage } from '@pathmark/graph-codec/types';
import { metricProjection } from '@pathmark/graph-codec/projection';
export function graphContextLines(graph: GraphPackage): FeatureCollection<LineString> {
  const projection = metricProjection(graph.metricSrid);
  return {
    type: 'FeatureCollection',
    features: graph.edges
      .filter((edge) => !edge.required)
      .map((edge) => ({
        type: 'Feature',
        id: edge.id,
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: edge.geometry.map((point) => projection.inverse([...point])),
        },
      })),
  };
}
