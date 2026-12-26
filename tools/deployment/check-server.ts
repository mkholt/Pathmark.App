import {
  mkdtemp,
  rm,
  readFile,
  readdir,
  lstat,
  realpath,
  stat,
  appendFile,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const artifact = resolve(process.argv[2] ?? join(root, 'builds/server'));
const work = await mkdtemp(join(tmpdir(), 'pathmark-artifact-test-'));
if (dirname(work) !== tmpdir() || !work.startsWith(join(tmpdir(), 'pathmark-artifact-test-')))
  throw new Error('Unsafe smoke-test cleanup path.');
async function findFreePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const address = socket.address();
  await new Promise<void>((resolve, reject) => {
    socket.close((error) => (error ? reject(error) : resolve()));
  });
  if (!address || typeof address === 'string')
    throw new Error('Cannot allocate a smoke-test port.');
  return address.port;
}

const port = await findFreePort();
const env = {
  ...process.env,
  // Host environment must not override these release settings or the configured database.
  NODE_ENV: 'development',
  WEB_ORIGIN: 'https://wrong.invalid',
  OPERATOR_NAME: 'Wrong ambient operator',
  CONTACT_EMAIL: 'wrong@example.invalid',
  GOOGLE_CLIENT_ID: 'wrong.apps.googleusercontent.com',
  DATABASE_PATH: join(work, 'wrong.sqlite'),
  WEB_DIST_PATH: join(work, 'missing-web-build'),
  HOST: '127.0.0.1',
  PORT: String(port),
  BOOTSTRAP_ADMIN_SUBJECT: '',
  SAMPLE_OWNER_ACCOUNT_ID: '',
};
const cli = join(artifact, 'release.mjs');
const configPath = join(work, 'config', 'server.env');
const database = join(work, 'data', 'test.sqlite');
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args, '--config', configPath], {
    cwd: work,
    env,
    encoding: 'utf8',
  });
async function verifyLinks(directory: string) {
  for (const entry of await readdir(directory)) {
    const path = join(directory, entry);
    assert.ok(
      !['.env', 'server.env', 'update-server.sh'].includes(entry),
      'Private env files and the repository updater must not enter artifacts.',
    );
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) {
      const target = relative(artifact, await realpath(path));
      assert.ok(
        !target.startsWith('..') && !isAbsolute(target),
        'Dependency link leaves the artifact.',
      );
    } else if (stat.isDirectory()) await verifyLinks(path);
  }
}

async function verifyArtifacts() {
  // Every dependency link must remain inside the extracted artifact.
  await verifyLinks(artifact);
  // Check that no mobile build toolchain was packaged.
  for (const entry of await readdir(join(artifact, 'node_modules'))) {
    if (entry === '.bin' || entry.startsWith('.')) continue;
    assert.ok(
      entry !== 'expo' && entry !== 'react-native',
      'Mobile dependencies must not enter the server artifact.',
    );
  }
  assert.ok(
    !(await readFile(join(artifact, 'apps/api/src/main.mjs'), 'utf8')).includes(
      "from './store.ts'",
    ),
  );
  assert.match(
    await readFile(join(artifact, 'diagnostics.md'), 'utf8'),
    /^# API diagnostics reference$/m,
    'The artifact must include the operator diagnostics reference.',
  );
}

