import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readServerBuildConfig } from './build-config.ts';
import { buildReleaseLauncher } from './build-launcher.ts';
import { copyRuntimeDependencies } from './runtime-dependencies.ts';
import { supportedNodeMajors } from './systemd.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'builds/server');
const webOutput = join(root, 'apps/web/dist/client');

async function bundleApi() {
  const apiDirectory = join(root, 'apps/api');
  const api = JSON.parse(await readFile(join(apiDirectory, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const external = Object.keys(api.dependencies).filter((name) => !name.startsWith('@pathmark/'));
  await build({
    absWorkingDir: root,
    entryPoints: ['apps/api/src/main.ts'],
    outdir: join(output, 'apps/api/src'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    external,
    sourcemap: false,
    logLevel: 'warning',
  });
  return copyRuntimeDependencies(apiDirectory, join(output, 'node_modules'), external);
}

async function copyReleaseFiles() {
  await cp(webOutput, join(output, 'apps/web/dist/client'), { recursive: true });
  await buildReleaseLauncher(output);
  await build({
    entryPoints: [join(root, 'tools/deployment/build-osm-road-index.ts')],
    outfile: join(output, 'build-osm-road-index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
  });
  await cp(
    join(root, 'tools/deployment/refresh-osm-snapshot.sh'),
    join(output, 'refresh-osm-snapshot.sh'),
  );
  await cp(join(root, 'docs/deployment/artifact-README.md'), join(output, 'README.md'));
  await cp(join(root, 'apps/api/diagnostics.md'), join(output, 'diagnostics.md'));
}

async function writeJson(name: string, data: object) {
  await writeFile(join(output, name), JSON.stringify(data, null, 2) + '\n');
}

async function main() {
  const publicConfig = readServerBuildConfig(process.env);
  await mkdir(join(root, 'builds'), { recursive: true });
  // Refuse to mix releases or carry stale dependencies into a download.
  await mkdir(output);
  const dependencyPackages = await bundleApi();
  await copyReleaseFiles();
  await writeJson('package.json', {
    name: 'pathmark-server',
    private: true,
    type: 'module',
    engines: { node: supportedNodeMajors.map((major) => `${major}.x`).join(' || ') },
    scripts: {
      setup: 'node release.mjs setup',
      start: 'node release.mjs start',
    },
  });
  await writeJson('release-config.json', publicConfig);
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (revision.status !== 0) throw new Error('Cannot identify source revision.');
  await writeJson('build-info.json', {
    schemaVersion: 1,
    sourceRevision: revision.stdout.trim(),
    nodeMajor: 24,
    supportedNodeMajors,
    dependencyPackages,
    builtAtUtc: new Date().toISOString(),
    runtimeSecretsIncluded: false,
  });
  console.log(
    'Compiled server: builds/server (Node 24 or 26; no install/build needed on the host).',
  );
}

await main();
