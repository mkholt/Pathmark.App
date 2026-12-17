import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importGraph } from '../tools/import/cli.ts';
import { runReplay } from '../tools/replay/cli.ts';
import { replay } from '../tools/replay/index.ts';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import { sha256 } from '../tools/artifact.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
const inputPath = fileURLToPath(new URL('./fixtures/synthetic.graph-input.json', import.meta.url));
async function workspace(t: TestContext) {
  const parent = path.resolve(tmpdir()),
    directory = await mkdtemp(path.join(parent, 'pathmark-m0-test-'));
  t.after(async () => {
    const absolute = path.resolve(directory);
    if (
      path.dirname(absolute) !== parent ||
      !path.basename(absolute).startsWith('pathmark-m0-test-')
    )
      throw new Error('Unsafe test cleanup target');
    await rm(absolute, { recursive: true, force: true });
  });
  return directory;
}
test('import manifests verify actual file hashes; snapshots cannot be overwritten', async (t) => {
  const temp = await workspace(t),
    output = path.join(temp, 'snapshot'),
    manifest = await importGraph(inputPath, output);
  for (const [name, entry] of Object.entries(manifest.files)) {
    const text = await readFile(path.join(output, name), 'utf8');
    assert.equal(sha256(text), entry.sha256);
    assert.equal(Buffer.byteLength(text), entry.bytes);
  }
  await assert.rejects(importGraph(inputPath, output), /EEXIST/);
  const second = await importGraph(inputPath, path.join(temp, 'second'));
  assert.equal(canonicalJson(manifest), canonicalJson(second));
});
test('replay metrics distinguish abstention from a perfect positive score', async (t) => {
  const temp = await workspace(t),
    output = path.join(temp, 'snapshot');
  await importGraph(inputPath, output);
  const main = await runReplay(
    path.join(output, 'graph.json'),
    fileURLToPath(new URL('./fixtures/main-road-90m.trace.json', import.meta.url)),
  );
  assert.deepEqual(main.falsePositiveIds, []);
  assert.equal(main.precision, 1);
  assert.equal(main.recall, 5 / 6);
  assert.equal(main.pilotGatePassed, false);
  const negative = await runReplay(
    path.join(output, 'graph.json'),
    fileURLToPath(new URL('./fixtures/parallel-road-ambiguity.trace.json', import.meta.url)),
  );
  assert.deepEqual(negative.confirmedChunkIds, []);
  assert.equal(negative.precision, null);
  assert.equal(negative.recall, null);
  assert.equal(negative.falsePositiveRate, 0);
  assert.ok(!/600000|6250000|accuracyM|timestampMs/.test(JSON.stringify(main)));
});
test('wrong snapshot trace is rejected instead of comparing unrelated dense IDs', async (t) => {
  const temp = await workspace(t),
    output = path.join(temp, 'snapshot');
  await importGraph(inputPath, output);
  const trace = JSON.parse(
    await readFile(new URL('./fixtures/main-road-90m.trace.json', import.meta.url), 'utf8'),
  );
  trace.graphFingerprint = 'f'.repeat(64);
  const tracePath = path.join(temp, 'wrong.json');
  await writeFile(tracePath, JSON.stringify(trace));
  await assert.rejects(runReplay(path.join(output, 'graph.json'), tracePath), /different graph/);
});
test('replay rejects context and unknown chunk ground truth', async () => {
  const graph = buildGraph(JSON.parse(await readFile(inputPath, 'utf8'))),
    trace = JSON.parse(
      await readFile(new URL('./fixtures/main-road-90m.trace.json', import.meta.url), 'utf8'),
    );
  for (const id of [0, 1, 999])
    assert.throws(() => replay(graph, { ...trace, expectedVisitedChunkIds: [id] }), /Ground truth/);
});
test('a short isolated road requires arrivals at both ends', async () => {
  const i: ImportInput = JSON.parse(await readFile(inputPath, 'utf8'));
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [8, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'dead-end',
      endKind: 'dead-end',
    },
  ];
  const graph = buildGraph(i);
  assert.equal(graph.chunks[0].terminalAt, 'both');
  const matcher = new Matcher(graph);
  const fix = (x: number, timestampMs: number) => ({ x, y: 0, timestampMs, accuracyM: 5 });
  matcher.ingest(fix(0, 0));
  matcher.ingest(fix(8, 5000));
  assert.deepEqual(matcher.ingest(fix(0, 10000)).confirmedChunkIds, []);
  assert.deepEqual(matcher.ingest(fix(8, 15000)).confirmedChunkIds, [1]);
});
