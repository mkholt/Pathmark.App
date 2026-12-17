import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildGraph,
  canonicalJson,
  previewFeatures,
  qaReport,
} from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
export async function importGraph(inputPath: string, outputPath: string) {
  const input = JSON.parse(await readFile(inputPath, 'utf8'));
  const graph = buildGraph(input);
  const entries = {
    'graph.json': canonicalJson(graph) + '\n',
    // Deliberately NOT .geojson: projected coordinates cannot be fed to MapLibre as RFC7946.
    'preview.metric.json': canonicalJson(previewFeatures(graph)) + '\n',
    'qa.json': canonicalJson(qaReport(graph)) + '\n',
  };
  const manifest = {
    schemaVersion: 1,
    snapshotFingerprint: sha256(canonicalJson(graph)),
    generatorVersion: graph.generatorVersion,
    source: graph.source,
    boundaryReview: graph.boundaryReview,
    metricSrid: graph.metricSrid,
    publicationReady: false,
    files: Object.fromEntries(
      Object.entries(entries).map(([name, text]) => [
        name,
        { sha256: sha256(text), bytes: Buffer.byteLength(text) },
      ]),
    ),
  };
  // Validate fully before any output. Refuse reuse/overwriting an existing snapshot directory.
  const output = path.resolve(outputPath);
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(output);
  for (const [name, text] of Object.entries(entries))
    await writeFile(path.join(output, name), text, { flag: 'wx' });
  // Manifest written last: absence means incomplete package, never publish it.
  await writeFile(path.join(output, 'manifest.json'), canonicalJson(manifest) + '\n', {
    flag: 'wx',
  });
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) {
    console.error('Usage: pnpm import:graph <normalized-input.json> <new-output-directory>');
    process.exitCode = 2;
  } else
    try {
      const result = await importGraph(input, output);
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
}
