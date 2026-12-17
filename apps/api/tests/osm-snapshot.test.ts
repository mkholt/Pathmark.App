import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { regionalSnapshotExtentReader, regionalSnapshotFetcher } from '../src/osm-snapshot.ts';
import { roadIndexPath, roadIndexQuery, type RoadIndexMetadata } from '../src/osm-road-index.ts';
import { OsmFetchError } from '../src/osm-source.ts';
import { writeRoadIndex } from '../../../tools/deployment/build-osm-road-index.ts';

const inside = [10.23, 2.42, 10.25, 2.44] as const;
const regionalExtent: NonNullable<RoadIndexMetadata['extent']> = [8, 0.5, 15.3, 4];
const now = Date.parse('2026-12-13T08:00:00Z');
const metadata: RoadIndexMetadata = {
  dataAsOf: '2026-12-12T23:00:00.000Z',
  boxes: [regionalExtent],
  extent: regionalExtent,
};
const lines = [
  'n1 T x10.22 y2.42',
  'n2 T x10.228 y2.42', // Exactly on the padded boundary.
  'n3 T x10.26 y2.44',
  'n4 T x10.27 y2.42',
  'n5 T x10.24 y2.43',
  'n6 T x12.55 y1.67',
  'n7 T x12.56 y1.67',
  'w10 Thighway=residential,name=J%20%&%20%B%2c%%20%%3d%%20%%1f6b2% Nn1,n2,n3',
  'w11 Thighway=residential Nn1,n4', // Overlapping bbox, but no node in the requested box.
  'w20 Thighway=footway Nn5,n2',
  'w30 Tbuilding=yes Nn5,n2',
  'w40 Thighway=service Nn6,n7',
];
const matches = (reason: OsmFetchError['reason']) => (error: unknown) =>
  error instanceof OsmFetchError && error.reason === reason;

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'pathmark-road-index-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'region.osm.pbf');
  return {
    path,
    dir,
    fetcher: regionalSnapshotFetcher(
      { path, url: 'https://example.invalid/extracts/test.osm.pbf' },
      () => now,
    ),
    extent: regionalSnapshotExtentReader({ path }),
  };
}

test('query uses an R-tree and preserves node selection, ordered references, context, and tags', async (t) => {
  const f = await fixture(t);
  await writeRoadIndex(roadIndexPath(f.path), metadata, lines);
  const source = await f.fetcher(inside);
  assert.equal(source.dataAsOf, metadata.dataAsOf);
  assert.equal(source.url, 'https://example.invalid/extracts/test.osm.pbf');
  assert.equal(source.retrievedAt, new Date(now).toISOString());
  const { xml } = source;
  assert.match(xml, /<way id="10"><nd ref="1"\/><nd ref="2"\/><nd ref="3"\/>/);
  assert.match(xml, /<node id="3" lon="10.26" lat="2.44"\/>/);
  assert.match(xml, /J &amp; B, = 🚲/);
  assert.match(xml, /<way id="20">/);
  assert.doesNotMatch(xml, /<way id="(?:11|30|40)">/);
  assert.equal(xml.match(/<node id="2" /g)?.length, 1);
  assert.match((await f.fetcher([12.54, 1.66, 12.56, 1.68])).xml, /<way id="40">/);
  const db = new DatabaseSync(roadIndexPath(f.path), { readOnly: true });
  try {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${roadIndexQuery}`).all(11, 10, 3, 2, 5);
    assert.match(String(plan[0].detail), /VIRTUAL TABLE INDEX/);
    assert.match(String(plan[1].detail), /INTEGER PRIMARY KEY/);
    assert.equal(
      db.prepare("SELECT name FROM sqlite_schema WHERE name = 'locations'").get(),
      undefined,
    );
  } finally {
    db.close();
  }
});

test('requests enforce coverage and freshness and see an atomically replaced generation', async (t) => {
  const f = await fixture(t);
  const path = roadIndexPath(f.path);
  assert.equal(await f.extent(), null);
  await assert.rejects(f.fetcher(inside), matches('snapshot_index_missing'));
  await writeFile(path, 'not an index');
  await assert.rejects(f.fetcher(inside), matches('snapshot_index_failed'));
  const next = join(f.dir, 'next.sqlite');
  await writeRoadIndex(next, { ...metadata, dataAsOf: '2026-12-10T08:00:00.000Z' }, lines);
  await rename(next, path);
  await assert.rejects(f.fetcher(inside), matches('snapshot_stale'));
  assert.deepEqual(await f.extent(), regionalExtent);
  await writeRoadIndex(next, { ...metadata, boxes: [[9, 0, 16, 4]], extent: [9, 0, 16, 4] }, lines);
  await rename(next, path);
  assert.equal((await f.fetcher(inside)).dataAsOf, metadata.dataAsOf);
  assert.deepEqual(await f.extent(), [9, 0, 16, 4]);
  await assert.rejects(f.fetcher([8, 1, 8.01, 1.01]), matches('snapshot_outside_coverage'));
  assert.equal((await f.fetcher([9, 1, 9.01, 1.01])).xml, '<osm version="0.6"></osm>');
});

test('the index rejects missing node references and enforces the source byte budget', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    writeRoadIndex(join(f.dir, 'invalid.sqlite'), metadata, [
      ...lines,
      'w50 Thighway=service Nn2,n99',
    ]),
    /missing node/,
  );
  const name = '&'.repeat(2_010_000);
  await writeRoadIndex(roadIndexPath(f.path), metadata, [
    ...lines,
    `w50 Thighway=service,name=${name} Nn2,n3`,
  ]);
  await assert.rejects(f.fetcher(inside), matches('source_response_too_large'));
});
