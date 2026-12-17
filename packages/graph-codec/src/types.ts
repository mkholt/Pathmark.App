export type Point = readonly [number, number];
export type EndKind = 'junction' | 'dead-end' | 'boundary' | 'context';
// M0 adapter input: projected, pre-clipped physical edges, not display tiles or raw PBF.
export interface ImportInput {
  schemaVersion: 1;
  metricSrid: number;
  source: {
    kind: 'synthetic' | 'osm';
    timestamp: string;
    sha256: string;
    attribution: string;
    license: string;
  };
  boundaryReview: 'synthetic' | 'pending' | 'approved';
  edges: PhysicalEdge[];
}
export interface PhysicalEdge {
  key: string; // immutable upstream provenance, e.g. way-id/source-piece-index
  from: string;
  to: string;
  geometry: Point[];
  required: boolean;
  forwardAllowed: boolean;
  backwardAllowed: boolean;
  startKind: EndKind;
  endKind: EndKind;
}
export interface GraphEdge extends PhysicalEdge {
  id: number;
  lengthM: number;
}
export interface Chunk {
  id: number;
  edgeId: number;
  startM: number;
  endM: number;
  required: boolean;
  terminalAt: 'start' | 'end' | 'both' | null;
}
export interface GraphPackage {
  schemaVersion: 1;
  generatorVersion: 'm0-normalized-edges-v1';
  metricSrid: number;
  source: ImportInput['source'];
  boundaryReview: ImportInput['boundaryReview'];
  chunkLengthM: 15;
  edges: GraphEdge[];
  chunks: Chunk[];
}
export interface Interval {
  edgeId: number;
  startM: number;
  endM: number;
}
