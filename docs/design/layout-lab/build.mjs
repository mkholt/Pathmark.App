import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { designTokens } from '../../../packages/brand/tokens.ts';

const here = new URL('./', import.meta.url);
const brand = new URL('../../../packages/brand/', here);
const out = new URL('../../../artifacts/design/layout-lab/', here);
await mkdir(out, { recursive: true });
await Promise.all([
  ...['index.html', 'style.css'].map((file) => copyFile(new URL(file, here), new URL(file, out))),
  copyFile(new URL('roadmark.svg', brand), new URL('roadmark.svg', out)),
  writeFile(
    new URL('map.css', out),
    `:root { ${Object.entries(designTokens.map)
      .map(([name, color]) => `--map-${name}: ${color};`)
      .join(' ')} }\n`,
  ),
  copyFile(new URL('palette.css', brand), new URL('palette.css', out)),
  build({
    entryPoints: [fileURLToPath(new URL('prototype.js', here))],
    outfile: fileURLToPath(new URL('prototype.js', out)),
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'esm',
    legalComments: 'linked',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
]);
