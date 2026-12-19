import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { mobileVersion } from '../tools/deployment/build-config.cjs';
import { readAndroidBuildConfig, readServerBuildConfig } from '../tools/deployment/build-config.ts';
import { readOsmImportRegion } from '../tools/deployment/regional-snapshot-config.ts';
import { copyRuntimeDependencies } from '../tools/deployment/runtime-dependencies.ts';

const require = createRequire(import.meta.url);
test('mobile versions are injectable with safe local defaults and Android bounds', () => {
  const { version } = require('../apps/mobile/package.json') as { version: string };
  assert.deepEqual(mobileVersion({ PATHMARK_APP_VERSION: '' }), { version, versionCode: 12 });
  assert.deepEqual(
    mobileVersion({ PATHMARK_APP_VERSION: '1.2.3', PATHMARK_ANDROID_VERSION_CODE: '123' }),
    { version: '1.2.3', versionCode: 123 },
  );
  for (const code of ['0', '-1', '1.1', 'no', '2100000001', '1e2'])
    assert.throws(() => mobileVersion({ PATHMARK_ANDROID_VERSION_CODE: code }));
  assert.throws(() => mobileVersion({ PATHMARK_APP_VERSION: 'invalid' }));
});
test('artifact builds fail early on missing public settings', () => {
  const server = {
    GOOGLE_WEB_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
  };
  assert.deepEqual(readServerBuildConfig(server), {
    googleClientId: server.GOOGLE_WEB_CLIENT_ID,
  });
  assert.throws(() => readServerBuildConfig({ ...server, GOOGLE_WEB_CLIENT_ID: '' }));
  assert.throws(() =>
    readServerBuildConfig({ ...server, GOOGLE_WEB_CLIENT_ID: 'not-a-client-id' }),
  );
  for (const region of ['continent', 'continent/test-region/sub_region'])
    assert.equal(readOsmImportRegion(region), region);
  for (const region of [
    undefined,
    '',
    '/continent/region',
    'continent/../region',
    'continent//region',
    'continent/test__region',
    'continent/test-region-latest.osm.pbf',
    'https://example.invalid/extracts/test-region-latest.osm.pbf',
    'continent/test-region?key=secret',
    'continent/%2fregion',
    'continent/Region',
    'continent/test-region ',
    'r'.repeat(161),
  ])
    assert.throws(() => readOsmImportRegion(region), /OSM_IMPORT_REGION/);
  const android = {
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
    EXPO_PUBLIC_BUILD_REVISION: 'synthetic-build',
    PATHMARK_ANDROID_CERTIFICATE_SHA256: 'AB:'.repeat(31) + 'AB',
  };
  assert.deepEqual(readAndroidBuildConfig(android), {
    expectedCertificate: 'ab'.repeat(32),
    architectures: 'arm64-v8a',
    ...mobileVersion(android),
  });
  assert.equal(
    readAndroidBuildConfig({ ...android, PATHMARK_ANDROID_ARCHITECTURES: 'arm64-v8a,x86_64' })
      ?.architectures,
    'arm64-v8a,x86_64',
  );
  for (const value of ['', 'not-a-fingerprint'])
    assert.throws(
      () => readAndroidBuildConfig({ ...android, PATHMARK_ANDROID_CERTIFICATE_SHA256: value }),
      /^Error: Set PATHMARK_ANDROID_CERTIFICATE_SHA256 /,
    );
  for (const value of ['arm64', 'arm64-v8a, x86_64', 'arm64-v8a,arm64-v8a'])
    assert.throws(
      () => readAndroidBuildConfig({ ...android, PATHMARK_ANDROID_ARCHITECTURES: value }),
      /^Error: PATHMARK_ANDROID_ARCHITECTURES /,
    );
  assert.throws(() => readAndroidBuildConfig({ ...android, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: '' }));
  assert.throws(() => readAndroidBuildConfig({ ...android, EXPO_PUBLIC_BUILD_REVISION: '' }));
});
const releaseWorkflow = (file: string) =>
  readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');

const serverWorkflow = releaseWorkflow('build-server.yml');
// Preserve this existing workflow's run-number sequence for Android updates.
const androidWorkflow = releaseWorkflow('build-artifacts.yml');

