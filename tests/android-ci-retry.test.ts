import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const retry = fileURLToPath(new URL('../tools/android/retry-maven-rate-limit.sh', import.meta.url));
const mirror = fileURLToPath(
  new URL('../tools/android/robolectric-maven-mirror.init.gradle', import.meta.url),
);
const rateLimit =
  "Could not GET 'https://repo.maven.apache.org/maven2/example.jar'. Received status code 429 from server: Too Many Requests";

const robolectricRateLimit = rateLimit.replace(
  'example.jar',
  'org/robolectric/nativeruntime-dist-compat/1.0.18/nativeruntime-dist-compat-1.0.18.jar',
);

test(
  'Android CI retries Maven Central rate limiting once and never ignores lint failures',
  { skip: process.platform === 'win32' },
  () => {
    const fixture = mkdtempSync(join(tmpdir(), 'pathmark-android-retry-'));
    try {
      writeFileSync(join(fixture, 'sleep'), '#!/bin/bash\ntest "$1" = 60\n', { mode: 0o700 });
      const gradle = `
      echo lint >> calls
      if [ "$(wc -l < calls)" -eq 1 ]; then
        printf '%s\\n' "$1" >&2
        exit "$2"
      fi
      printf '%s\\n' "\${@:4}" > retry-args
      exit "$3"
    `;
      function run(firstLog: string, firstExit: number, secondExit: number, args: string[] = []) {
        const calls = join(fixture, 'calls');
        const retryArgs = join(fixture, 'retry-args');
        writeFileSync(calls, '');
        writeFileSync(retryArgs, '');
        const result = spawnSync(
          'bash',
          [retry, 'bash', '-c', gradle, 'gradle', firstLog, String(firstExit), String(secondExit)],
          {
            cwd: fixture,
            env: { ...process.env, PATH: fixture + delimiter + process.env.PATH },
            encoding: 'utf8',
          },
        );
        assert.ifError(result.error);
        assert.deepEqual(readFileSync(retryArgs, 'utf8').split('\n').filter(Boolean), args);
        return {
          status: result.status,
          calls: readFileSync(calls, 'utf8').trim().split('\n').length,
        };
      }
      assert.deepEqual(run('', 0, 8), { status: 0, calls: 1 });
      assert.deepEqual(run('Lint found an error', 7, 0), { status: 7, calls: 1 });
      assert.deepEqual(run(rateLimit.replace('429', '403'), 7, 0), { status: 7, calls: 1 });
      assert.deepEqual(run(rateLimit, 7, 0), { status: 0, calls: 2 });
      assert.deepEqual(run(rateLimit, 7, 8), { status: 8, calls: 2 });
      assert.deepEqual(run(robolectricRateLimit, 7, 0, ['--init-script', mirror]), {
        status: 0,
        calls: 2,
      });
      assert.deepEqual(run(robolectricRateLimit, 7, 8, ['--init-script', mirror]), {
        status: 8,
        calls: 2,
      });
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  },
);
