import { writeFile } from 'node:fs/promises';
import { paletteCss } from '../../packages/brand/css.ts';
await writeFile(new URL('../../packages/brand/palette.css', import.meta.url), paletteCss());