test('server and Android releases are independently dispatched and publish only their own assets', () => {
  for (const [target, workflow, title, latest, paths] of [
    [
      'server',
      serverWorkflow,
      'Server archive',
      true,
      ['builds/pathmark-server.tar.gz', 'builds/pathmark-server-SHA256SUMS.txt'],
    ],
    [
      'android',
      androidWorkflow,
      'Android APK',
      false,
      [
        'builds/android/pathmark-release.apk',
        'builds/android/SHA256SUMS.txt',
        'builds/android/build-info.json',
      ],
    ],
  ] as const) {
    assert.match(workflow, /^on:\n {2}workflow_dispatch:\npermissions:\n {2}contents: read$/m);
    assert.ok(workflow.includes(`  group: downloadable-${target}-\${{ github.ref }}\n`));
    assert.deepEqual(
      [...workflow.matchAll(/^ {2}(\w+):\n {4}if:/gm)].map(([, job]) => job),
      [target],
    );
    assert.ok(
      workflow.includes(
        "    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)\n    environment: distribution\n",
      ),
    );
    assert.doesNotMatch(workflow, /^ +needs:/m);
    assert.match(workflow, /environment: distribution\n {4}permissions:\n {6}contents: write/);
    assert.equal(workflow.match(/contents: write/g)?.length, 1);
    assert.doesNotMatch(workflow, /actions\/upload-artifact@/);
    const publish = workflow.slice(workflow.lastIndexOf('      - name:'));
    assert.match(publish, /GH_TOKEN: \$\{\{ github.token \}\}/);
    assert.ok(publish.includes(`gh release create "pathmark-${target}-$GITHUB_RUN_NUMBER"`));
    assert.ok(
      publish.includes(`--repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --latest=${latest}`),
    );
    assert.ok(publish.includes(`--title "${title} $GITHUB_RUN_NUMBER"`));
    const runNumberNote =
      target === 'server' ? ' (server workflow run number $GITHUB_RUN_NUMBER)' : '';
    assert.ok(
      publish.includes(
        `--notes "Built from $GITHUB_SHA by Actions run $GITHUB_RUN_ID${runNumberNote}."`,
      ),
    );
    assert.deepEqual(
      [...publish.matchAll(/^ {12}(builds\/[^\s]+)(?: \\)?$/gm)].map(([, path]) => path),
      paths,
    );
  }
  assert.match(androidWorkflow, /GITHUB_RUN_NUMBER \+ 12/);
});

test('release workflows leave cross-app checks to repository CI', () => {
  for (const workflow of [serverWorkflow, androidWorkflow]) {
    assert.doesNotMatch(workflow, /\bpnpm (?:run )?check\b/);
  }
  assert.doesNotMatch(serverWorkflow, /apps\/mobile|@pathmark\/mobile/);
  assert.doesNotMatch(
    androidWorkflow,
    /apps\/(?:api|web|review)|@pathmark\/(?:api|web|review)|pnpm (?:run )?(?:api|web|review):/,
  );
  assert.match(releaseWorkflow('checks.yml'), /run: pnpm check\b/);
});

