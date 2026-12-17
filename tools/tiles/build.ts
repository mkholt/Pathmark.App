import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReviewPackage } from '../import/osm-review.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
import {
  createTileEncoder,
  coordinateTile,
  decodeTile,
  TILE_OPTIONS,
  MIN_ZOOM,
  MAX_ZOOM,
} from './mvt.ts';
const [input, out, ...extra] = process.argv.slice(2);
if (!input || !out || extra.length) {
  console.error('Usage: pnpm tiles:build <review-package.json> <new-output-directory>');
  process.exitCode = 2;
} else
  try {
    const text = await readFile(input, 'utf8'),
      review = JSON.parse(text) as ReviewPackage,
      encode = createTileEncoder(review);
    const coordinates = review.roads.features.flatMap((f) => f.geometry.coordinates),
      bounds = [
        Math.min(...coordinates.map((p) => p[0])),
        Math.min(...coordinates.map((p) => p[1])),
        Math.max(...coordinates.map((p) => p[0])),
        Math.max(...coordinates.map((p) => p[1])),
      ];
    const addresses: { z: number; x: number; y: number }[] = [];
    for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
      const a = coordinateTile(bounds[0], bounds[3], z),
        b = coordinateTile(bounds[2], bounds[1], z);
      for (let x = Math.max(0, a.x - 1); x <= Math.min(2 ** z - 1, b.x + 1); x++)
        for (let y = Math.max(0, a.y - 1); y <= Math.min(2 ** z - 1, b.y + 1); y++)
          addresses.push({ z, x, y });
    }
    if (addresses.length > 5000) throw Error('M0 tile generation cap exceeded');
    const output = path.resolve(out);
    await mkdir(path.dirname(output), { recursive: true });
    await mkdir(output);
    const files: Record<string, { sha256: string; bytes: number }> = {},
      seen = new Set<number>();
    let fragments = 0;
    for (const { z, x, y } of addresses) {
      const bytes = encode(z, x, y);
      if (!bytes.length) continue;
      const decoded = decodeTile(bytes, z, x, y);
      for (const f of decoded.chunks ?? []) {
        if (f.id !== f.properties?.chunkId) throw Error('MVT feature ID differs from chunk ID');
        if (z === MAX_ZOOM) {
          seen.add(Number(f.id));
          fragments++;
        }
      }
      const name = z + '/' + x + '/' + y + '.pbf';
      await mkdir(path.dirname(path.join(output, name)), { recursive: true });
      await writeFile(path.join(output, name), bytes, { flag: 'wx' });
      files[name] = {
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.length,
      };
    }
    for (const chunk of review.chunks.features)
      if (!seen.has(chunk.id))
        throw Error('Chunk disappeared from maximum-zoom tiles: ' + chunk.id);
    const tilejson = {
      tilejson: '3.0.0',
      name: 'Pathmark draft road overlay',
      scheme: 'xyz',
      minzoom: MIN_ZOOM,
      maxzoom: MAX_ZOOM,
      bounds,
      attribution: '© OpenStreetMap contributors · ODbL-1.0',
      vector_layers: [
        { id: 'roads', fields: { name: 'String', selected: 'Boolean' } },
        { id: 'chunks', fields: { chunkId: 'Number', required: 'Boolean', terminalAt: 'String' } },
        { id: 'starts', fields: { chunkId: 'Number' } },
      ],
    };
    const manifest = {
      schemaVersion: 1,
      kind: 'pathmark-mvt-road-overlay',
      tilePackageId: sha256(
        canonicalJson({
          reviewPackageSha256: sha256(text),
          options: TILE_OPTIONS,
          minzoom: MIN_ZOOM,
          maxzoom: MAX_ZOOM,
        }),
      ),
      graphFingerprint: review.graphFingerprint,
      reviewPackageSha256: sha256(text),
      source: review.source,
      boundarySha256: review.boundarySha256,
      publicationReady: false,
      encoding: 'MVT v2, XYZ, uncompressed PBF',
      options: TILE_OPTIONS,
      minzoom: MIN_ZOOM,
      maxzoom: MAX_ZOOM,
      tileCount: Object.keys(files).length,
      maxZoomDecodedChunkIds: seen.size,
      maxZoomChunkFragments: fragments,
      files,
      fileHashEncoding: 'SHA-256 of raw tile bytes',
    };
    await writeFile(path.join(output, 'tilejson.json'), canonicalJson(tilejson) + '\n', {
      flag: 'wx',
    });
    await writeFile(path.join(output, 'manifest.json'), canonicalJson(manifest) + '\n', {
      flag: 'wx',
    });
    console.log(
      JSON.stringify(
        {
          output,
          tileCount: manifest.tileCount,
          maxZoomDecodedChunkIds: seen.size,
          chunkCount: review.chunks.features.length,
          fragments,
          graphFingerprint: review.graphFingerprint,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Tile generation failed');
    process.exitCode = 1;
  }
