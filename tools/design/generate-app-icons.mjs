import { Resvg } from '@resvg/resvg-js';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const svg = await readFile(join(root, 'packages/brand/roadmark.svg'), 'utf8');
// The adaptive/themed foreground is the same maintained road glyph, without its rounded background.
const glyph = svg.replace(/<rect\b[^>]*\/>/, '');
if (glyph === svg || !glyph.includes('viewBox="0 0 36 36"') || !glyph.includes('stroke="white"'))
  throw new Error('Roadmark geometry changed; review adaptive icon generation.');
// Keep the unchanged glyph inside Android's central safe zone under different launcher masks.
const foreground = glyph.replace('viewBox="0 0 36 36"', 'viewBox="-7 -7 50 50"');
const images = {
  'app-icon.png': svg,
  'adaptive-icon.png': foreground,
  'monochrome-icon.png': foreground.replace('stroke="white"', 'stroke="black"'),
};
const check = process.argv.includes('--check');
const output = join(root, 'packages/brand/app-icons');
if (!check) await mkdir(output, { recursive: true });
for (const [name, source] of Object.entries(images)) {
  const png = new Resvg(source, { fitTo: { mode: 'width', value: 1024 } }).render().asPng();
  const file = join(output, name);
  if (check) {
    if (!png.equals(await readFile(file)))
      throw new Error('Regenerate launcher icons with pnpm brand:icons.');
  } else await writeFile(file, png);
}
console.log(
  check
    ? 'Launcher icons match the maintained Pathmark roadmark.'
    : 'Generated Pathmark launcher icons.',
);
