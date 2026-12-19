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
  'systemd updater verifies releases and waits for readiness without managing backups',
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
    const existingBackups = [
      'before-20260101T000000000000000-run-1-AbCdEf12.sqlite',
      'manual.sqlite',
    ];
    for (const name of existingBackups) await writeFile(join(backups, name), name);
    const db = new DatabaseSync(database);
    // Keep the connection open so committed writes remain in the WAL during the update.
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
exec "$@"`,
      gh: `
if [[ $1 == api ]]; then
  [[ $2 == --hostname && $3 == github.com ]] || exit 1
  filter="\${@: -1}"
  [[ $filter == *'test("^pathmark-server-[1-9][0-9]*$")'* &&
     $filter == *'(.tag_name | ltrimstr("pathmark-server-")) as $number'* &&
     $filter == *'contains("(server workflow run number " + $number + ").")'* ]] || exit 1
  if [[ $4 == --paginate ]]; then
    [[ $# == 7 && $5 == 'repos/example-owner/pathmark/releases?per_page=100' && $6 == --jq ]] || exit 1
    [[ $filter == *'.draft == false and .prerelease == false and .published_at != null'* &&
       $filter == *'.name == "pathmark-server.tar.gz" and .state == "uploaded"'* &&
       $filter == *'.name == "pathmark-server-SHA256SUMS.txt" and .state == "uploaded"'* ]] || exit 1
    # Mock gh's filtered TSV, in API order (not publication order).
    case $MODE in
      legacy-only|no-release) ;;
      lookup-failed) exit 1 ;;
      *) printf '%s\\t%s\\n' 2026-12-14T17:00:00Z pathmark-server-3 2026-12-16T17:00:00Z pathmark-server-4 ;;
    esac
  else
    [[ $# == 6 && $4 =~ ^repos/example-owner/pathmark/releases/tags/(pathmark-server-[1-9][0-9]*)$ &&
       $5 == --jq && $filter == *'| .tag_name' ]] || exit 1
    tag="\${BASH_REMATCH[1]}"
    if [[ $tag != pathmark-server-12345678901 ]]; then echo "$tag"; fi
  fi
  exit 0
fi
[[ $MODE != no-download && $# == 11 && $1 == release && $2 == download &&
   $3 =~ ^pathmark-server-[1-9][0-9]*$ && $4 == --repo && $5 == github.com/example-owner/pathmark &&
   $6 == --dir && $8 == --pattern && $9 == pathmark-server.tar.gz &&
   \${10} == --pattern && \${11} == pathmark-server-SHA256SUMS.txt ]] || exit 1
work="$7"
mkdir -p "$work/content/apps/api/src"
touch "$work/content/release.mjs" "$work/content/apps/api/src/main.mjs"
if [[ $MODE == unhealthy || $MODE == healthy ]]; then
  mkdir -p "$work/content/apps/web/dist/client"
  touch "$work/content/apps/web/dist/client/pathmark-public.cjs"
