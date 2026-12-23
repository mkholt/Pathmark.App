import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/store.ts';
import { approvedTestAccount, testIdentity } from './test-accounts.ts';
import { appRouter, type Context } from '../src/router.ts';
import {
  areaBounds,
  boundarySchema,
  prepareAreaDraft,
  convertAreaDraft,
  type AreaBoundary,
} from '../src/areas.ts';
import { samplePacket } from './map-fixture.ts';
import { regionalSnapshotFetcher } from '../src/osm-snapshot.ts';
import { OsmFetchError } from '../src/osm-source.ts';
import { roadIndexPath } from '../src/osm-road-index.ts';
import { writeRoadIndex } from '../../../tools/deployment/build-osm-road-index.ts';
const boundary = (lon: number, lat: number): AreaBoundary => ({
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [lon - 0.001, lat - 0.001],
        [lon + 0.001, lat - 0.001],
        [lon + 0.001, lat + 0.001],
        [lon - 0.001, lat + 0.001],
        [lon - 0.001, lat - 0.001],
      ],
    ],
  },
});
const xml = (lon: number, lat: number) =>
  `<osm version="0.6"><node id="1" lon="${lon - 0.002}" lat="${lat}"/><node id="2" lon="${lon}" lat="${lat}"/><node id="3" lon="${lon + 0.002}" lat="${lat}"/><node id="4" lon="${lon}" lat="${lat - 0.0008}"/><node id="5" lon="${lon}" lat="${lat + 0.0008}"/><way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><tag k="highway" v="residential"/><tag k="name" v="Synthetic roadway"/></way><way id="200"><nd ref="4"/><nd ref="2"/><nd ref="5"/><tag k="highway" v="footway"/><tag k="name" v="Synthetic roadway"/></way></osm>`;
