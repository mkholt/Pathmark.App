import { readFile } from 'node:fs/promises';
import { validatePrivateTraceName, writePrivateTrace } from './cli-io.ts';
import { decodeGraph } from '../../packages/graph-codec/src/index.ts';
import { prepareAdultGpx } from './gpx.ts';

async function main(args: string[]) {
  const [graphPath, gpxPath, outputName, accuracy, consent, ...extra] = args;
  if (
    !graphPath ||
    !gpxPath ||
    !outputName ||
    !accuracy ||
    consent !== '--consenting-adult' ||
    extra.length > 0
  ) {
    throw new Error(
      'Pass the inputs, unused output filename, assumed accuracy and adult consent flag',
    );
  }

  validatePrivateTraceName(outputName);
  const graph = decodeGraph(await readFile(graphPath, 'utf8'));
  const gpx = await readFile(gpxPath, 'utf8');
  const prepared = prepareAdultGpx(gpx, graph, Number(accuracy));
  await writePrivateTrace(outputName, prepared);
  console.log(
    JSON.stringify({
      status: 'private-reference-prepared-not-ground-truth',
      segments: prepared.segments.length,
      points: prepared.segments.reduce((n, s) => n + s.length, 0),
      assumedAccuracyM: prepared.assumedAccuracyM,
    }),
  );
}

try {
  await main(process.argv.slice(2));
} catch {
  // No XML/parser errors, file paths, author metadata or coordinates go to diagnostic logs.
  console.error(
    'GPX preparation failed. Check consent flag, timestamped GPX, assumed accuracy, graph and unused output filename.',
  );
  process.exitCode = 1;
}
