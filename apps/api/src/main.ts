import { fileURLToPath } from 'node:url';
import { isAbsolute, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { Store } from './store.ts';
import { readPublicSite } from './public-site-config.ts';
import { renderPublicPages } from './public-pages.ts';
import { createServer } from './server.ts';

const env = z
  .object({
    WEB_ORIGIN: z.string().default('https://localhost:5174'),
    PORT: z.coerce.number().int().min(1).max(65535).default(7240),
    HOST: z.string().default('127.0.0.1'),
    DATABASE_PATH: z.string().default('pathmark-ts.sqlite'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    OSM_IMPORT_SNAPSHOT_PATH: z.string().min(1).optional(),
    OSM_IMPORT_SNAPSHOT_URL: z.string().min(1).optional(),
    BOOTSTRAP_ADMIN_SUBJECT: z.string().optional(),
    WEB_DIST_PATH: z.string().optional(),
    NODE_ENV: z.string().optional(),
  })
  .parse(process.env);
if (env.NODE_ENV === 'production' && !process.env.WEB_ORIGIN)
  throw new Error('Configure WEB_ORIGIN for deployment.');
const distPath =
  env.WEB_DIST_PATH ??
  resolve(fileURLToPath(new URL('../', import.meta.url)), '../web/dist/client');
if (env.NODE_ENV === 'production') {
  if (!env.GOOGLE_CLIENT_ID?.trim()) throw new Error('Configure GOOGLE_CLIENT_ID for deployment.');
  if (!isAbsolute(env.DATABASE_PATH))
    throw new Error('Configure an absolute persistent DATABASE_PATH for deployment.');
  for (const page of [
    'pathmark-public.cjs',
    'assets/pathmark-public.css',
    'app/index.html',
    'app/maps/index.html',
    'app/walks/index.html',
    'app/settings/index.html',
  ])
    if (!existsSync(resolve(distPath, page)))
      throw new Error('Build the unified web app before deployment.');
}
const publicPages =
  env.NODE_ENV === 'production' || process.env.OPERATOR_NAME || process.env.CONTACT_EMAIL
    ? await renderPublicPages(distPath, readPublicSite(process.env))
    : undefined;
const store = new Store(env.DATABASE_PATH);
const app = await createServer({
  store,
  closeStoreOnShutdown: true,
  webOrigin: env.WEB_ORIGIN,
  googleClientId: env.GOOGLE_CLIENT_ID,
  osmSnapshot: env.OSM_IMPORT_SNAPSHOT_PATH
    ? { path: env.OSM_IMPORT_SNAPSHOT_PATH, url: env.OSM_IMPORT_SNAPSHOT_URL }
    : undefined,
  bootstrapAdminSubject: env.BOOTSTRAP_ADMIN_SUBJECT,
  production: env.NODE_ENV === 'production',
  distPath,
  publicPages,
});

await app.listen({ port: env.PORT, host: env.HOST });
// Do not print configuration, identities, URLs with auth codes, or tokens.
console.log('Pathmark API is listening.');
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close();
  });