fi
if [[ $MODE == incomplete ]]; then rm "$work/content/apps/api/src/main.mjs"; fi
(cd "$work" && tar -czf pathmark-server.tar.gz -C content . && sha256sum pathmark-server.tar.gz > pathmark-server-SHA256SUMS.txt)
if [[ $MODE == bad-checksum ]]; then echo corrupt >> "$work/pathmark-server.tar.gz"; fi
if [[ $MODE == missing-checksum ]]; then rm "$work/pathmark-server-SHA256SUMS.txt"; fi`,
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
      runArgs([...(action ? [action] : []), String(id)], mode);
    const assertBackupsUnchanged = async () => {
      assert.deepEqual((await readdir(backups)).sort(), existingBackups);
      for (const name of existingBackups) {
        assert.equal(await readFile(join(backups, name), 'utf8'), name);
      }
    };

    for (const args of [
      ['latest', '5'],
      ['2', '5'],
      ['activate', '2', '5'],
    ]) {
      assert.equal(runArgs(args).status, 2);
    }
    for (const mode of ['no-release', 'legacy-only']) {
      const unavailable = runArgs(['latest'], mode);
      assert.equal(unavailable.status, 1);
      assert.match(unavailable.stderr, /No published run-number server release/);
    }
    const legacy = run(12345678901, 'no-download', 'stage');
    assert.equal(legacy.status, 1);
    assert.match(legacy.stderr, /does not use a workflow run number/);
    assert.doesNotMatch(legacy.stdout, /Downloading/);
    const lookupFailed = runArgs(['latest'], 'lookup-failed');
    assert.equal(lookupFailed.status, 1);
    assert.match(lookupFailed.stderr, /Could not list server releases/);

    assert.notEqual(run(1, 'bad-checksum', 'stage').status, 0);
    assert.match(run(1, 'missing-checksum', 'stage').stderr, /missing the archive or checksum/);
    assert.match(
      run(1, 'no-download', 'stage').stderr,
      /Could not download server release pathmark-server-1/,
    );
    assert.match(run(1, 'incomplete', 'stage').stderr, /missing the server launcher or API/);
    assert.deepEqual(await readdir(join(root, 'releases')), ['old']);
    assert.equal(await readlink(current), old);
    await assert.rejects(stat(join(host, 'events')), { code: 'ENOENT' });

    const oldStage = join(root, 'releases', 'pathmark-12345678901');
    await mkdir(oldStage);
    await writeFile(join(oldStage, '.pathmark-staged'), '', { mode: 0o444 });
    assert.match(run(12345678901, 'no-download', 'activate').stderr, /No staged release/);
    await rm(oldStage, { recursive: true });

    const missing = run(2, 'no-download', 'activate');
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /No staged release/);
    const staged = run(2, 'healthy', 'stage');
    assert.equal(staged.status, 0, staged.stderr);
    const readyRelease = join(root, 'releases', 'pathmark-2');
    const marker = join(readyRelease, '.pathmark-staged-run-number');
    assert.match(staged.stdout, /The running service was not changed/);
    assert.equal(await readlink(current), old);
    assert.equal((await stat(marker)).mode & 0o777, 0o444);
    await assertBackupsUnchanged();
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
    // Activation must leave writes made after staging in the live database.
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
    assert.equal(db.prepare('SELECT value FROM fixture').get()?.value, 42);
    await assertBackupsUnchanged();
    assert.match(run(2, 'no-download', 'activate').stderr, /already active/);
    await assert.rejects(stat(marker), { code: 'ENOENT' });

    const failed = run(3, 'unhealthy');
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /No automatic rollback was attempted/);
    assert.match(failed.stderr, /Previous release: .*pathmark-2/);
    assert.equal(await readlink(current), join(root, 'releases', 'pathmark-3'));
    await assertBackupsUnchanged();
    assert.equal(await readFile(config, 'utf8'), migrated);

    const recovered = runArgs(['latest']);
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stdout, /Downloading server release pathmark-server-4/);
    assert.equal(await readlink(current), join(root, 'releases', 'pathmark-4'));
    assert.equal(await readFile(config, 'utf8'), migrated);
    await assertBackupsUnchanged();
    assert.match(run(2, 'no-download', 'activate').stderr, /No staged release/);
  },
);

test(
  'updater refreshes only its own file after a valid download',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const host = await mkdtemp(join(tmpdir(), 'pathmark-update-self-test-'));
    t.after(() => rm(host, { recursive: true, force: true }));
    const install = join(host, 'operator tools');
    const runner = join(install, 'update-server.sh');
    const original = await readFile(updater, 'utf8');
    const fresh = '#!/usr/bin/env bash\nexit 42\n';
    await mkdir(install);
    await writeFile(runner, original);
    await chmod(runner, 0o750);
    await writeFile(join(host, 'fresh.sh'), fresh);
    await writeFile(
      join(host, 'gh'),
      `#!/usr/bin/env bash
set -eu
[[ $* == 'api --hostname github.com -H Accept: application/vnd.github.raw+json repos/example-owner/pathmark/contents/tools/deployment/update-server.sh' ]] || exit 1
case $MODE in
  partial) cat "$HOST/fresh.sh"; exit 1 ;;
  not-script) echo '{}' ;;
  invalid) printf '%s\\n' '#!/usr/bin/env bash' 'if true; then' ;;
  success) cat "$HOST/fresh.sh" ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o755 },
    );
    for (const name of ['sudo', 'systemctl']) {
      await writeFile(join(host, name), '#!/bin/sh\ntouch "$HOST/service-called"\nexit 1\n', {
        mode: 0o755,
      });
    }
    const run = (mode: string, args = ['update', 'update-server']) =>
      spawnSync('bash', [runner, ...args], {
        cwd: host,
        env: {
          ...process.env,
          PATH: `${host}:${process.env.PATH}`,
          HOST: host,
          MODE: mode,
          PATHMARK_GITHUB_REPOSITORY: 'example-owner/pathmark',
        },
        encoding: 'utf8',
      });

    assert.equal(run('success', ['update', 'other']).status, 2);
    for (const mode of ['partial', 'not-script', 'invalid']) {
      const failed = run(mode);
      assert.equal(failed.status, 1, failed.stderr);
      assert.match(failed.stderr, /The current copy was not changed/);
      assert.equal(await readFile(runner, 'utf8'), original);
      assert.deepEqual(await readdir(install), ['update-server.sh']);
    }

    const refreshed = run('success');
    // The download exits 42 if executed, so success confirms it was only installed.
    assert.equal(refreshed.status, 0, refreshed.stderr);
    assert.match(refreshed.stdout, /Review it before running it/);
    assert.equal(await readFile(runner, 'utf8'), fresh);
    assert.equal((await stat(runner)).mode & 0o777, 0o750);
    assert.deepEqual(await readdir(install), ['update-server.sh']);
    await assert.rejects(stat(join(host, 'service-called')), { code: 'ENOENT' });
  },
);
