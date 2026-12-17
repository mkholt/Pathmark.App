import { brand } from './index.ts';
import { designTokens as t } from './tokens.ts';
// CSS is a checked-in build adapter, not a second palette. Legacy surface means a quiet group.
export function paletteCss() {
  const declarations = [
    ...Object.entries(brand).map(([key, value]) => `  --pathmark-${key}: ${value};`),
    `  --pathmark-border: ${t.color.border};`,
    `  --pathmark-surface: ${t.color.surfaceSubtle};`,
    ...Object.entries(t.color).map(([key, value]) => `  --pathmark-color-${key}: ${value};`),
    ...Object.entries(t.space).map(([key, value]) => `  --pathmark-space-${key}: ${value}px;`),
    ...Object.entries(t.radius).map(([key, value]) => `  --pathmark-radius-${key}: ${value}px;`),
    ...Object.entries(t.type).map(([key, value]) => `  --pathmark-type-${key}: ${value.size}px;`),
    `  --pathmark-target-web: ${t.target.web}px;`,
  ];
  return `/* Generated from index.ts and tokens.ts; run pnpm brand:css. */\n:root {\n${declarations.join('\n')}\n}\n`;
}
