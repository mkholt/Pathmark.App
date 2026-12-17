import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { decodeGraph } from '../../packages/graph-codec/src/index.ts';
import type { ReviewedPathCoverage } from '../../packages/offline-matcher/src/coverage-relevance.ts';

const workspace = fileURLToPath(new URL('../../', import.meta.url));

export async function readGraphOrBundle(file: string) {
  const json = JSON.parse(await readFile(file, 'utf8')) as { graph?: unknown };
  return decodeGraph(JSON.stringify(json.graph ?? json));
}

export async function readCoveragePolicy(file: string) {
  // The matcher checks the policy against the loaded graph before using it.
  return JSON.parse(await readFile(file, 'utf8')) as ReviewedPathCoverage;
}

export async function withRecordingLines<T>(
  file: string,
  consume: (lines: AsyncIterable<string>) => Promise<T>,
): Promise<T> {
  const input = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    // Start consuming immediately; callers must load the graph and policy first.
    return await consume(lines);
  } finally {
    lines.close();
    input.destroy();
  }
}

async function openPrivateRoot(directory: '.data' | 'local-traces') {
  const root = path.join(workspace, directory);
  await mkdir(root, { recursive: true });
  if ((await realpath(root)) !== root) {
    throw new Error('Private output directory must not redirect');
  }
  return root;
}

export function validatePrivateTraceName(name: string) {
  if (!/^[A-Za-z0-9_-]{1,80}\.json$/.test(name)) {
    throw new Error('Invalid private trace filename');
  }
}

export function validatePrivateReportName(name: string) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(name)) {
    throw new Error('Invalid private report directory name');
  }
}

export async function writePrivateTrace(name: string, trace: unknown) {
  validatePrivateTraceName(name);
  const root = await openPrivateRoot('local-traces');
  await writeFile(path.join(root, name), JSON.stringify(trace) + '\n', { flag: 'wx' });
}

export async function writePrivateReport(name: string, files: Record<string, unknown>) {
  validatePrivateReportName(name);
  const root = await openPrivateRoot('.data');
  const output = path.join(root, name);
  await mkdir(output);
  // The caller supplies fixed artifact names, never paths from a recording or CLI arguments.
  for (const [filename, value] of Object.entries(files)) {
    await writeFile(path.join(output, filename), JSON.stringify(value, null, 2) + '\n', {
      flag: 'wx',
    });
  }
}
