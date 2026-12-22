import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { partitionSections } from '../src/map-routes.ts';
import { appRouter, type Context } from '../src/router.ts';
import { Store } from '../src/store.ts';
import { approvedTestAccount } from './test-accounts.ts';
import { samplePacket } from './map-fixture.ts';

const isCode = (code: string) => (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === code;

test('auto split uses length, groups nearby sections and keeps sections whole', () => {
  const sections = [5, 5, 5, 15, 15, 15].map((length, i) => ({
    id: i + 1,
    center: [i * 10, 0] as const,
    length,
  }));
  const expected = [
    [1, 2, 3, 4],
    [5, 6],
  ];
  assert.deepEqual(
    partitionSections(sections, 2).map((r) => r.chunkIds),
    expected,
  );
  assert.deepEqual(
    partitionSections([...sections].reverse(), 2).map((r) => r.chunkIds),
    expected,
  );
  assert.deepEqual(
    partitionSections(sections, 3).map((r) => r.chunkIds),
    [[1, 2, 3], [4], [5, 6]],
  );
  assert.ok(partitionSections(sections, sections.length).every((r) => r.chunkIds.length === 1));
});

test('map route plans are scoped, validated, persisted and versioned separately from coverage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pathmark-routes-'));
  const file = join(dir, 'test.db');
  const store = new Store(file);
  try {
    const creator = approvedTestAccount(store, 'synthetic-creator');
    const walker = approvedTestAccount(store, 'synthetic-walker');
    const outsider = approvedTestAccount(store, 'synthetic-outsider');
    const graphId = samplePacket.descriptor.id;
    const graphId2 = 'synthetic-test-map-v2';
    store.registerGraph(samplePacket, true);
    store.registerGraph(
      { ...samplePacket, descriptor: { ...samplePacket.descriptor, id: graphId2 } },
      true,
    );
    const context: Omit<Context, 'user'> = {
      store,
      transport: 'session',
      csrf: 'synthetic',
      csrfHeader: 'synthetic',
      origin: 'https://example.invalid',
      webOrigin: 'https://example.invalid',
      clearSession: () => {},
    };
    const a = appRouter.createCaller({ ...context, user: creator });
    const b = appRouter.createCaller({ ...context, user: walker });
    const c = appRouter.createCaller({ ...context, user: outsider });
    const map = await a.createMap({ name: 'Synthetic route map', graphId });
    const draft = await a.createMap({ name: 'Unreviewed map' });
    const mapInput = { mapId: map.id, graphId };
    await b.joinMap({ token: (await a.createInvite({ id: map.id })).token });
    await assert.rejects(c.getMapRoutes({ id: map.id }), isCode('NOT_FOUND'));
    await assert.rejects(a.getMapRoutes({ id: draft.id }), isCode('NOT_FOUND'));
    await assert.rejects(b.previewMapRouteSplit({ ...mapInput, count: 3 }), isCode('NOT_FOUND'));
    assert.equal((await a.getMapRoutes({ id: map.id })).canEdit, true);
    assert.equal((await b.getMapRoutes({ id: map.id })).canEdit, false);
    await assert.rejects(
      a.previewMapRouteSplit({
        ...mapInput,
        count: samplePacket.matcher.requiredChunkIds.length + 1,
      }),
      isCode('BAD_REQUEST'),
    );
    const routes = await a.previewMapRouteSplit({ ...mapInput, count: 3 });
    assert.equal(routes.length, 3);
    assert.deepEqual(
      routes.flatMap((route) => route.chunkIds).sort((a, b) => a - b),
      samplePacket.matcher.requiredChunkIds,
    );
    assert.equal((await a.getMapRoutes({ id: map.id })).plan, null);
    const request = { ...mapInput, expectedRevision: null, routes };
    await assert.rejects(b.saveMapRoutes(request), isCode('NOT_FOUND'));
    const noCsrf = appRouter.createCaller({ ...context, user: creator, csrfHeader: undefined });
    const wrongOrigin = appRouter.createCaller({
      ...context,
      user: creator,
      origin: 'https://other.example.invalid',
    });
    await assert.rejects(noCsrf.saveMapRoutes(request), isCode('FORBIDDEN'));
    await assert.rejects(wrongOrigin.saveMapRoutes(request), isCode('FORBIDDEN'));
    const [first, second, third] = routes;
    const contextSection = samplePacket.matcher.graph.chunks.find((chunk) => !chunk.required)!.id;
    for (const invalid of [
      [first],
      [first, { ...second, chunkIds: [] }, third],
      [first, { ...second, chunkIds: [...second.chunkIds, first.chunkIds[0]] }, third],
      [first, { ...second, chunkIds: [...second.chunkIds, contextSection] }, third],
      [first, { ...second, chunkIds: second.chunkIds.slice(1) }, third],
      [first, { ...second, name: ` ${first.name.toLowerCase()} ` }, third],
    ]) {
      await assert.rejects(a.saveMapRoutes({ ...request, routes: invalid }), isCode('BAD_REQUEST'));
    }
    const saved = await a.saveMapRoutes(request);
    assert.deepEqual((await b.getMapRoutes({ id: map.id })).plan, saved);
    assert.deepEqual((await b.getArea({ id: map.id })).routePlan, saved);
    assert.deepEqual((await a.getArea({ id: map.id })).sharedChunkIds, []);
    const reopened = new Store(file);
    try {
      assert.deepEqual(reopened.routePlan(map.id, graphId), saved);
    } finally {
      reopened.close();
    }
    const manual = [{ ...first, name: 'North' }, second, third];
    await assert.rejects(a.saveMapRoutes({ ...request, routes: manual }), isCode('CONFLICT'));
    const updated = await a.saveMapRoutes({
      ...request,
      expectedRevision: saved.revision,
      routes: manual,
    });
    assert.notEqual(updated.revision, saved.revision);
    assert.deepEqual(updated.routes, manual);
    await a.assignMapGraph({ id: map.id, graphId: graphId2 });
    assert.equal((await b.getMapRoutes({ id: map.id })).plan, null);
    assert.equal((await b.getArea({ id: map.id })).routePlan, null);
    await assert.rejects(
      a.saveMapRoutes({ ...request, expectedRevision: updated.revision }),
      isCode('CONFLICT'),
    );
    await a.assignMapGraph({ id: map.id, graphId });
    assert.deepEqual((await b.getMapRoutes({ id: map.id })).plan, updated);
    await a.deleteMap({ id: map.id });
    assert.equal(store.routePlan(map.id, graphId), null);
    await assert.rejects(b.getMapRoutes({ id: map.id }), isCode('NOT_FOUND'));
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
