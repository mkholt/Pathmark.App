import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../', import.meta.url));
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run the atlas through pnpm web:atlas.');
const run = (args, env = process.env) =>
  spawnSync(process.execPath, [pnpm, ...args], { cwd, env, stdio: 'inherit' }).status ?? 1;
process.exitCode =
  run(['run', 'build']) ||
  run(['exec', 'playwright', 'test', '--config', 'playwright.atlas.config.ts']);
