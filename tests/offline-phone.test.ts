import { replayRollingPhone } from '../tools/replay/rolling.ts';
import type { ReviewedPathCoverage } from '../packages/offline-matcher/src/coverage-relevance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import proj4 from 'proj4';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import { sha256 } from '../tools/artifact.ts';
import { readPhoneRecording } from '../tools/replay/phone-recording.ts';
import { matchPhoneOffline } from '../tools/replay/offline.ts';
const projection = proj4('EPSG:4326', '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs');
const origin = projection.forward([9.386, 0.432]);
const input = JSON.parse(
  readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
) as ImportInput;
input.edges = [
  {
    ...input.edges[0],
    key: 'road',
    from: 'a',
    to: 'b',
    geometry: [
      [origin[0], origin[1]],
      [origin[0] + 120, origin[1]],
    ] as Point[],
    startKind: 'boundary',
    endKind: 'boundary',
  },
];
const graph = buildGraph(input),
  fingerprint = sha256(canonicalJson(graph));
const directPolicy: ReviewedPathCoverage = {
  schemaVersion: 1,
  policyId: 'synthetic-direct',
  graphFingerprint: fingerprint,
  reviewedOn: '2026-11-21',
  authority: 'user-reviewed-adjacent-path-roadway-relevance',
  associations: [],
};
function recording(ownerChange = false) {
  const header = {
    type: 'header',
    schemaVersion: 1,
    kind: 'consented-adult-phone-gps',
    walkId: 'synthetic-adult',
    graphFingerprint: fingerprint,
    startedAtMs: 10000,
    eventCount: 41,
    batchCount: 41,
    sealed: true,
    captureComplete: true,
    matcherProfile: 'm0-junction-observation-v6',
    buildRevision: 'b2fd70a',
  };
  const events = Array.from({ length: 41 }, (_, n) => {
    const [longitude, latitude] = projection.inverse([origin[0] + n * 3, origin[1]]);
    return {
      type: 'event',
      sequence: n + 1,
      batchNumber: n + 1,
      eventIndex: 0,
      receivedAtMs: 10000 + n * 2000 + 20,
      owner: ownerChange && n > 20 ? 'second' : 'first',
      event: {
        timestamp: 10000 + n * 2000,
        coords: {
          longitude,
          latitude,
          accuracy: 5,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        mocked: false,
      },
    };
  });
  return [header, ...events, { type: 'footer', eventCount: 41, complete: true }];
}
async function* lines(values: unknown[]) {
  for (const value of values) yield JSON.stringify(value);
}
test('strict offline loader verifies capture/sequence/batch/footer and strips extraneous author/header metadata', async () => {
  const values = recording();
  const header = values[0];
  const parsed = await readPhoneRecording(
    lines([{ ...header, email: 'private', coords: 'not-copied' }, ...values.slice(1)]),
  );
  assert.equal(parsed.events.length, 41);
  assert.ok(!JSON.stringify(parsed.header).includes('private'));
  for (const invalid of [
    { ...header, captureComplete: false },
    { ...header, eventCount: 42 },
    { ...header, batchCount: 42 },
  ])
    await assert.rejects(() => readPhoneRecording(lines([invalid, ...values.slice(1)])));
  await assert.rejects(() => readPhoneRecording(lines(values.slice(0, -1))), /Incomplete/);
  await assert.rejects(() => readPhoneRecording(lines(values), 3), /budget/);
});
test('full offline phone matcher survives JS-owner changes while retaining graph binding and coordinate-free summary', async () => {
  const baseline = await matchPhoneOffline(graph, lines(recording()));
  const changed = await matchPhoneOffline(graph, lines(recording(true)));
  assert.deepEqual(changed.result, baseline.result);
  assert.equal(changed.source.owners, 2);
  assert.equal(baseline.result.segments.length, 1);
  assert.ok(baseline.result.supportedChunkIds.length >= 6);
  assert.ok(!/latitude|longitude|coords|"x"|"y"/.test(JSON.stringify(baseline.source)));
  const different = buildGraph({
    ...input,
    source: { ...input.source, timestamp: '2026-11-16T00:00:00Z' },
  });
  await assert.rejects(() => matchPhoneOffline(different, lines(recording())), /graph mismatch/);
  const relinked = await matchPhoneOffline(different, lines(recording()), {}, true);
  assert.equal(relinked.source.graphRelinked, true);
});
test('callback/time anomalies remain observable; invalid coordinates are not silently dropped to bridge a hole', async () => {
  const values = recording();
  const changed = values.map((v, n) =>
    n === 10 ? { ...v, event: { ...('event' in v ? v.event : {}), timestamp: 10000 } } : v,
  );
  const report = await matchPhoneOffline(graph, lines(changed));
  assert.equal(report.source.timestampRejectedSequences.length, 1);
  const invalid = recording();
  const row = invalid[10];
  if (!('event' in row)) throw Error('test fixture');
  invalid[10] = {
    ...row,
    event: { ...row.event, coords: { ...row.event.coords, latitude: null } },
  } as unknown as typeof row;
  const broken = await matchPhoneOffline(graph, lines(invalid));
  assert.ok(broken.result.breaks.some((b) => b.reason === 'invalid-fix'));
  assert.equal(broken.result.segments.length, 2);
});

test('streaming recording replay uses original callback timing, matches full HMM after tail reconciliation and rejects implicit graph relinking', async () => {
  const baseline = await replayRollingPhone(graph, lines(recording()), directPolicy);
  assert.equal(baseline.summary.timestampRejected, 0);
  assert.equal(baseline.summary.rawEvents, 41);
  assert.deepEqual(baseline.summary.onlyRollingIds, []);
  assert.deepEqual(baseline.summary.onlyFullWalkIds, []);
  assert.equal(baseline.summary.tailState, 'complete');
  assert.ok(baseline.summary.confirmedBeforeStop < baseline.summary.confirmedAfterStop);
  assert.ok(baseline.summary.peakBufferedFixes <= 160);
  const different = buildGraph({
    ...input,
    source: { ...input.source, timestamp: '2026-11-22T00:00:00Z' },
  });
  await assert.rejects(
    () => replayRollingPhone(different, lines(recording()), directPolicy),
    /mismatch/,
  );
  const ownerChanged = await replayRollingPhone(graph, lines(recording(true)), directPolicy);
  assert.equal(ownerChanged.summary.restores, 1);
  assert.ok(ownerChanged.afterStop.continuityLosses >= 1);
});

const run = promisify(execFile);

test('private replay CLIs read the full recording with a policy, write new reports and keep stdout free of geometry', async (t) => {
  const inputs = await mkdtemp(path.join(tmpdir(), 'pathmark-replay-'));
  const name = `synthetic-replay-${randomUUID()}`;
  const rollingName = `${name}-rolling`;
  const privateRoot = fileURLToPath(new URL('../.data/', import.meta.url));
  const offlineOutput = path.join(privateRoot, name);
  const rollingOutput = path.join(privateRoot, rollingName);
  t.after(async () => {
    for (const directory of [inputs, offlineOutput, rollingOutput]) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const graphFile = path.join(inputs, 'graph.json');
  const bundleFile = path.join(inputs, 'bundle.json');
  const phoneFile = path.join(inputs, 'phone.jsonl');
  const policyFile = path.join(inputs, 'policy.json');
  await writeFile(graphFile, canonicalJson(graph));
  await writeFile(bundleFile, JSON.stringify({ graph }));
  await writeFile(
    phoneFile,
    recording()
      .map((row) => JSON.stringify(row))
      .join('\r\n') + '\r\n',
  );
  await writeFile(policyFile, JSON.stringify(directPolicy));

  // Run from outside the workspace to check that output still goes under the repository's .data.
  function replayCommand(command: string, args: string[]) {
    const script = fileURLToPath(new URL(`../tools/replay/${command}-cli.ts`, import.meta.url));
    return run(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, ...args],
      { cwd: inputs },
    );
  }
  const consent = '--consenting-adult';
  const offlineArgs = [bundleFile, phoneFile, name, consent, `--coverage-policy=${policyFile}`];
  const failure = {
    code: 1,
    stdout: '',
    stderr: /^Offline match failed\..*No raw positions logged\.\n$/,
  };
  await assert.rejects(replayCommand('offline', [bundleFile, phoneFile, name]), failure);
  await assert.rejects(replayCommand('offline', [...offlineArgs, '--inspect-pieces=0']), failure);
  await assert.rejects(replayCommand('offline', [...offlineArgs, offlineArgs[4]]), failure);
  await assert.rejects(
    replayCommand('offline', [graphFile, phoneFile, `../${name}`, consent]),
    failure,
  );

  const [offline, rolling, phone] = await Promise.all([
    replayCommand('offline', [...offlineArgs, '--inspect-pieces=1']),
    replayCommand('rolling', [graphFile, phoneFile, policyFile, rollingName, consent]),
    replayCommand('phone', [bundleFile, phoneFile, consent]),
  ]);
  for (const result of [offline, rolling, phone]) {
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /"(?:latitude|longitude|coords|coordinates|x|y)"/);
  }
  assert.equal(JSON.parse(offline.stdout).observations, 41);
  assert.equal(JSON.parse(offline.stdout).pilotGatePassed, false);
  assert.equal(JSON.parse(rolling.stdout).rawEvents, 41);
  assert.equal(JSON.parse(phone.stdout).rawEvents, 41);
  assert.deepEqual((await readdir(offlineOutput)).sort(), [
    'avoiding-routes.geojson',
    'best-route.geojson',
    'coverage.geojson',
    'match.json',
    'summary.json',
  ]);
  assert.deepEqual((await readdir(rollingOutput)).sort(), ['streaming.json', 'summary.json']);
  const route = JSON.parse(await readFile(path.join(offlineOutput, 'best-route.geojson'), 'utf8'));
  assert.equal(route.type, 'FeatureCollection');
  assert.equal(route.features[0].geometry.type, 'LineString');
  const coverage = JSON.parse(await readFile(path.join(offlineOutput, 'coverage.geojson'), 'utf8'));
  assert.ok(coverage.features.length > 0);
  assert.equal(coverage.features[0].properties.adjacentPathMapped, false);

  const summary = path.join(offlineOutput, 'summary.json');
  const original = await readFile(summary, 'utf8');
  await assert.rejects(replayCommand('offline', offlineArgs), failure);
  assert.equal(await readFile(summary, 'utf8'), original);
});
