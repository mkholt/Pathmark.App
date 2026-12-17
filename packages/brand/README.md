# Shared brand and design tokens

See [Pathmark design guide](../../docs/design/design-guide.md) for usage, map meanings and platform adaptations.

- `@pathmark/brand`: existing public-site brand colors and Mantine green scale.
- `@pathmark/brand/tokens`: plain cross-platform semantic, map, type and layout values. New design targets, not a completed migration.
- `@pathmark/brand/palette.css`: web variables.
- `@pathmark/brand/roadmark.svg`: existing logo; reuse without redrawing.

```ts
import { designTokens } from '@pathmark/brand/tokens';
const primary = designTokens.color.primary;
const inset = designTokens.space.lg;
```

Map tokens describe the product target. Do not substitute them for the current mobile diagnostic legend. Native consumers need a reviewed package/asset adapter; this change does not add mobile dependencies.
