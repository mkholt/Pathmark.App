import { readFile, writeFile } from 'node:fs/promises';
import { buildGraph, canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
const directory = new URL('../../tests/fixtures/', import.meta.url);
const graph = buildGraph(
  JSON.parse(await readFile(new URL('synthetic.graph-input.json', directory), 'utf8')),
);
const graphFingerprint = sha256(canonicalJson(graph));
// Ground truth is authored independently of matching, tied to fixed graph IDs.
const traces = [
  {
    name: 'main-road-90m',
    fixes: Array.from({ length: 7 }, (_, n) => ({
      x: 600000 + n * 15,
      y: 6250000,
      accuracyM: 5,
      timestampMs: n * 5000,
    })),
    expectedVisitedChunkIds: [4, 5, 6, 7, 8, 9],
    groundTruthMethod:
      'Hand-authored straight 90 m traversal on main edge. Parallel and context roads explicitly unvisited.',
  },
  {
    name: 'parallel-road-ambiguity',
    fixes: Array.from({ length: 7 }, (_, n) => ({
      x: 600000 + n * 15,
      y: 6250010,
      accuracyM: 5,
      timestampMs: n * 5000,
    })),
    expectedVisitedChunkIds: [],
    groundTruthMethod:
      'Hand-authored points between two roads. Negative fixture: no visited road is asserted.',
  },
];
for (const trace of traces)
  await writeFile(
    new URL(trace.name + '.trace.json', directory),
    JSON.stringify({ schemaVersion: 1, kind: 'synthetic', graphFingerprint, ...trace }, null, 2) +
      '\n',
  );
console.log(graphFingerprint);
