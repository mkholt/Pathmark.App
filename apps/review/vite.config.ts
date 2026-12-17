import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
interface TileManifest {
  tilePackageId: string;
  reviewPackageSha256: string;
  graphFingerprint: string;
  minzoom: number;
  maxzoom: number;
  files: Record<string, { sha256: string; bytes: number }>;
}
const packagePath = fileURLToPath(
  new URL('../../artifacts/area-review/clipped-final/package.json', import.meta.url),
);
const tileRoot = fileURLToPath(new URL('../../artifacts/area-review/mvt-final/', import.meta.url));
// Local, fixed source paths only. No arbitrary filesystem reads or upstream URL proxy.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'pathmark-local-review',
      configureServer(server) {
        server.middlewares.use('/__review/package.json', (_req, res) => {
          void readFile(packagePath, 'utf8')
            .then((data) => {
              res.setHeader('Content-Type', 'application/json');
              res.setHeader('Cache-Control', 'no-store');
              res.end(data);
            })
            .catch(() => {
              res.statusCode = 404;
              res.end('Generate the local OSM review package first.');
            });
        });
        server.middlewares.use('/__tiles', (req, res) => {
          void (async () => {
            const manifest = JSON.parse(
              await readFile(path.join(tileRoot, 'manifest.json'), 'utf8'),
            ) as TileManifest;
            const pathname = (req.url ?? '').split('?')[0];
            if (pathname === '/tilejson.json') {
              const reviewText = await readFile(packagePath, 'utf8');
              if (
                createHash('sha256').update(reviewText).digest('hex') !==
                manifest.reviewPackageSha256
              )
                throw Error('Review/tiles package mismatch');
              const json = JSON.parse(
                await readFile(path.join(tileRoot, 'tilejson.json'), 'utf8'),
              ) as Record<string, unknown>;
              res.setHeader('Content-Type', 'application/json');
              res.setHeader('Cache-Control', 'no-store');
              res.end(
                JSON.stringify({
                  ...json,
                  graphFingerprint: manifest.graphFingerprint,
                  reviewPackageSha256: manifest.reviewPackageSha256,
                  tiles: [
                    'http://127.0.0.1:4180/__tiles/' + manifest.tilePackageId + '/{z}/{x}/{y}.pbf',
                  ],
                }),
              );
              return;
            }
            const match = pathname.match(
              new RegExp('^/([a-f0-9]{64})/([0-9]{1,2})/([0-9]{1,8})/([0-9]{1,8})[.]pbf$'),
            );
            if (!match || match[1] !== manifest.tilePackageId) {
              res.statusCode = 404;
              res.end('Unknown immutable tile package');
              return;
            }
            const z = Number(match[2]),
              x = Number(match[3]),
              y = Number(match[4]);
            if (z < manifest.minzoom || z > manifest.maxzoom || x >= 2 ** z || y >= 2 ** z) {
              res.statusCode = 400;
              res.end('Invalid tile address');
              return;
            }
            const name = z + '/' + x + '/' + y + '.pbf';
            if (!manifest.files[name]) {
              res.statusCode = 204;
              res.end();
              return;
            }
            const bytes = await readFile(path.join(tileRoot, name));
            if (createHash('sha256').update(bytes).digest('hex') !== manifest.files[name].sha256)
              throw Error('Tile checksum mismatch');
            res.setHeader('Content-Type', 'application/vnd.mapbox-vector-tile');
            res.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
            res.setHeader('ETag', '"' + manifest.files[name].sha256 + '"');
            res.end(bytes);
          })().catch(() => {
            res.statusCode = 503;
            res.end('Generate the local MVT package first.');
          });
        });
      },
    },
  ],
  server: { host: '127.0.0.1', port: 4180, strictPort: true },
  build: { sourcemap: false },
});
