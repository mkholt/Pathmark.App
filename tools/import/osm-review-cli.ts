import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createOsmReview } from './osm-review.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
const [source, metadataPath, out, roadName, boundaryPath, ...extra] = process.argv.slice(2);
if (!source || !metadataPath || !out || !roadName?.trim() || extra.length) {
  console.error(
    'Usage: pnpm import:osm-review <source.osm> <source-metadata.json> <new-output-dir> <road-name> [boundary.geojson]',
  );
  process.exitCode = 2;
} else
  try {
    const xml = await readFile(source, 'utf8'),
      metadata = JSON.parse(await readFile(metadataPath, 'utf8')) as {
        url: string;
        fetchedAtUtc: string;
        sha256: string;
      };
    if (metadata.sha256 !== sha256(xml)) throw new Error('Source checksum mismatch');
    const boundary = boundaryPath
      ? (JSON.parse(await readFile(boundaryPath, 'utf8')) as unknown)
      : undefined;
    const { review, graph } = createOsmReview(
      xml,
      { url: metadata.url, retrievedAt: metadata.fetchedAtUtc },
      roadName.trim(),
      boundary,
    );
    const output = path.resolve(out);
    await mkdir(path.dirname(output), { recursive: true });
    await mkdir(output);
    for (const [name, data] of [
      ['package.json', review],
      ['graph.json', graph],
    ] as const)
      await writeFile(path.join(output, name), canonicalJson(data) + '\n', { flag: 'wx' });
    console.log(
      JSON.stringify(
        {
          output,
          selectedWays: review.selectedOsmWayIds,
          qa: review.qa,
          clipping: review.clipping,
          boundarySha256: review.boundarySha256,
          warnings: review.warnings,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'OSM review generation failed');
    process.exitCode = 1;
  }