let server: ReturnType<typeof spawn> | undefined;
let closed: Promise<void> | undefined;
let exited = false;
const origin = `http://127.0.0.1:${port}`;
async function startServer() {
  exited = false;
  const child = spawn(process.execPath, [cli, 'start', '--config', configPath], {
    cwd: work,
    env,
    stdio: 'ignore',
  });
  server = child;
  closed = new Promise<void>((done) => {
    const onExit = () => {
      exited = true;
      done();
    };
    child.once('error', onExit);
    child.once('exit', onExit);
  });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (exited) throw new Error('Compiled server exited before readiness.');
    try {
      ready = (await fetch(origin + '/health')).ok;
    } catch {
      /* Wait for listen. */
    }
    if (ready) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(ready, 'Compiled server must start with no source checkout or build tools.');
}
try {
  await verifyArtifacts();
  const config = JSON.parse(await readFile(join(artifact, 'release-config.json'), 'utf8'));
  assert.deepEqual(Object.keys(config), ['googleClientId']);
  const unconfigured = run('start');
  assert.equal(unconfigured.status, 1);
  assert.match(unconfigured.stderr, /Host configuration is missing/);
  const publicOrigin = 'https://smoke.example.invalid';
  const operator = 'Synthetic & <operator>';
  const contact = 'smoke@example.invalid';
  const setup = run(
    'setup',
    '--database',
    database,
    '--web-origin',
    publicOrigin,
    '--operator-name',
    operator,
    '--contact-email',
    contact,
    '--osm-import-region',
    'continent/smoke-region',
  );
  assert.equal(setup.status, 0, setup.stderr);
  if (process.platform !== 'win32') assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  // Also check that migrating an older host env file does not override archive metadata.
  await appendFile(
    configPath,
    'NODE_ENV=development\nGOOGLE_CLIENT_ID=wrong.apps.googleusercontent.com\nOSM_IMPORT_SNAPSHOT_URL=invalid\nOSM_IMPORT_SNAPSHOT_PATH=relative\n',
  );
  await startServer();
  for (const path of [
    '/',
    '/privacy/',
    '/terms/',
    '/app/',
    '/app/maps/',
    '/app/walks/',
    '/app/settings/',
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000');
    assert.ok(
      response.headers.get('content-security-policy'),
      'Security headers must remain present.',
    );
  }
  const home = await (
    await fetch(origin + '/', { headers: { 'X-Forwarded-Host': 'wrong.invalid' } })
  ).text();
  assert.ok(home.includes(`rel="canonical" href="${publicOrigin}/"`));
  assert.ok(home.includes(`pathmark:///connect?origin=${encodeURIComponent(publicOrigin)}`));
  assert.ok(home.includes('Synthetic &amp; &lt;operator&gt;'));
  assert.ok(home.includes(`mailto:${contact}`));
  assert.doesNotMatch(home, /wrong\.invalid|Wrong ambient operator|class="draft-banner"|<script/);
  assert.match(
    await (await fetch(origin + '/sitemap.xml')).text(),
    /<loc>https:\/\/smoke\.example\.invalid\/privacy\/<\/loc>/,
  );
  assert.equal((await fetch(origin + '/assets/pathmark-public.css')).status, 200);
  assert.equal((await fetch(origin + '/pathmark-public.cjs')).status, 404);
  assert.equal((await fetch(origin + '/api/trpc/listMaps')).status, 401);
  assert.equal((await fetch(origin + '/does-not-exist')).status, 404);
  const oauthUrl = origin + '/api/trpc/getWebSignInOptions';
  const rejectedOrigin = new URL('/wrong-origin', publicOrigin).href;
  const wrongOrigin = await fetch(oauthUrl, { headers: { Origin: rejectedOrigin } });
  assert.equal(wrongOrigin.status, 403);
  const auth = await fetch(oauthUrl, { headers: { Origin: publicOrigin } });
  assert.equal(auth.status, 200);
  assert.ok(
    (await auth.json()).result.data.clientId === config.googleClientId,
    'Wrong OAuth audience.',
  );
  await assert.rejects(stat(join(artifact, 'apps/api/src/seed.mjs')), { code: 'ENOENT' });
  await assert.rejects(stat(join(artifact, 'packages/maps/data')), { code: 'ENOENT' });
  assert.ok((await stat(database)).isFile());
  await assert.rejects(stat(env.DATABASE_PATH), { code: 'ENOENT' });
  server?.kill('SIGTERM');
  await closed;
  const changedOrigin = 'https://another-host.example.invalid';
  await writeFile(
    configPath,
    `DATABASE_PATH="${database}"\nWEB_ORIGIN=${changedOrigin}\nOPERATOR_NAME="Different operator"\nCONTACT_EMAIL=different@example.invalid\nOSM_IMPORT_REGION=continent/another-region\n`,
  );
  await startServer();
  const changed = await (await fetch(origin + '/')).text();
  assert.ok(changed.includes(`rel="canonical" href="${changedOrigin}/"`));
  assert.ok(changed.includes(`pathmark:///connect?origin=${encodeURIComponent(changedOrigin)}`));
  assert.ok(
    changed.includes('Different operator') && changed.includes('mailto:different@example.invalid'),
  );
  assert.ok(!changed.includes(publicOrigin) && !changed.includes(contact));
  assert.equal((await fetch(oauthUrl, { headers: { Origin: publicOrigin } })).status, 403);
  assert.equal((await fetch(oauthUrl, { headers: { Origin: changedOrigin } })).status, 200);
  console.log(
    'Compiled server smoke test passed: host setup, production settings, pages, auth and 404.',
  );
} finally {
  server?.kill('SIGTERM');
  await closed;
  await rm(work, { recursive: true, force: true });
}
