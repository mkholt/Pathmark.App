import { brand } from './index.ts';

// Cross-platform design targets. Adoption is tracked in docs/design/design-guide.md.
// No React, DOM or native imports: platform adapters consume plain values.
export const designTokens = {
  color: {
    primary: brand.ink,
    text: brand.text,
    accent: brand.green,
    background: brand.background,
    muted: brand.muted,
    surface: '#ffffff',
    surfaceSubtle: '#e8eee4',
    border: '#dce3d9',
    focus: brand.amber,
    danger: '#9b2828',
  },
  map: {
    remaining: brand.amber,
    currentWalk: brand.green,
    coveredOther: '#687567',
    context: '#687567',
    liveMatch: '#67478c',
    selection: '#2457c5',
    casing: '#ffffff',
  },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, section: 48 },
  radius: { control: 8, card: 12 },
  type: {
    title: { size: 28, weight: 600, lineHeight: 1.2 },
    section: { size: 20, weight: 600, lineHeight: 1.3 },
    body: { size: 16, weight: 400, lineHeight: 1.5 },
    label: { size: 16, weight: 600, lineHeight: 1.5 },
    detail: { size: 14, weight: 400, lineHeight: 1.5 },
    caption: { size: 12, weight: 400, lineHeight: 1.5 },
  },
  target: { web: 44, native: 48 },
} as const;
