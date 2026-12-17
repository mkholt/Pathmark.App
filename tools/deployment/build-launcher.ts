import { build } from 'esbuild';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('./release.ts', import.meta.url));

// Keep the installed command and systemd unit compatible with existing hosts.
// The archive ships JavaScript and needs neither this checkout nor esbuild to run.
export async function buildReleaseLauncher(directory: string) {
  await build({
    entryPoints: [launcher],
    outfile: join(directory, 'release.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    external: ['./apps/api/src/*.mjs'],
  });
}
