import {
  readCoveragePolicy,
  readGraphOrBundle,
  validatePrivateReportName,
  withRecordingLines,
  writePrivateReport,
} from './cli-io.ts';
import { matchPhoneOffline } from './offline.ts';
import { buildOfflineArtifacts } from './offline-artifacts.ts';

const usage =
  'Offline match failed. Usage: pnpm match:offline <graph-or-bundle.json> <phone.jsonl> <new-private-directory-name> --consenting-adult [--relink-graph] [--inspect-pieces=ID,ID] [--coverage-policy=policy.json]. Check complete capture, graph identity and budgets. No raw positions logged.';

function parseArguments(args: string[]) {
  const [graphPath, recordingPath, outputName, consent, ...flags] = args;
  if (!graphPath || !recordingPath || !outputName || consent !== '--consenting-adult') {
    throw new Error('Pass the inputs, output name and adult consent flag');
  }

  validatePrivateReportName(outputName);
  let relinkGraph = false;
  let inspectChunkIds: number[] | undefined;
  let policyPath: string | undefined;
  for (const flag of flags) {
    if (flag === '--relink-graph' && !relinkGraph) {
      relinkGraph = true;
    } else if (/^--inspect-pieces=[1-9]\d*(?:,[1-9]\d*)*$/.test(flag) && !inspectChunkIds) {
      inspectChunkIds = flag.slice('--inspect-pieces='.length).split(',').map(Number);
    } else if (flag.startsWith('--coverage-policy=') && policyPath === undefined) {
      policyPath = flag.slice('--coverage-policy='.length);
    } else {
      throw new Error('Unknown or repeated option');
    }
  }
  return { graphPath, recordingPath, outputName, relinkGraph, inspectChunkIds, policyPath };
}

async function main(args: string[]) {
  const options = parseArguments(args);
  const graph = await readGraphOrBundle(options.graphPath);
  const policy =
    options.policyPath === undefined ? undefined : await readCoveragePolicy(options.policyPath);
  const report = await withRecordingLines(options.recordingPath, (lines) =>
    matchPhoneOffline(graph, lines, {}, options.relinkGraph, options.inspectChunkIds, policy),
  );
  const { files, consoleSummary } = buildOfflineArtifacts(graph, report);
  await writePrivateReport(options.outputName, files);
  console.log(JSON.stringify(consoleSummary));
}

try {
  await main(process.argv.slice(2));
} catch {
  console.error(usage);
  process.exitCode = 1;
}
