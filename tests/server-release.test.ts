import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { build } from 'esbuild';
import { roadIndexPath } from '../apps/api/src/osm-road-index.ts';
import { regionalSnapshotFetcher } from '../apps/api/src/osm-snapshot.ts';

import { buildReleaseLauncher } from '../tools/deployment/build-launcher.ts';
import { assertSystemdSetupHost, installService } from '../tools/deployment/systemd.ts';
import { unitText } from '../tools/deployment/systemd-units.ts';

const hostSite = {
  origin: 'https://example.invalid',
  operator: 'Synthetic & operator',
  email: 'contact@example.invalid',
  region: 'continent/test-region',
};
const siteEnv = {
  WEB_ORIGIN: hostSite.origin,
  OPERATOR_NAME: hostSite.operator,
  CONTACT_EMAIL: hostSite.email,
};
const siteFlags = [
  '--web-origin',
  hostSite.origin,
  '--operator-name',
  hostSite.operator,
  '--contact-email',
  hostSite.email,
  '--osm-import-region',
  hostSite.region,
];
const siteLines = Object.entries(siteEnv)
  .map(([key, value]) => `${key}="${value}"\n`)
  .join('');

test('release setup creates reusable private host configuration and never replaces it', async (t) => {
  const host = await mkdtemp(join(tmpdir(), 'pathmark-release-cli-'));
  t.after(() => rm(host, { recursive: true, force: true }));
  const releases = join(host, 'releases');
  const first = join(releases, 'first');
  const next = join(releases, 'next');
  for (const release of [first, next]) {
    await mkdir(release, { recursive: true });
    await buildReleaseLauncher(release);
  }
  const config = join(host, 'etc', 'server.env');
  const database = join(host, 'data', 'path with spaces #1.sqlite');
  const run = (release: string, ...args: string[]) =>
    spawnSync(process.execPath, [join(release, 'release.mjs'), ...args, '--config', config], {
      cwd: host,
      encoding: 'utf8',
    });
  assert.match(run(first, 'setup').stderr, /Pass --database/);
  for (const value of [
    ':memory:',
    'relative.sqlite',
    first,
    config,
    join(next, 'database.sqlite'),
  ]) {
    assert.equal(run(first, 'setup', '--database', value).status, 1, 'Unsafe path accepted.');
    await assert.rejects(stat(config), { code: 'ENOENT' });
  }
  if (process.platform !== 'win32') {
    const linked = join(host, 'linked');
    await symlink(next, linked, 'dir');
    assert.match(
      run(first, 'setup', '--database', join(linked, 'data.sqlite')).stderr,
      /outside the release directories/,
    );
  }
  assert.match(run(first, 'setup', '--database', database).stderr, /Pass --web-origin/);
  assert.match(
    run(first, 'setup', '--database', database, ...siteFlags.slice(0, -2)).stderr,
    /--osm-import-region/,
  );
  assert.equal(run(first, 'setup', '--database', database, ...siteFlags).status, 0);
  assert.deepEqual(
    { ...parseEnv(await readFile(config, 'utf8')) },
    { DATABASE_PATH: database, ...siteEnv, OSM_IMPORT_REGION: hostSite.region },
  );
  assert.ok((await stat(join(host, 'data'))).isDirectory());
  if (process.platform !== 'win32') assert.equal((await stat(config)).mode & 0o777, 0o600);
  // Existing operator settings survive a release switch and are not printed.
  const contents =
    (await readFile(config, 'utf8')) + 'BOOTSTRAP_ADMIN_SUBJECT=synthetic-private-input\n';
  await writeFile(config, contents);
  const reuse = run(next, 'setup');
  assert.equal(reuse.status, 0);
  assert.doesNotMatch(reuse.stdout + reuse.stderr, /synthetic-private-input/);
  assert.match(
    run(next, 'setup', '--database', join(host, 'wrong.sqlite')).stderr,
    /already uses a different database/,
  );
  assert.equal(await readFile(config, 'utf8'), contents);
  const legacy = `# keep this comment\nDATABASE_PATH="${database}"\nBOOTSTRAP_ADMIN_SUBJECT=synthetic-private-input\n`;
  await writeFile(config, legacy);
  const migrate = run(next, 'setup', ...siteFlags);
  assert.equal(migrate.status, 0, migrate.stderr);
  const migrated = await readFile(config, 'utf8');
  assert.ok(migrated.startsWith(legacy));
  assert.equal(parseEnv(migrated).OSM_IMPORT_REGION, 'continent/test-region');
  assert.equal(run(next, 'setup', '--osm-import-region', 'continent/other').status, 0);
  assert.equal(await readFile(config, 'utf8'), migrated);
});

