import { readFileSync } from 'node:fs';
import { makeMapPacket } from '../../../packages/maps/src/index.ts';
import type { MatcherBundle } from '../../../packages/graph-codec/src/matcher-bundle.ts';
import type { ReviewedPathCoverage } from '../../../packages/offline-matcher/src/coverage-relevance.ts';
import type { RoadwayOverlay } from '../../../packages/maps/src/overlay.ts';
const read = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL('../../../tests/fixtures/maps/' + name, import.meta.url), 'utf8'),
  );
export const samplePacket = makeMapPacket(
  'synthetic-test-map-v1',
  'Synthetic test area',
  read('synthetic-matcher.json') as MatcherBundle,
  read('synthetic-path-policy.json') as ReviewedPathCoverage,
  read('synthetic-overlay.json') as RoadwayOverlay,
);
