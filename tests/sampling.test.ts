import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WALK_SAMPLING } from '../apps/mobile/src/matching/sampling.ts';
test('next walk explicitly requests dense SDK sampling', () => {
  assert.deepEqual(WALK_SAMPLING, {
    profile: 'walk-dense-2s-2m-v1',
    timeInterval: 2000,
    distanceInterval: 2,
  });
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(read('apps/mobile/src/tracking.ts'), /timeInterval: WALK_SAMPLING.timeInterval/);
  assert.match(
    read('apps/mobile/src/tracking.ts'),
    /distanceInterval: WALK_SAMPLING.distanceInterval/,
  );
});