test('the release derives matching paths for API startup and refresh from the host OSM region', async (t) => {
  if (process.platform === 'win32')
    return t.skip('The downloadable snapshot refresh targets Linux');
  const host = await mkdtemp(join(tmpdir(), 'pathmark-regional-build-test-'));
  t.after(() => rm(host, { recursive: true, force: true }));
  const release = join(host, 'releases', 'one');
  const config = join(host, 'server.env');
  const snapshot = {
    url: 'https://download.geofabrik.de/continent/test-region-latest.osm.pbf',
    path: '/var/lib/pathmark/osm-continent__test-region.osm.pbf',
  };
  await mkdir(join(release, 'apps', 'api', 'src'), { recursive: true });
  await buildReleaseLauncher(release);
  await writeFile(
    join(release, 'release-config.json'),
    JSON.stringify({
      googleClientId: 'synthetic-client',
    }),
  );
  await writeFile(
    config,
    `DATABASE_PATH=${join(host, 'data.sqlite')}\n${siteLines}OSM_IMPORT_REGION=continent/test-region\nOSM_IMPORT_SNAPSHOT_URL=https://example.invalid/old.osm.pbf\nOSM_IMPORT_SNAPSHOT_PATH=${join(host, 'old', 'old.osm.pbf')}\n`,
    { mode: 0o600 },
  );
  await writeFile(
    join(release, 'apps', 'api', 'src', 'main.mjs'),
    `console.log(process.env.OSM_IMPORT_SNAPSHOT_URL); console.log(process.env.OSM_IMPORT_SNAPSHOT_PATH);`,
  );
  await writeFile(
    join(release, 'refresh-osm-snapshot.sh'),
    `printf '%s\\n' "$OSM_IMPORT_SNAPSHOT_URL" "$1" "$2"\n`,
  );
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(release, 'release.mjs'), ...args], {
      encoding: 'utf8',
    });
  for (const args of [
    ['start', '--config', config],
    ['refresh-osm', '--config', config, '--index-only'],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n').slice(0, 2), [snapshot.url, snapshot.path]);
    if (args[0] === 'refresh-osm') assert.ok(result.stdout.trim().endsWith('--index-only'));
  }
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace(
      'OSM_IMPORT_REGION=continent/test-region',
      'OSM_IMPORT_REGION=',
    ),
  );
  const unconfigured = run('start', '--config', config);
  assert.equal(unconfigured.status, 1);
  assert.match(unconfigured.stderr, /OSM_IMPORT_REGION/);
  assert.match(run('check-config', '--config', config).stderr, /OSM_IMPORT_REGION/);
  const noRefresh = run('refresh-osm', '--config', config);
  assert.equal(noRefresh.status, 1);
  assert.match(noRefresh.stderr, /OSM_IMPORT_REGION/);
});

test('systemd setup accepts Node 24 and 26 and still requires Linux and root', async () => {
  const host = { platform: 'linux', uid: 0, nodeVersion: '26.0.0' };
  assert.doesNotThrow(() => assertSystemdSetupHost(host));
  assert.doesNotThrow(() => assertSystemdSetupHost({ ...host, nodeVersion: '24.0.0' }));
  for (const nodeVersion of ['22.0.0', '25.0.0', '27.0.0']) {
    assert.throws(() => assertSystemdSetupHost({ ...host, nodeVersion }), {
      message: `Systemd setup requires system-wide Node 24 or 26; found Node ${nodeVersion}.`,
    });
  }
  assert.throws(() => assertSystemdSetupHost({ ...host, uid: 1000 }), /sudo/);
  assert.throws(() => assertSystemdSetupHost({ ...host, platform: 'darwin' }), /Linux/);
});

