import { appendFile, readFile, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

// Bundle the renderer separately: the API can render its public pages without Vite or a build tool.
await build({
  entryPoints: ['src/public-renderer.tsx'],
  outfile: 'dist/client/pathmark-public.cjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  jsx: 'automatic',
  loader: { '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'linked',
});
await rename('dist/client/pathmark-public.css', 'dist/client/assets/pathmark-public.css');

const require = createRequire(import.meta.url);
for (const [name, entry, parent] of [
  ['react', 'react/package.json', '.'],
  ['react-dom', 'react-dom/package.json', '.'],
  ['qrcode.react', 'qrcode.react', '..'],
]) {
  const license = join(dirname(require.resolve(entry)), parent, 'LICENSE');
  await appendFile(
    'dist/client/pathmark-public.cjs.LEGAL.txt',
    `\n${name} LICENSE\n${await readFile(license, 'utf8')}`,
  );
}