function fixture() {
  const store = new Store();
  const owner = approvedTestAccount(store, 'synthetic-owner', ''),
    walker = approvedTestAccount(store, 'synthetic-walker', '');
  const context = (user: Context['user']): Context => ({
    store,
    user,
    transport: 'bearer',
    csrf: null,
    webOrigin: 'https://synthetic.invalid',
    clearSession: () => {},
    readSnapshotExtent: async () => [8, 54.5, 15.3, 58],
    fetchOsm: async () => ({
      xml: xml(-73.985, 40.75),
      url: 'synthetic-public-osm',
      retrievedAt: '2026-11-30T10:00:00Z',
    }),
  });
  return {
    store,
    owner,
    walker,
    a: appRouter.createCaller(context(owner)),
    b: appRouter.createCaller(context(walker)),
  };
}
test('snapshot extent is available to map editors but not walkers', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Synthetic snapshot map' });
    assert.deepEqual(await f.a.getMapImportExtent({ id: map.id }), [8, 54.5, 15.3, 58]);
    await assert.rejects(f.b.getMapImportExtent({ id: map.id }), { code: 'NOT_FOUND' });
    await f.b.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    await assert.rejects(f.b.getMapImportExtent({ id: map.id }), { code: 'NOT_FOUND' });
  } finally {
    f.store.close();
  }
});
test('arbitrary area conversion uses local UTM, boundary clipping and roadway-only targets', () => {
  for (const [lon, lat, srid] of [
    [-73.985, 40.75, 32618],
    [151.2, -33.8, 32756],
    [7, 55, 25832],
  ]) {
    const draft = prepareAreaDraft(
      'synthetic',
      'Synthetic area',
      boundary(lon, lat),
      { xml: xml(lon, lat), url: 'synthetic-public-osm', retrievedAt: '2026-11-30T10:00:00Z' },
      null,
    );
    assert.equal(draft.metricSrid, srid);
    assert.equal(draft.roads.find((r) => r.id === '200')?.eligible, false);
    const packet = convertAreaDraft(draft, 'Synthetic area', ['100']);
    assert.equal(packet.matcher.graph.metricSrid, srid);
    assert.equal(packet.policy.associations.length, 0);
    assert.ok(
      packet.matcher.graph.edges.some((e) => !e.required && e.key.startsWith('osm-way:200/')),
    );
    assert.ok(
      packet.matcher.graph.edges
        .filter((e) => e.required)
        .every((e) => e.key.startsWith('osm-way:100/')),
    );
    assert.ok(packet.descriptor.requiredLengthM > 100 && packet.descriptor.requiredLengthM < 300);
    assert.throws(() => convertAreaDraft(draft, 'Synthetic area', ['200']));
  }
  assert.throws(() => areaBounds(boundary(0, 89)));
  assert.throws(() =>
    areaBounds({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
      },
    }),
  );
});
test('Area input bounds the total vertices, not the number of exclusions', () => {
  const polygon = boundary(-73.985, 40.75);
  const [ring] = polygon.geometry.coordinates;
  polygon.geometry.coordinates = Array.from({ length: 144 }, () => ring);
  assert.ok(boundarySchema.safeParse(polygon).success); // 576 vertices; repeated closing points are not counted.
  polygon.geometry.coordinates.push(ring);
  const overBudget = boundarySchema.safeParse(polygon);
  assert.equal(overBudget.success, false);
  assert.match(overBudget.error!.issues[0].message, /too many vertices/);
});
test('Exclusions persist in drafts and packets and cannot become required coverage', async () => {
  const f = fixture();
  try {
    const lon = -73.985,
      lat = 40.75;
    const map = await f.a.createMap({ name: 'Synthetic exclusions' });
    const withExclusion = boundary(lon, lat);
    const hole = boundary(lon, lat).geometry.coordinates[0].map(([x, y]): [number, number] => [
      lon + (x - lon) / 4,
      lat + (y - lat) / 4,
    ]);
    await assert.rejects(
      f.a.importMapArea({
        id: map.id,
        boundary: {
          ...withExclusion,
          geometry: {
            type: 'Polygon',
            coordinates: [
              withExclusion.geometry.coordinates[0],
              withExclusion.geometry.coordinates[0],
            ],
          },
        },
      }),
      /fully inside/,
    );
    assert.equal(await f.a.getMapDraft({ id: map.id }), null);
    const original = await f.a.importMapArea({ id: map.id, boundary: withExclusion });
    const smallHoles = Array.from({ length: 8 }, (_, i) =>
      boundary(lon, lat).geometry.coordinates[0].map(([x, y]): [number, number] => [
        lon - 0.00084 + 0.00022 * i + (x - lon) / 25,
        lat + 0.00065 + (y - lat) / 25,
      ]),
    );
    withExclusion.geometry.coordinates.push(hole, ...smallHoles);
    const source = xml(lon, lat).replace(
      '</osm>',
      `
      <node id="6" lon="${lon - 0.0001}" lat="${lat + 0.0001}"/>
      <node id="7" lon="${lon + 0.0001}" lat="${lat + 0.0001}"/>
      <way id="300"><nd ref="6"/><nd ref="7"/><tag k="highway" v="residential"/><tag k="name" v="Excluded road"/></way></osm>`,
    );
    const draft = await f.a.importMapArea({ id: map.id, boundary: withExclusion, osmXml: source });
    assert.deepEqual((await f.a.getMapDraft({ id: map.id }))?.boundary, withExclusion);
    assert.deepEqual(await f.a.getMapEditorArea({ id: map.id }), {
      draft,
      rings: withExclusion.geometry.coordinates.map((ring) => ring.slice(0, -1)),
    });
    const crossing = draft.roads.find((r) => r.id === '100')!;
    assert.ok(
      crossing.eligible && crossing.selected && crossing.lengthM < original.requiredLengthM,
    );
    assert.ok(
      crossing.requiredGeometry!.coordinates.every(
        (line) => line.every(([x]) => x < lon - 0.00024) || line.every(([x]) => x > lon + 0.00024),
      ),
    );
    const excluded = draft.roads.find((r) => r.id === '300')!;
    assert.ok(!excluded.eligible && !excluded.selected && excluded.lengthM === 0);
    await assert.rejects(
      f.a.publishMapArea({
        id: map.id,
        draftId: draft.id,
        requiredWayIds: ['300'],
        reviewed: true,
      }),
    );
    await f.a.publishMapArea({
      id: map.id,
      draftId: draft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    const packet = await f.a.getMapBundle({ id: map.id });
    assert.deepEqual(packet.overlay.boundary.features[0].geometry.coordinates, [
      withExclusion.geometry.coordinates[0],
      ...[hole, ...smallHoles].map((ring) => ring.slice(0, -1).reverse().concat([ring[3]])),
    ]);
    assert.deepEqual(await f.a.getMapEditorArea({ id: map.id }), {
      draft: null,
      rings: packet.overlay.boundary.features[0].geometry.coordinates.map((ring) =>
        ring.slice(0, -1),
      ),
    });
    assert.ok(Math.abs(packet.descriptor.requiredLengthM - crossing.lengthM) < 0.01);
    assert.ok(
      packet.matcher.graph.edges.some((e) => e.key.startsWith('osm-way:300/') && !e.required),
    );
    assert.ok(packet.overlay.pieces.features.every((f) => f.properties.osmWayId === '100'));
  } finally {
    f.store.close();
  }
});
test('creator-only import/review/publish preserves prior graph versions and isolates their coverage', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Synthetic area', joinAsWalker: true });
    await assert.rejects(f.b.importMapArea({ id: map.id, boundary: boundary(-73.985, 40.75) }));
    const draft = await f.a.importMapArea({ id: map.id, boundary: boundary(-73.985, 40.75) });
    assert.equal(draft.roads.filter((r) => r.eligible).length, 1);
    const first = await f.a.publishMapArea({
      id: map.id,
      draftId: draft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    const bundle = await f.a.getMapBundle({ id: map.id });
    assert.equal(bundle.descriptor.id, first.id);
    await assert.rejects(f.b.getMapBundle({ id: map.id }));
    const invite = await f.a.createInvite({ id: map.id });
    await f.b.joinMap({ token: invite.token });
    await assert.rejects(
      f.b.publishMapArea({
        id: map.id,
        draftId: draft.id,
        requiredWayIds: ['100'],
        reviewed: true,
      }),
    );
    const manual = await f.b.getManualCoverage({ id: map.id });
    assert.equal(manual.graphId, first.id);
    assert.deepEqual(
      manual.pieces.features.map(({ properties }) => properties.chunkId).sort((a, b) => a - b),
      bundle.matcher.requiredChunkIds,
    );
    assert.ok(
      manual.pieces.features.every(
        ({ properties }) =>
          properties.osmWayId === '100' && properties.roadName === 'Synthetic roadway',
      ),
    );
    const payload = {
      mapId: map.id,
      graphId: first.id,
      graphFingerprint: first.graphFingerprint,
      policyFingerprint: first.policyFingerprint,
      settingsFingerprint: first.settingsFingerprint,
      localWalkId: 'synthetic-walk',
      startedAtMs: 1000,
      stoppedAtMs: 2000,
      confirmedChunkIds: bundle.matcher.requiredChunkIds.slice(0, 1),
    };
    const receipt = await f.b.submitCoverage(payload);
    const nextDraft = await f.a.importMapArea({ id: map.id, boundary: boundary(-73.985, 40.75) });
    const second = await f.a.publishMapArea({
      id: map.id,
      draftId: nextDraft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    assert.notEqual(second.id, first.id);
    assert.equal(
      (await f.a.getMapBundle({ id: map.id, graphId: first.id })).descriptor.id,
      first.id,
    );
    // Same geometry may have the same fingerprint; graph IDs still retain immutable version identity.
    await f.b.submitCoverage({ ...payload, localWalkId: 'synthetic-walk-2' });
    const uploaded = async () => (await f.b.getCoverageWalk({ id: receipt.id })).walk;
    assert.equal((await uploaded())?.mapVersionId, first.id);
    await f.b.undoCoverageWalk({ id: receipt.id });
    const changedDraft = await f.a.importMapArea({
      id: map.id,
      boundary: boundary(-73.9849, 40.75),
    });
    const changed = await f.a.publishMapArea({
      id: map.id,
      draftId: changedDraft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    assert.notEqual(changed.graphFingerprint, first.graphFingerprint);
    assert.equal((await uploaded())?.appliesToCurrentMap, false);
    assert.equal((await uploaded())?.canRestore, true);
    await f.b.restoreCoverageWalk({ id: receipt.id });
    assert.deepEqual((await f.b.getArea({ id: map.id })).sharedChunkIds, []);
    const coverage = (await f.b.getMapCoverage({ id: map.id }))!;
    assert.deepEqual(coverage.sharedChunkIds, []);
    assert.deepEqual(coverage.walks, []);
    const unassigned = await f.a.createMap({ name: 'Another area' });
    await assert.rejects(f.b.getMapBundle({ id: unassigned.id, graphId: first.id }));
  } finally {
    f.store.close();
  }
});
import { createTRPCClient, httpLink } from '@trpc/client';
import type { AppRouter } from '../src/router.ts';
import { createServer } from '../src/server.ts';
test('area import failures log safe diagnostics and distinguish stale snapshots', async (t) => {
  const store = new Store();
  const identity = testIdentity('synthetic-log-user');
  const privateMarker = 'private-log-test-marker';
  const uploadedXml = `<osm>${privateMarker}`;
  const emptyXml = '<osm version="0.6"/>';
  const roadXml = xml(-73.985, 40.75);
  store.grantBetaAccess(identity.email);
  const warn = t.mock.method(console, 'warn', (_line: string) => {});
  let stale = true;
  let attempts = 0;
  const app = await createServer({
    store,
    webOrigin: 'https://synthetic.invalid',
    verifyIdentity: async () => identity,
    fetchOsm: async () => {
      attempts++;
      if (stale) throw new OsmFetchError('snapshot_stale');
      return { xml: roadXml, url: 'synthetic-snapshot', retrievedAt: '2026-12-13T08:00:00Z' };
    },
  });
  try {
    const request = (path: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/trpc/${path}`,
        headers: { authorization: `Bearer ${privateMarker}`, 'content-type': 'application/json' },
        payload,
      });
    const created = await request('createMap', { name: privateMarker });
    assert.equal(created.statusCode, 200, created.body);
    const mapId = created.json().result.data.id as string;
    const input = { id: mapId, boundary: boundary(-73.985, 40.75) };
    const initial = await request('importMapArea', { ...input, osmXml: roadXml });
    assert.equal(initial.statusCode, 200);
    const previousDraft = store.draft(mapId);
    assert.ok(previousDraft);
    const snapshotFailure = await request('importMapArea', input);
    assert.equal(attempts, 1);
    assert.deepEqual(store.draft(mapId), previousDraft);
    assert.equal(snapshotFailure.statusCode, 503);
    assert.deepEqual(snapshotFailure.json(), {
      error: {
        message: 'The server’s regional road data is unavailable. Try again later.',
        code: -32603,
        data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503, path: 'importMapArea' },
      },
    });
    const xmlFailure = await request('importMapArea', { ...input, osmXml: uploadedXml });
    const roadFailure = await request('importMapArea', { ...input, osmXml: emptyXml });
    stale = false;
    t.mock.method(
      store,
      'saveDraft',
      () => {
        throw new Error(privateMarker);
      },
      { times: 1 },
    );
    const saveFailure = await request('importMapArea', input);
    for (const response of [xmlFailure, roadFailure, saveFailure]) {
      assert.equal(response.statusCode, 400);
      assert.deepEqual(response.json(), {
        error: {
          message:
            'Area import failed. Check the polygon/source or choose a smaller area and retry.',
          code: -32600,
          data: { code: 'BAD_REQUEST', httpStatus: 400, path: 'importMapArea' },
        },
      });
    }
    assert.equal((await request('importMapArea', input)).statusCode, 200);
    const ids = new Set<string>();
    const events = warn.mock.calls.map(({ arguments: [line] }) => {
      assert.ok(!line.includes(privateMarker) && !line.includes(mapId) && !line.includes('-73.98'));
      const { event, timestamp, importId, elapsedMs, ...diagnostic } = JSON.parse(line);
      assert.ok(Number.isFinite(Date.parse(timestamp)));
      assert.ok(Number.isInteger(elapsedMs) && elapsedMs >= 0);
      if (event === 'api_request_failed') {
        const { requestId, ...request } = diagnostic;
        assert.match(requestId, /^[0-9a-f-]{36}$/);
        return { event, ...request };
      }
      assert.equal(event, 'area_import_failed');
      assert.match(importId, /^[0-9a-f-]{36}$/);
      ids.add(importId);
      return diagnostic;
    });
    assert.deepEqual(events, [
      {
        stage: 'fetch_source',
        source: 'snapshot',
        reason: 'snapshot_stale',
        severity: 'warn',
      },
      { event: 'api_request_failed', procedure: 'importMapArea', status: 503, severity: 'error' },
      {
        stage: 'build_draft',
        source: 'upload',
        reason: 'source_invalid',
        severity: 'warn',
        sourceBytes: Buffer.byteLength(uploadedXml),
      },
      {
        stage: 'build_draft',
        source: 'upload',
        reason: 'no_eligible_roads',
        severity: 'info',
        sourceBytes: Buffer.byteLength(emptyXml),
        candidateRoadCount: 0,
      },
      {
        stage: 'save_draft',
        source: 'snapshot',
        reason: 'save_draft_failed',
        severity: 'error',
        sourceBytes: Buffer.byteLength(roadXml),
        reviewRoadCount: 2,
      },
    ]);
    assert.equal(ids.size, 4);
  } finally {
    await app.close();
    store.close();
  }
});
const indexExtent: [number, number, number, number] = [8, 54.5, 15.3, 58];
const snapshotTime = '2026-12-12T23:00:00.000Z';
const now = () => Date.parse('2026-12-13T08:00:00Z');
const syntheticRoadIndex = async (path: string) =>
  writeRoadIndex(
    roadIndexPath(path),
    {
      dataAsOf: snapshotTime,
      boxes: [indexExtent],
      extent: indexExtent,
    },
    [
      'n1 T x12.558 y55.68',
      'n2 T x12.56 y55.68',
      'n3 T x12.562 y55.68',
      'n4 T x12.56 y55.6792',
      'n5 T x12.56 y55.6808',
      'w100 Thighway=residential,name=Synthetic%20%roadway Nn1,n2,n3',
      'w200 Thighway=footway,name=Synthetic%20%roadway Nn4,n2,n5',
    ],
  );

test('the local regional index saves a fresh draft without a PBF or subprocess', async (t) => {
  const store = new Store();
  const identity = testIdentity('synthetic-snapshot-importer');
  store.grantBetaAccess(identity.email);
  const dir = await mkdtemp(join(tmpdir(), 'pathmark-source-integration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'region.osm.pbf');
  await syntheticRoadIndex(path);
  const snapshot = regionalSnapshotFetcher({ path }, now);
  const app = await createServer({
    store,
    webOrigin: 'https://synthetic.invalid',
    verifyIdentity: async () => identity,
    fetchOsm: snapshot,
  });
  try {
    const request = (procedure: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/trpc/${procedure}`,
        headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
        payload,
      });
    const created = await request('createMap', { name: 'Synthetic snapshot test' });
    assert.equal(created.statusCode, 200);
    const id = created.json().result.data.id as string;
    const imported = await request('importMapArea', { id, boundary: boundary(12.56, 55.68) });
    assert.equal(imported.statusCode, 200, imported.body);
    const draft = imported.json().result.data;
    assert.equal(draft.source.dataAsOf, snapshotTime);
    assert.equal(draft.roads.find((road: { id: string }) => road.id === '100').eligible, true);
    assert.equal(draft.roads.find((road: { id: string }) => road.id === '200').eligible, false);
    assert.equal(store.draft(id)?.source.dataAsOf, snapshotTime);
    assert.equal(store.mapGraph(id), null);
    const expected = prepareAreaDraft(
      id,
      'Synthetic snapshot test',
      boundary(12.56, 55.68),
      {
        xml: xml(12.56, 55.68).replace(String(12.56 + 0.002), '12.562'),
        url: 'synthetic',
        retrievedAt: new Date(now()).toISOString(),
      },
      null,
    );
    assert.deepEqual(store.draft(id)?.roads, expected.roads);
  } finally {
    await app.close();
    store.close();
  }
});
test('automatic import without coverage or a configured snapshot never requests live data', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('unexpected network access');
  });
  const dir = await mkdtemp(join(tmpdir(), 'pathmark-coverage-index-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'region.osm.pbf');
  await syntheticRoadIndex(path);
  for (const configured of [false, true]) {
    const store = new Store();
    const identity = testIdentity('synthetic-coverage-importer');
    store.grantBetaAccess(identity.email);
    const app = await createServer({
      store,
      webOrigin: 'https://synthetic.invalid',
      verifyIdentity: async () => identity,
      fetchOsm: configured ? regionalSnapshotFetcher({ path }, now) : undefined,
    });
    try {
      const request = (procedure: string, payload: object) =>
        app.inject({
          method: 'POST',
          url: `/api/trpc/${procedure}`,
          headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
          payload,
        });
      const created = await request('createMap', { name: 'Synthetic coverage test' });
      const id = created.json().result.data.id as string;
      const result = await request('importMapArea', { id, boundary: boundary(-73.985, 40.75) });
      assert.equal(result.statusCode, configured ? 422 : 503, result.body);
      assert.equal(store.draft(id), null);
    } finally {
      await app.close();
      store.close();
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
});
test('native tRPC imports/reviews/downloads arbitrary geometry and rejects stale drafts', async () => {
  const store = new Store();
  const identity = testIdentity('synthetic-wire-user');
  store.grantBetaAccess(identity.email);
  const app = await createServer({
    store,
    webOrigin: 'https://synthetic.invalid',
    verifyIdentity: async () => identity,
    fetchOsm: async () => ({
      xml: xml(-73.985, 40.75),
      url: 'synthetic-public-osm',
      retrievedAt: '2026-11-30T10:00:00Z',
    }),
  });
  const api = createTRPCClient<AppRouter>({
    links: [
      httpLink({
        url: 'https://synthetic.invalid/api/trpc',
        headers: () => ({ Authorization: 'Bearer synthetic-provider-token' }),
        fetch: async (url, init) => {
          const response = await app.inject({
            url: new URL(String(url)).pathname + new URL(String(url)).search,
            method: init?.method === 'POST' ? 'POST' : 'GET',
            headers: Object.fromEntries(new Headers(init?.headers)),
            payload: init?.body as string | undefined,
          });
          return new Response(response.body, {
            status: response.statusCode,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }),
    ],
  });
  try {
    const map = await api.createMap.mutate({ name: 'Wire-test area', joinAsWalker: true });
    const draft = await api.importMapArea.mutate({
      id: map.id,
      boundary: boundary(-73.985, 40.75),
    });
    const published = await api.publishMapArea.mutate({
      id: map.id,
      draftId: draft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    const packet = await api.getMapBundle.query({ id: map.id });
    assert.equal(packet.matcher.graph.metricSrid, 32618);
    assert.equal(packet.descriptor.id, published.id);
    const stale = await api.importMapArea.mutate({
      id: map.id,
      boundary: boundary(-73.985, 40.75),
    });
    store.registerGraph(samplePacket, true);
    store.assignGraph(map.id, samplePacket.descriptor.id);
    await assert.rejects(
      api.publishMapArea.mutate({
        id: map.id,
        draftId: stale.id,
        requiredWayIds: ['100'],
        reviewed: true,
      }),
    );
    assert.equal(store.mapGraph(map.id), samplePacket.descriptor.id);
  } finally {
    await app.close();
    store.close();
  }
});
test('revoked map capability rows cannot read or reuse a private graph version', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Private geometry' });
    const draft = await f.a.importMapArea({ id: map.id, boundary: boundary(-73.985, 40.75) });
    const graph = await f.a.publishMapArea({
      id: map.id,
      draftId: draft.id,
      requiredWayIds: ['100'],
      reviewed: true,
    });
    await f.b.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    f.store.db
      .prepare('UPDATE access SET is_creator=0,is_walker=0 WHERE map_id=? AND account_id=?')
      .run(map.id, f.walker.id);
    assert.deepEqual(await f.b.listMaps(), []);
    await assert.rejects(f.b.getMapBundle({ id: map.id }));
    await assert.rejects(f.b.createMap({ name: 'Copy denied', graphId: graph.id }));
  } finally {
    f.store.close();
  }
});

test('publication reports conversion and storage failures once, and counts routine conflicts', async (t) => {
  const store = new Store();
  const marker = 'synthetic-private-publish-marker';
  const identity = testIdentity(marker);
  store.grantBetaAccess(identity.email);
  const owner = store.verifiedAccount(identity)!;
  const map = store.createMap(owner, { name: marker });
  const draft = prepareAreaDraft(
    map.id,
    map.name,
    boundary(-73.985, 40.75),
    {
      xml: xml(-73.985, 40.75),
      url: marker,
      retrievedAt: '2026-11-30T10:00:00Z',
    },
    null,
  );
  store.saveDraft(draft);
  const warn = t.mock.method(console, 'warn', (_line: string) => {});
  const app = await createServer({
    store,
    webOrigin: 'https://synthetic.invalid',
    verifyIdentity: async () => identity,
  });
  try {
    const publish = (fields: object = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/trpc/publishMapArea',
        headers: { authorization: `Bearer ${marker}` },
        payload: {
          id: map.id,
          draftId: draft.id,
          requiredWayIds: ['100'],
          reviewed: true,
          ...fields,
        },
      });
    assert.equal((await publish({ requiredWayIds: ['200'] })).statusCode, 400);
    assert.equal(
      (await publish({ draftId: '00000000-0000-4000-8000-000000000001' })).statusCode,
      404,
    );
    t.mock.method(store, 'draft', () => ({ ...draft, source: { ...draft.source, xml: marker } }), {
      times: 1,
    });
    assert.equal((await publish()).statusCode, 400);
    t.mock.method(
      store,
      'publishDraft',
      () => {
        throw new Error(marker);
      },
      { times: 1 },
    );
    assert.equal((await publish()).statusCode, 500);
    t.mock.method(store, 'publishDraft', () => false, { times: 1 });
    assert.equal((await publish()).statusCode, 409);
    assert.equal((await publish()).statusCode, 200);
  } finally {
    await app.close();
    store.close();
  }
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: [line] }) => {
      for (const value of [marker, map.id, draft.id, owner.id]) assert.ok(!line.includes(value));
      const { timestamp, requestId, elapsedMs, windowMs, ...event } = JSON.parse(line);
      assert.ok(Number.isFinite(Date.parse(timestamp)));
      if (event.event === 'area_publish_failed') {
        assert.match(requestId, /^[0-9a-f-]{36}$/);
        assert.ok(Number.isInteger(elapsedMs) && elapsedMs >= 0);
      } else assert.ok(Number.isInteger(windowMs) && windowMs >= 0);
      return event;
    }),
    [
      {
        event: 'area_publish_failed',
        severity: 'error',
        procedure: 'publishMapArea',
        reason: 'conversion_failed',
        status: 400,
      },
      {
        event: 'area_publish_failed',
        severity: 'error',
        procedure: 'publishMapArea',
        reason: 'save_failed',
        status: 500,
      },
      {
        event: 'operation_counts',
        severity: 'info',
        counts: { area_publish_invalid_selection: 1, area_publish_stale_draft: 2 },
      },
    ],
  );
});
