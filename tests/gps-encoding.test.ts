import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonlBytes } from '../apps/mobile/src/gps/encoding.ts';
test('JSONL export needs no native TextEncoder and preserves Unicode string values through ASCII JSON escapes', () => {
  const value = { name: 'Example Road 😀', number: 42 };
  const bytes = jsonlBytes(JSON.stringify(value) + '\n');
  assert.ok(bytes.every((byte) => byte < 128));
  assert.deepEqual(JSON.parse(Buffer.from(bytes).toString('utf8')), value);
  assert.equal(bytes.at(-1), 10);
});
