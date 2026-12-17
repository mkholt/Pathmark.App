import {
  readCoveragePolicy,
  readGraphOrBundle,
  validatePrivateReportName,
  withRecordingLines,
  writePrivateReport,
} from './cli-io.ts';
import { replayRollingPhone } from './rolling.ts';

async function main(args: string[]) {
  const [graphPath, recordingPath, policyPath, outputName, consent, relinkFlag, ...extra] = args;
  if (
    !graphPath ||
    !recordingPath ||
    !policyPath ||
    !outputName ||
    consent !== '--consenting-adult'
  ) {
    throw new Error('Pass the inputs, output name and adult consent flag');
  }
  if (extra.length > 0 || (relinkFlag !== undefined && relinkFlag !== '--relink-graph')) {
    throw new Error('Unknown or repeated option');
  }
  validatePrivateReportName(outputName);
  const relinkGraph = relinkFlag === '--relink-graph';

  const graph = await readGraphOrBundle(graphPath);
  const policy = await readCoveragePolicy(policyPath);
  const report = await withRecordingLines(recordingPath, (lines) =>
    replayRollingPhone(graph, lines, policy, {}, relinkGraph),
  );
  await writePrivateReport(outputName, {
    'summary.json': report.summary,
    'streaming.json': report,
  });
  console.log(JSON.stringify(report.summary, null, 2));
}

try {
  await main(process.argv.slice(2));
} catch {
  console.error(
    'Streaming validation failed. Use replay:rolling <graph-or-bundle> <phone.jsonl> <policy.json> <new-private-directory-name> --consenting-adult [--relink-graph]. No raw positions logged.',
  );
  process.exitCode = 1;
}