test('systemd setup preserves the database and adopts only the documented service', async (t) => {
  if (process.platform !== 'linux') return t.skip('systemd is Linux-only');
  const host = await mkdtemp(join(tmpdir(), 'pathmark-systemd-test-'));
  t.after(() => rm(host, { recursive: true, force: true }));
  const paths = {
    releases: join(host, 'releases'),
    current: join(host, 'current'),
    config: join(host, 'etc', 'server.env'),
    database: join(host, 'state', 'pathmark.sqlite'),
    unit: join(host, 'systemd', 'pathmark.service'),
  };
  const release = join(paths.releases, 'one');
  const next = join(paths.releases, 'two');
  await Promise.all(
    [release, next, join(host, 'systemd'), join(host, 'state')].map((dir) =>
      mkdir(dir, { recursive: true }),
    ),
  );
  const osmSnapshotPath = join(host, 'state', 'osm-continent__test-region.osm.pbf');
  await writeFile(join(release, 'refresh-osm-snapshot.sh'), '# synthetic fixture');
  await writeFile(join(release, 'build-osm-road-index.mjs'), '// synthetic fixture');
  await writeFile(roadIndexPath(osmSnapshotPath), 'synthetic index');
  await writeFile(paths.database, 'synthetic existing data');
  const calls: string[][] = [];
  const options = {
    release,
    node: '/usr/bin/node',
    paths,
    uid: process.getuid!(),
    requestSite: async () => hostSite,
    resolveSnapshot: async () => osmSnapshotPath,
    userExists: async () => false,
    run: async (...args: string[]) => {
      calls.push(args);
    },
  };
  const missingTools = ['curl', 'osmium', 'flock'];
  const checkedTools: string[] = [];
  await assert.rejects(
    installService({
      ...options,
      requestSite: async () => assert.fail('Setup should not prompt with missing tools.'),
      run: async (command, ...args) => {
        assert.equal(command, '/usr/bin/env');
        assert.equal(args[0], 'PATH=/usr/local/bin:/usr/bin:/bin');
        const tool = args.at(-1)!;
        checkedTools.push(tool);
        if (tool !== 'curl') throw new Error('Not installed');
      },
    }),
    /Missing required OSM refresh tools: osmium \(osmium-tool\), flock \(util-linux\)\./,
  );
  assert.deepEqual(checkedTools, missingTools);
  for (const path of [
    paths.config,
    paths.unit,
    paths.current,
    join(dirname(paths.unit), 'pathmark-osm-snapshot.timer'),
  ])
    await assert.rejects(stat(path), { code: 'ENOENT' });
  assert.equal(await readFile(paths.database, 'utf8'), 'synthetic existing data');
  await installService(options);
  const unit = await readFile(paths.unit, 'utf8');
  assert.ok(unit.includes(`ExecStart=/usr/bin/node ${paths.current}/release.mjs start --systemd`));
  assert.ok(unit.includes(`EnvironmentFile=${paths.config}`));
  assert.match(unit, /^User=pathmark$/m);
  assert.match(unit, /^StateDirectory=pathmark$/m);
  assert.match(unit, /^ProtectSystem=strict$/m);
  assert.equal((await stat(paths.config)).mode & 0o777, 0o600);
  assert.deepEqual(
    calls.map((call) => (call[0] === '/usr/bin/env' ? [call[0], call.at(-1)] : call.slice(0, 2))),
    [
      ['/usr/bin/env', 'curl'],
      ['/usr/bin/env', 'osmium'],
      ['/usr/bin/env', 'flock'],
      ['systemctl', 'show'],
      ['useradd', '--system'],
      ['systemctl', 'daemon-reload'],
      ['systemctl', 'enable'],
      ['systemctl', 'enable'],
    ],
  );
  assert.deepEqual(calls.at(-2), ['systemctl', 'enable', '--now', 'pathmark.service']);
  assert.deepEqual(calls.at(-1), ['systemctl', 'enable', '--now', 'pathmark-osm-snapshot.timer']);

  const config =
    'BOOTSTRAP_ADMIN_SUBJECT=synthetic-private-input\n' + (await readFile(paths.config, 'utf8'));
  const reuse = { ...options, userExists: async () => true };
  await writeFile(paths.config, config);
  await writeFile(paths.unit, unit.replace('release.mjs start --systemd', 'apps/api/src/main.mjs'));
  calls.length = 0;
  await installService(reuse);
  await installService(reuse);
  assert.ok(
    calls.every(
      (call) => ['/usr/bin/env', 'systemctl'].includes(call[0]) && !call.includes('restart'),
    ),
  );
  assert.equal(await readFile(paths.unit, 'utf8'), unit);
  assert.equal(await readFile(paths.config, 'utf8'), config);
  assert.equal(await readFile(paths.database, 'utf8'), 'synthetic existing data');

  calls.length = 0;
  await assert.rejects(
    installService({ ...reuse, release: next }),
    /Current release was not changed/,
  );
  await writeFile(paths.config, 'DATABASE_PATH=/other\n');
  await assert.rejects(installService(reuse), /Existing configuration was not changed/);
  await writeFile(paths.config, config.replace('127.0.0.1', '0.0.0.0'));
  await assert.rejects(installService(reuse), /must listen on 127.0.0.1/);
  await writeFile(paths.config, config);
  const custom = unit.replace('RestartSec=5s', 'RestartSec=10s');
  await writeFile(paths.unit, custom);
  await assert.rejects(installService(reuse), /Custom service unit was not changed/);
  assert.equal(await readFile(paths.unit, 'utf8'), custom);
  assert.equal(await readlink(paths.current), release);
  assert.deepEqual(calls, []);
});

