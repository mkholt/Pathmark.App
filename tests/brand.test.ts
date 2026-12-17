import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { brand } from '../packages/brand/index.ts';

test('public and private web screens reuse the existing road logo and brand palette', async () => {
  const css = await readFile(new URL('../packages/brand/palette.css', import.meta.url), 'utf8');
  for (const [key, color] of Object.entries(brand))
    assert.ok(
      css.includes(`--pathmark-${key}: ${color};`),
      `${key} matches the shared CSS palette`,
    );
  const svg = await readFile(new URL('../packages/brand/roadmark.svg', import.meta.url), 'utf8');
  assert.ok(svg.includes('M12 7L9 29M24 7l3 22M18 8v5m0 4v5m0 4v3'));
  assert.ok(svg.includes(`fill="${brand.ink}"`));
  for (const entry of [
    'apps/web/src/public-renderer.tsx',
    'apps/web/src/public-preview.tsx',
    'apps/web/src/workspace-layout.tsx',
  ]) {
    const source = await readFile(new URL('../' + entry, import.meta.url), 'utf8');
    assert.ok(source.includes('@pathmark/brand/roadmark.svg?url'));
    assert.ok(!source.includes('function RoadMark'), 'logo is not duplicated in UI components');
  }
});

test('shared design targets preserve brand meanings and readable text pairs', async () => {
  const { designTokens: tokens } = await import('../packages/brand/tokens.ts');
  assert.equal(tokens.color.primary, brand.ink);
  assert.equal(tokens.map.currentWalk, brand.green);
  assert.equal(tokens.map.remaining, brand.amber);
  assert.equal(tokens.color.background, brand.background);
  const luminance = (hex: string) => {
    const values = [1, 3, 5].map((offset) => {
      const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
  };
  for (const [foreground, background] of [
    [tokens.color.surface, tokens.color.primary],
    [tokens.color.text, tokens.color.background],
    [tokens.color.muted, tokens.color.surface],
    [tokens.color.surface, tokens.color.danger],
  ]) {
    const a = luminance(foreground),
      b = luminance(background);
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5);
  }
  assert.equal(tokens.target.web, 44);
  assert.equal(tokens.target.native, 48);
  assert.deepEqual(Object.values(tokens.space), [4, 8, 12, 16, 24, 32, 48]);
});

test('web CSS is generated from the shared palette and layout tokens', async () => {
  const { paletteCss } = await import('../packages/brand/css.ts');
  const css = await readFile(new URL('../packages/brand/palette.css', import.meta.url), 'utf8');
  assert.equal(css.replace(/\r\n/g, '\n'), paletteCss());
  const mobile = await readFile(new URL('../apps/mobile/src/theme.ts', import.meta.url), 'utf8');
  assert.ok(mobile.includes('@pathmark/brand/tokens'));
});
