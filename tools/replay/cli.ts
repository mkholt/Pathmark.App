import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeGraph, canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
import { replay } from './index.ts';
export async function runReplay(graphPath: string, tracePath: string) {
  const graph = decodeGraph(await readFile(graphPath, 'utf8'));
  const trace = JSON.parse(await readFile(tracePath, 'utf8'));
  if (trace.graphFingerprint !== sha256(canonicalJson(graph)))
    throw new Error('Trace belongs to a different graph snapshot');
  return replay(graph, trace);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [graph, trace, ...extra] = process.argv.slice(2);
  if (!graph || !trace || extra.length) {
    console.error('Usage: pnpm replay <graph.json> <local-trace.json>');
    process.exitCode = 2;
  } else
    try {
      const report = await runReplay(graph, trace);
      console.log(JSON.stringify(report, null, 2));
      if (report.falsePositiveIds.length) process.exitCode = 1;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
}
