import { designTokens as tokens } from '@pathmark/brand/tokens';
import type { LineLayerSpecification } from '@maplibre/maplibre-react-native';
export function productPiecePaint(
  confirmed: readonly number[],
  shared: readonly number[],
): NonNullable<LineLayerSpecification['paint']> {
  return {
    'line-color': [
      'case',
      ['in', ['get', 'chunkId'], ['literal', [...confirmed]]],
      tokens.map.currentWalk,
      ['in', ['get', 'chunkId'], ['literal', [...shared]]],
      tokens.map.coveredOther,
      tokens.map.remaining,
    ],
    'line-width': 4,
  };
}
