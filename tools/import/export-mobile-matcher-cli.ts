import { runMatcherExport } from './export-mobile-matcher.ts';
try {
  await runMatcherExport(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Matcher export failed');
  process.exitCode = 1;
}