test('release workflows inject only their own build settings and scope signing to the Android signing step', () => {
  const guide = readFileSync(
    new URL('../docs/deployment/github-builds.md', import.meta.url),
    'utf8',
  );
  const [requiredVariables, signingSecrets, optionalVariables] = guide
    .split(/^### (?:Required|Optional) GitHub /m)
    .slice(1);
  const tableNames = (section: string) =>
    [...section.matchAll(/^\| `([A-Z_0-9]+)` +\|/gm)].map(([, name]) => name);
  const serverInjections = {
    GOOGLE_WEB_CLIENT_ID: 'vars.GOOGLE_WEB_CLIENT_ID',
  };
  const androidInjections = {
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'vars.GOOGLE_WEB_CLIENT_ID',
    EXPO_PUBLIC_BUILD_REVISION: 'vars.BUILD_REVISION || github.sha',
    PATHMARK_APP_VERSION: 'vars.APP_VERSION',
    PATHMARK_ANDROID_VERSION_CODE: 'vars.ANDROID_VERSION_CODE',
    PATHMARK_ANDROID_ARCHITECTURES: 'vars.ANDROID_ARCHITECTURES',
    PATHMARK_ANDROID_CERTIFICATE_SHA256: 'vars.ANDROID_SIGNING_CERTIFICATE_SHA256',
  };
  const signingInjections = {
    PATHMARK_ANDROID_KEYSTORE_BASE64: 'secrets.ANDROID_SIGNING_KEYSTORE_BASE64',
    PATHMARK_ANDROID_STORE_PASSWORD: 'secrets.ANDROID_SIGNING_KEYSTORE_PASSWORD',
    PATHMARK_ANDROID_KEY_ALIAS: 'secrets.ANDROID_SIGNING_KEY_ALIAS',
    PATHMARK_ANDROID_KEY_PASSWORD: 'secrets.ANDROID_SIGNING_KEY_PASSWORD',
  };
  const contextNames = (text: string, context: 'vars' | 'secrets') =>
    [
      ...new Set(
        [...text.matchAll(/\b(vars|secrets)\.([A-Z_0-9]+)/g)]
          .filter(([, source]) => source === context)
          .map(([, , name]) => name),
      ),
    ].sort();
  assert.deepEqual(
    contextNames(serverWorkflow + androidWorkflow, 'vars'),
    [...tableNames(requiredVariables), ...tableNames(optionalVariables)].sort(),
  );
  assert.deepEqual(contextNames(androidWorkflow, 'secrets'), tableNames(signingSecrets).sort());
  const [beforeSigning, afterSigningStarts] = androidWorkflow.split(
    '      - name: Build and verify APK',
  );
  const [signingStep, ...laterSteps] = afterSigningStarts.split('      - name:');
  const injections = (text: string) =>
    [...text.matchAll(/^ +([A-Z_0-9]+): \$\{\{ (.*?) \}\}$/gm)].map(([, key, expression]) => [
      key,
      expression,
    ]);
  assert.deepEqual(injections(serverWorkflow), [
    ...Object.entries(serverInjections),
    ['GH_TOKEN', 'github.token'],
  ]);
  assert.deepEqual(injections(beforeSigning), Object.entries(androidInjections));
  assert.deepEqual(injections(signingStep), Object.entries(signingInjections));
  assert.deepEqual(injections(laterSteps.join('')), [['GH_TOKEN', 'github.token']]);
  assert.doesNotMatch(serverWorkflow + beforeSigning + laterSteps.join(''), /\bsecrets\./);
});

// Synthetic installed-package graph: nested versions, cycles and missing optional dependencies.
test('production dependency packaging preserves installed versions and excludes private/dev files', async () => {
  const { mkdir, mkdtemp, writeFile, readFile, realpath, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join, dirname, resolve, relative } = await import('node:path');
  const fixture = await mkdtemp(join(tmpdir(), 'pathmark-runtime-fixture-'));
  if (
    dirname(fixture) !== resolve(tmpdir()) ||
    !fixture.startsWith(join(tmpdir(), 'pathmark-runtime-fixture-'))
  )
    throw new Error('Unsafe fixture path.');
  async function packageAt(path: string, name: string, version: string, dependencies = {}) {
    await mkdir(path, { recursive: true });
    await writeFile(
      join(path, 'package.json'),
      JSON.stringify({
        name,
        version,
        main: 'index.cjs',
        dependencies,
        devDependencies: { 'private-dev-only': '*' },
      }),
    );
    await writeFile(join(path, 'index.cjs'), `module.exports = ${JSON.stringify(version)};`);
    await writeFile(join(path, 'LICENSE'), 'Synthetic license retained.');
    await writeFile(join(path, '.env'), 'SYNTHETIC_PRIVATE=not-for-artifacts');
  }
  try {
    await writeFile(join(fixture, 'package.json'), '{}');
    const modules = join(fixture, 'node_modules');
    await packageAt(join(modules, 'pkg-a'), 'pkg-a', '1.0.0', {
      'pkg-b': '1.0.0',
      shared: '1.0.0',
    });
    await packageAt(join(modules, 'pkg-b'), 'pkg-b', '1.0.0', {
      'pkg-a': '1.0.0',
      shared: '2.0.0',
    });
    await packageAt(join(modules, 'pkg-a/node_modules/shared'), 'shared', '1.0.0');
    await packageAt(join(modules, 'shared'), 'shared', '2.0.0');
    const bMeta = join(modules, 'pkg-b/package.json');
    const meta = JSON.parse(await readFile(bMeta, 'utf8'));
    meta.optionalDependencies = { 'missing-optional': '*' };
    await writeFile(bMeta, JSON.stringify(meta));
    const destination = join(fixture, 'download/node_modules');
    assert.equal(await copyRuntimeDependencies(fixture, destination, ['pkg-a', 'pkg-b']), 4);
    const a = await realpath(join(destination, 'pkg-a'));
    const b = await realpath(join(destination, 'pkg-b'));
    assert.ok(!relative(join(fixture, 'download'), a).startsWith('..'));
    assert.equal(createRequire(join(a, 'index.cjs'))('shared'), '1.0.0');
    assert.equal(createRequire(join(b, 'index.cjs'))('shared'), '2.0.0');
    assert.equal(await realpath(join(a, 'node_modules/pkg-b')), b);
    assert.equal(await realpath(join(b, 'node_modules/pkg-a')), a);
    assert.equal(await readFile(join(a, 'LICENSE'), 'utf8'), 'Synthetic license retained.');
    await assert.rejects(readFile(join(a, '.env')));
    await assert.rejects(realpath(join(a, 'node_modules/private-dev-only')));
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test('Expo app configuration consumes the injected native version without changing application identity', () => {
  const buildConfig = require('../apps/mobile/app.config.js') as (options: { config: object }) => {
    version: string;
    android: { versionCode: number; package: string };
    scheme: string;
  };
  const previousVersion = process.env.PATHMARK_APP_VERSION;
  const previousCode = process.env.PATHMARK_ANDROID_VERSION_CODE;
  try {
    process.env.PATHMARK_APP_VERSION = '1.2.3';
    process.env.PATHMARK_ANDROID_VERSION_CODE = '123';
    const config = buildConfig({ config: {} });
    assert.equal(config.version, '1.2.3');
    assert.equal(config.android.versionCode, 123);
    assert.equal(config.android.package, 'dk.pathmark.app');
    assert.equal(config.scheme, 'pathmark');
  } finally {
    if (previousVersion === undefined) delete process.env.PATHMARK_APP_VERSION;
    else process.env.PATHMARK_APP_VERSION = previousVersion;
    if (previousCode === undefined) delete process.env.PATHMARK_ANDROID_VERSION_CODE;
    else process.env.PATHMARK_ANDROID_VERSION_CODE = previousCode;
  }
});