test('nightly snapshot enrollment extends an existing managed install without replacing it', async (t) => {
  if (process.platform !== 'linux') return t.skip('systemd is Linux-only');
  const host = await mkdtemp(join(tmpdir(), 'pathmark-osm-systemd-test-'));
  t.after(() => rm(host, { recursive: true, force: true }));
  const paths = {
    releases: join(host, 'releases'),
    current: join(host, 'current'),
    config: join(host, 'etc', 'server.env'),
    database: join(host, 'state', 'pathmark.sqlite'),
    unit: join(host, 'systemd', 'pathmark.service'),
  };
  const release = join(paths.releases, 'one');
  await Promise.all(
    [release, join(host, 'state'), join(host, 'systemd')].map((dir) =>
      mkdir(dir, { recursive: true }),
    ),
  );
  await writeFile(join(release, 'refresh-osm-snapshot.sh'), '# synthetic fixture');
  await writeFile(join(release, 'build-osm-road-index.mjs'), '// synthetic fixture');
  const osmSnapshotPath = join(host, 'state', 'osm-continent__test-region.osm.pbf');
  const calls: string[][] = [];
  const options = {
    release,
    node: '/usr/bin/node',
    paths,
    uid: process.getuid!(),
    requestSite: async () => hostSite,
    resolveSnapshot: async () => osmSnapshotPath,
    userExists: async () => true,
    run: async (...args: string[]) => {
      calls.push(args);
    },
  };
  const timerPath = join(host, 'systemd', 'pathmark-osm-snapshot.timer');
  const servicePath = join(host, 'systemd', 'pathmark-osm-snapshot.service');
  await assert.rejects(stat(timerPath), { code: 'ENOENT' });
  await mkdir(join(host, 'etc'));
  const savedConfig = `DATABASE_PATH="${paths.database}"\n${siteLines}OSM_IMPORT_REGION=${hostSite.region}\nBOOTSTRAP_ADMIN_SUBJECT=synthetic-snapshot-admin\n`;
  await writeFile(paths.config, savedConfig, { mode: 0o600 });
  await writeFile(paths.database, 'synthetic existing data');
  const mainUnit = unitText(paths, '/usr/bin/node');
  await writeFile(paths.unit, mainUnit);
  await symlink(release, paths.current);
  await installService({ ...options, node: '/opt/node26/bin/node' });
  const timer = await readFile(timerPath, 'utf8');
  const service = await readFile(servicePath, 'utf8');
  assert.match(timer, /^OnCalendar=\*-\*-\* 03:25:00 UTC$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(service, /^User=pathmark$/m);
  assert.ok(
    service.includes(`ExecStart=/usr/bin/node ${paths.current}/release.mjs refresh-osm --systemd`),
  );
  assert.match(service, /^StateDirectory=pathmark$/m);
  assert.doesNotMatch(service, /ReadWritePaths=|test-region/);
  assert.deepEqual(calls.at(-2), ['systemctl', 'enable', '--now', 'pathmark-osm-snapshot.timer']);
  assert.deepEqual(calls.at(-1), [
    'systemctl',
    'start',
    '--no-block',
    'pathmark-osm-snapshot.service',
  ]);
  await writeFile(osmSnapshotPath, 'synthetic snapshot');
  await writeFile(roadIndexPath(osmSnapshotPath), 'synthetic index');
  calls.length = 0;
  await installService({ ...options, resolveSnapshot: async () => osmSnapshotPath });
  assert.ok(calls.every((args) => !args.includes('restart') && !args.includes('start')));
  assert.equal(await readFile(timerPath, 'utf8'), timer);
  assert.equal(await readFile(paths.unit, 'utf8'), mainUnit);
  assert.equal(await readFile(paths.config, 'utf8'), savedConfig);
  assert.equal(await readFile(paths.database, 'utf8'), 'synthetic existing data');
  await writeFile(timerPath, timer.replace('03:25', '04:25'));
  calls.length = 0;
  await assert.rejects(
    installService({ ...options, resolveSnapshot: async () => osmSnapshotPath }),
    /custom or insecure/,
  );
  assert.match(await readFile(timerPath, 'utf8'), /04:25/);
  assert.deepEqual(calls, []);
});

test('nightly refresh builds and atomically publishes a road index, retaining good data on failures', async (t) => {
  if (process.platform !== 'linux' || spawnSync('flock', ['--version']).status !== 0)
    return t.skip('The refresh job requires Linux flock');
  const host = await mkdtemp(join(tmpdir(), 'pathmark-osm-refresh-test-'));
  t.after(() => rm(host, { recursive: true, force: true }));
  const dest = join(host, 'region.osm.pbf');
  const bin = join(host, 'bin');
  await mkdir(bin);
  const old = new Date(Date.now() - 12 * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const fresh = new Date(Date.now() - 6 * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  await writeFile(dest, `${old}\n`);
  await writeFile(`${dest}.incoming`, 'abandoned staging data');
  await writeFile(
    join(bin, 'curl'),
    `#!/bin/sh
next=
conditional=
for arg do
  if [ "$next" = output ]; then output=$arg; next=; fi
  if [ "$arg" = --output ]; then next=output; fi
  if [ "$arg" = --time-cond ]; then conditional=yes; fi
done
[ "$conditional" = yes ] || exit 101
case "$MODE" in
  network) exit 22 ;;
  unchanged) printf 304; exit 0 ;;
  *) printf '%s\\n' "$MODE" > "$output"; printf 200 ;;
esac
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(bin, 'osmium'),
    `#!/bin/sh
kind=
for arg do
  case "$arg" in
    -j) kind=json ;;
    /*) file=$arg ;;
  esac
done
if [ "$1" = cat ]; then
  case " $* " in *' -t node -t way '*' -f opl,add_metadata=false '*) ;; *) exit 3 ;; esac
  case "$STREAM_MODE" in
    killed) echo 'raw Osmium diagnostic must not be logged' >&2; kill -KILL "$$" ;;
    empty) exit 4 ;;
  esac
  printf '%s\\n' 'n1 T x10.2 y56.4' 'n2 T x10.25 y56.45' 'w1 Thighway=residential Nn1,n2' \\
    'w2 Tbuilding=yes,not:highway=service Nn1,n99'
  [ "$STREAM_MODE" != partial ] || exit 4
elif [ "$kind" = json ]; then
  printf '{"header":{"boxes":[[8,54.5,15.3,58]],"option":{"osmosis_replication_timestamp":"%s"}}}' "$(cat "$file")"
else
  cat "$file"
fi
`,
    { mode: 0o755 },
  );
  const script = join(host, 'refresh-osm-snapshot.sh');
  await copyFile(new URL('../tools/deployment/refresh-osm-snapshot.sh', import.meta.url), script);
  await build({
    entryPoints: [
      fileURLToPath(new URL('../tools/deployment/build-osm-road-index.ts', import.meta.url)),
    ],
    outfile: join(host, 'build-osm-road-index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const run = (mode: string, indexOnly = false, streamMode = 'normal') =>
    spawnSync('/bin/sh', [script, dest, ...(indexOnly ? ['--index-only'] : [])], {
      env: {
        ...process.env,
        PATH: `${bin}:/usr/bin:/bin`,
        PATHMARK_SNAPSHOT_NODE: process.execPath,
        OSM_IMPORT_SNAPSHOT_URL: 'https://example.invalid/region.osm.pbf',
        MODE: mode,
        STREAM_MODE: streamMode,
      },
      encoding: 'utf8',
    });
  const index = roadIndexPath(dest);
  const fetcher = regionalSnapshotFetcher({ path: dest });
  const area = [10.19, 56.39, 10.26, 56.46] as const;
  // Upgrades can build the index from an existing snapshot without downloading again.
  const initial = run('network', true);
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal((await fetcher(area)).dataAsOf, new Date(old).toISOString());
  await rm(index);
  const unchanged = run('unchanged');
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.equal((await fetcher(area)).dataAsOf, new Date(old).toISOString());
  for (const mode of ['killed', 'empty', 'partial']) {
    const failedStream = run(fresh, false, mode);
    assert.equal(failedStream.status, 1, failedStream.stderr);
    assert.match(
      failedStream.stderr,
      mode === 'killed' ? /SIGKILL.*out-of-memory/ : /Osmium.*exit 4/,
    );
    assert.doesNotMatch(failedStream.stderr, /raw Osmium diagnostic|No highway ways/);
    assert.equal(await readFile(dest, 'utf8'), `${old}\n`);
    assert.equal((await fetcher(area)).dataAsOf, new Date(old).toISOString());
  }
  const success = run(fresh);
  assert.equal(success.status, 0, success.stderr);
  assert.equal(await readFile(dest, 'utf8'), `${fresh}\n`);
  assert.equal((await fetcher(area)).dataAsOf, new Date(fresh).toISOString());
  const { xml } = await fetcher(area);
  assert.match(xml, /<way id="1">/);
  assert.doesNotMatch(xml, /<way id="2">/);
  const installed = (await stat(index)).ino;
  for (const [response, exit] of [
    ['unchanged', 0],
    ['network', 1],
    ['invalid', 1],
    ['2000-01-01T00:00:00Z', 1],
    [old, 1],
  ] as const) {
    const result = run(response);
    assert.equal(result.status, exit, result.stderr);
    assert.equal(await readFile(dest, 'utf8'), `${fresh}\n`);
    assert.equal((await stat(index)).ino, installed);
  }
  await writeFile(dest, '2000-01-01T00:00:00Z\n');
  const stale = run('network', true);
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /48 hours old.*full refresh/);
  assert.equal((await stat(index)).ino, installed);
  assert.deepEqual((await readdir(host)).sort(), [
    'bin',
    'build-osm-road-index.mjs',
    'refresh-osm-snapshot.sh',
    'region.osm.pbf',
    'region.osm.pbf.lock',
    'region.osm.pbf.refresh.lock',
    'region.osm.pbf.roads-v1.sqlite',
  ]);
});
