import { readGraphOrBundle, withRecordingLines } from './cli-io.ts';
import { replayPhoneEvents } from './phone.ts';

async function main(args: string[]) {
  const [graphPath, gpsPath, consent, ...extra] = args;
  if (!graphPath || !gpsPath || consent !== '--consenting-adult' || extra.length > 0) {
    throw new Error('Pass the inputs and adult consent flag');
  }

  const graph = await readGraphOrBundle(graphPath);
  const summary = await withRecordingLines(gpsPath, (lines) => replayPhoneEvents(graph, lines));
  console.log(JSON.stringify(summary, null, 2));
}

try {
  await main(process.argv.slice(2));
} catch {
  console.error(
    'Phone GPS replay failed. Check consenting-adult flag, graph identity and complete GPS JSONL file. No raw events were logged.',
  );
  process.exitCode = 1;
}
