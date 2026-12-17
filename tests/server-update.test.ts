import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmod,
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
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const updater = new URL('../tools/deployment/update-server.sh', import.meta.url);

test(
  'systemd updater verifies, backs up WAL data, waits for readiness and rotates safely',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const host = await mkdtemp(join(tmpdir(), 'pathmark-update-test-'));
    t.after(() => rm(host, { recursive: true, force: true }));
    const root = join(host, 'opt');
    const current = join(root, 'current');
    const old = join(root, 'releases', 'old');
    const backups = join(host, 'backups');
    const database = join(host, 'pathmark.sqlite');
    const config = join(host, 'server.env');
    const bin = join(host, 'bin');
    for (const dir of [old, bin, backups]) await mkdir(dir, { recursive: true });
    await symlink(old, current);
    const oldConfig = `# Preserved settings\nDATABASE_PATH=${database}\nPORT=8123\nBOOTSTRAP_ADMIN_SUBJECT=synthetic-private-value\n`;
    await writeFile(config, oldConfig, { mode: 0o600 });
    await writeFile(
      join(old, 'release-config.json'),
      JSON.stringify({
        webOrigin: 'https://legacy.example.invalid',
        osmImportRegion: 'continent/legacy-region',
      }),
    );
    await writeFile(join(backups, 'manual.sqlite'), 'manual backup');
    const db = new DatabaseSync(database);
    // Keep the source connection open to simulate committed data left in the WAL after a stop.
    t.after(() => db.close());
    db.exec(
      'PRAGMA journal_mode=WAL; CREATE TABLE fixture(value); INSERT INTO fixture VALUES (41)',
    );

    const runner = join(host, 'update.sh');
    await writeFile(
      runner,
      (await readFile(updater, 'utf8'))
        .replace('root=/opt/pathmark', `root=${root}`)
        .replace('config=/etc/pathmark/server.env', `config=${config}`)
        .replace('database=/var/lib/pathmark/pathmark.sqlite', `database=${database}`)
        .replace('backups=/var/backups/pathmark', `backups=${backups}`)
        .replace('SECONDS + 60', 'SECONDS + 2')
        .replace('$owner == 0', `$owner == ${process.getuid!()}`),
    );
    const shims = {
      sudo: `
if [[ $1 == -v ]]; then exit 0; fi
if [[ $1 == install && $2 == -d ]]; then shift; exec install -d -m 0700 -- "\${@: -1}"; fi
exec "$@"`,
      gh: `
if [[ $1 == api ]]; then
  case "$*" in
    'api --hostname github.com repos/example-owner/pathmark --jq .default_branch // empty')
      echo release-branch ;;
    'api --hostname github.com --method GET --paginate repos/example-owner/pathmark/actions/workflows/build-server.yml/runs -f branch=release-branch -f status=success -f per_page=100 --jq .workflow_runs[].id')
      printf '%s\\n' 6 5 4 3 ;;
    *'/actions/runs/6/artifacts -f name=pathmark-server-6'*|*'/actions/runs/5/artifacts -f name=pathmark-server-5'*)
      [[ $MODE != lookup-failed ]] || exit 1
      echo false ;;
    *'/actions/runs/4/artifacts -f name=pathmark-server-4'*|*'/actions/runs/3/artifacts -f name=pathmark-server-3'*)
      if [[ $MODE == no-artifact ]]; then echo false; else echo true; fi ;;
    *) echo "Unexpected GitHub API call: $*" >&2; exit 1 ;;
  esac
  exit 0
fi
[[ $MODE != no-download && $1 == run && $2 == download && $5 == example-owner/pathmark && $7 == "pathmark-server-$3" ]] || exit 1
work="\${@: -1}"
mkdir -p "$work/content/apps/api/src"
touch "$work/content/release.mjs" "$work/content/apps/api/src/main.mjs"
if [[ $MODE == unhealthy || $MODE == healthy ]]; then
  mkdir -p "$work/content/apps/web/dist/client"
  touch "$work/content/apps/web/dist/client/pathmark-public.cjs"
fi
if [[ $MODE == incomplete ]]; then rm "$work/content/apps/api/src/main.mjs"; fi
(cd "$work" && tar -czf pathmark-server.tar.gz -C content . && sha256sum pathmark-server.tar.gz > pathmark-server-SHA256SUMS.txt)
if [[ $MODE == bad-checksum ]]; then echo corrupt >> "$work/pathmark-server.tar.gz"; fi`,
      systemctl: `
case "$1 $2" in
  'show --property=ExecStart') printf '{ path=%s ; argv[]=%s %s/release.mjs start --systemd ; }\\n' "$NODE" "$NODE" "$CURRENT" ;;
  'show --property=DropInPaths'|'is-active --quiet') ;;
  *) echo "$1" >> "$HOST/events" ;;
esac`,
      curl: `
[[ "\${@: -1}" == http://127.0.0.1:8123/health ]] || exit 1
echo probe >> "$HOST/events"
if [[ $MODE == unhealthy || ! -f $HOST/probed ]]; then
  touch "$HOST/probed"
  echo 503
else
  echo 200
fi`,
    };
    for (const [name, body] of Object.entries(shims)) {
      const path = join(bin, name);
      await writeFile(path, `#!/usr/bin/env bash\nset -eu\n${body}\n`);
      await chmod(path, 0o755);
    }
    const runArgs = (args: string[], mode = 'healthy') =>
      spawnSync('bash', [runner, ...args], {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          HOST: host,
          MODE: mode,
          PATHMARK_GITHUB_REPOSITORY: 'example-owner/pathmark',
          NODE: process.execPath,
          CURRENT: current,
          PATHMARK_WEB_ORIGIN: mode === 'unhealthy' ? 'https://ignored.example.invalid' : '',
          PATHMARK_OPERATOR_NAME: mode === 'migration' ? 'Synthetic operator' : '',
          PATHMARK_CONTACT_EMAIL: mode === 'migration' ? 'contact@example.invalid' : '',
          PATHMARK_OSM_IMPORT_REGION: mode === 'unhealthy' ? 'continent/ignored-region' : undefined,
        },
        encoding: 'utf8',
      });
    const run = (id: number, mode = 'healthy', action?: 'stage' | 'activate') =>
      runArgs(
        [...(action ? [action] : []), String(id), ...(action === 'stage' ? [] : ['1'])],
        mode,
      );
    const names = async () => (await readdir(backups)).filter((name) => name !== 'manual.sqlite');

    assert.equal(runArgs(['latest', '0']).status, 2);
    const unavailable = runArgs(['latest'], 'no-artifact');
    assert.equal(unavailable.status, 1);
    assert.match(unavailable.stderr, /No successful server build/);
    const lookupFailed = runArgs(['latest'], 'lookup-failed');
    assert.equal(lookupFailed.status, 1);
    assert.match(lookupFailed.stderr, /Could not check the server artifact for run 6/);

    assert.notEqual(run(1, 'bad-checksum', 'stage').status, 0);
    assert.match(run(1, 'incomplete', 'stage').stderr, /missing the server launcher or API/);
    assert.deepEqual(await readdir(join(root, 'releases')), ['old']);
    assert.equal(await readlink(current), old);
    await assert.rejects(stat(join(host, 'events')), { code: 'ENOENT' });

    const missing = run(2, 'no-download', 'activate');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /No staged release/);
    const staged = run(2, 'healthy', 'stage');
    assert.equal(staged.status, 0, staged.stderr);
    const readyRelease = join(root, 'releases', 'pathmark-2');
    const marker = join(readyRelease, '.pathmark-staged');
    assert.match(staged.stdout, /The running service was not changed/);
    assert.equal(await readlink(current), old);
    assert.equal((await stat(marker)).mode & 0o777, 0o444);
    assert.deepEqual(await names(), []);
    assert.notEqual(run(2, 'no-download', 'stage').status, 0);
    assert.notEqual(run(2, 'no-download').status, 0);
    await chmod(readyRelease, 0o775);
    const unsafe = run(2, 'no-download', 'activate');
    assert.notEqual(unsafe.status, 0);
    assert.match(unsafe.stderr, /not writable by group or others/);
    await chmod(readyRelease, 0o755);
    await assert.rejects(stat(join(host, 'events')), { code: 'ENOENT' });
    const publicRenderer = join(readyRelease, 'apps/web/dist/client');
    await mkdir(publicRenderer, { recursive: true });
    await writeFile(join(publicRenderer, 'pathmark-public.cjs'), '// synthetic fixture');
    const needsHostSettings = run(2, 'no-download', 'activate');
    assert.equal(needsHostSettings.status, 1);
    assert.match(needsHostSettings.stderr, /Missing OPERATOR_NAME, CONTACT_EMAIL/);
    assert.equal(await readlink(current), old);
    await assert.rejects(stat(join(host, 'events')), { code: 'ENOENT' });
    assert.equal(await readFile(config, 'utf8'), oldConfig);
    const legacyFile = join(old, 'release-config.json');
    const legacyMetadata = await readFile(legacyFile, 'utf8');
    await writeFile(legacyFile, JSON.stringify({ webOrigin: 'https://legacy.example.invalid' }));
    const needsRegion = run(2, 'migration', 'activate');
    assert.equal(needsRegion.status, 1);
    assert.match(needsRegion.stderr, /Missing OSM_IMPORT_REGION/);
    assert.equal(await readFile(config, 'utf8'), oldConfig);
    assert.equal(await readlink(current), old);
    await assert.rejects(stat(join(host, 'events')), { code: 'ENOENT' });
    await writeFile(legacyFile, legacyMetadata);
    // Activation backs up the latest database, including writes made after staging.
    db.exec('UPDATE fixture SET value = 42');
    const first = run(2, 'migration', 'activate');
    assert.equal(first.status, 0, first.stderr);
    assert.equal(await readFile(join(host, 'events'), 'utf8'), 'stop\nstart\nprobe\nprobe\n');
    const migrated = await readFile(config, 'utf8');
    assert.ok(migrated.startsWith(oldConfig));
    assert.match(migrated, /WEB_ORIGIN="https:\/\/legacy\.example\.invalid"/);
    assert.match(migrated, /OSM_IMPORT_REGION="continent\/legacy-region"/);
    assert.match(migrated, /OPERATOR_NAME="Synthetic operator"/);
    assert.match(migrated, /CONTACT_EMAIL="contact@example.invalid"/);
    assert.doesNotMatch(first.stdout + first.stderr, /synthetic-private-value/);
    assert.equal((await stat(config)).mode & 0o777, 0o600);
    const [saved] = await names();
    assert.ok(saved);
    const copy = new DatabaseSync(join(backups, saved));
    try {
      assert.deepEqual(copy.prepare('SELECT value FROM fixture').get()?.value, 42);
    } finally {
      copy.close();
    }
    assert.equal((await stat(join(backups, saved))).mode & 0o777, 0o600);
    assert.match(run(2, 'no-download', 'activate').stderr, /already active/);
    await assert.rejects(stat(marker), { code: 'ENOENT' });

    const failed = run(3, 'unhealthy');
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /No automatic rollback was attempted/);
    assert.equal(await readlink(current), join(root, 'releases', 'pathmark-3'));
    assert.equal((await names()).length, 2);
    assert.equal(await readFile(config, 'utf8'), migrated);

    const recovered = runArgs(['latest', '1']);
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stdout, /Downloading server artifact for run 4/);
    assert.equal(await readlink(current), join(root, 'releases', 'pathmark-4'));
    assert.equal(await readFile(config, 'utf8'), migrated);
    assert.match((await names()).join('\n'), /^before-\d+T\d+-run-4-[a-z0-9]+\.sqlite$/i);
    assert.equal(await readFile(join(backups, 'manual.sqlite'), 'utf8'), 'manual backup');
    assert.match(run(2, 'no-download', 'activate').stderr, /No staged release/);
  },
);
