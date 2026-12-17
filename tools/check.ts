import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const name of await readdir(path.join(root, 'tests/fixtures'))) {
  if (!name.endsWith('.json')) continue;
  const fixture = JSON.parse(await readFile(path.join(root, 'tests/fixtures', name), 'utf8'));
  const kind = fixture.source?.kind ?? fixture.kind;
  if (kind !== 'synthetic')
    throw new Error('Only synthetic traces/graphs may be committed as CI fixtures: ' + name);
}
console.log('Committed fixtures are synthetic-only.');

const icons = spawnSync(
  process.execPath,
  [path.join(root, 'tools/design/generate-app-icons.mjs'), '--check'],
  { stdio: 'inherit' },
);
if (icons.status !== 0) throw new Error('Pathmark launcher assets are stale.');
