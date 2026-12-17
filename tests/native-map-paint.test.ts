import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import path from 'node:path';
const require = createRequire(import.meta.url);
const libraryRoot = path.dirname(require.resolve('@maplibre/maplibre-react-native/package.json'));
// Exercise the installed serializer without importing its React Native barrel into Node.
// The three predicates below match the installed utils/index.js implementation.
const serializer = readFileSync(path.join(libraryRoot, 'lib/module/utils/BridgeValue.js'), 'utf8')
  .replace(/^import .*;$/m, '')
  .replace('export class BridgeValue', 'class BridgeValue');
const serialize = runInNewContext(serializer + '\n(value) => new BridgeValue(value).toJSON()', {
  isBoolean: (value: unknown) => typeof value === 'boolean',
  isNumber: (value: unknown) => typeof value === 'number' && !Number.isNaN(value),
  isString: (value: unknown) => typeof value === 'string',
}) as (value: unknown) => unknown;
test('Installed native BridgeValue reproduces the old null expression crash', () => {
  assert.throws(() => serialize(['!=', ['get', 'terminalAt'], null]), /BridgeValue must be/);
});
function evaluate(expression: unknown, properties: Record<string, unknown>): unknown {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression;
  switch (op) {
    case 'get':
      return properties[String(args[0])];
    case 'literal':
      return args[0];
    case 'coalesce':
      return args
        .map((arg) => evaluate(arg, properties))
        .find((value) => value !== null && value !== undefined);
    case '==':
      return evaluate(args[0], properties) === evaluate(args[1], properties);
    case 'in':
      return (evaluate(args[1], properties) as unknown[]).includes(evaluate(args[0], properties));
    case 'case':
      for (let i = 0; i < args.length - 1; i += 2)
        if (evaluate(args[i], properties)) return evaluate(args[i + 1], properties);
      return evaluate(args.at(-1), properties);
    default:
      throw new Error('Unsupported test expression');
  }
}
test('product paint preserves coverage beneath selection and never promotes tentative/context IDs', async () => {
  const { productPiecePaint } = await import('../apps/mobile/src/maps/product-paint.ts');
  const { designTokens: tokens } = await import('../packages/brand/tokens.ts');
  const paint = productPiecePaint([1], [1, 2]);
  assert.doesNotThrow(() => serialize(paint));
  assert.equal(evaluate(paint['line-color'], { chunkId: 1 }), tokens.map.currentWalk);
  assert.equal(evaluate(paint['line-color'], { chunkId: 2 }), tokens.map.coveredOther);
  assert.equal(evaluate(paint['line-color'], { chunkId: 3 }), tokens.map.remaining);
});
