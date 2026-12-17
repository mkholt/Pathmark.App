/** JSONL is numeric/ASCII metadata; escape any Unicode string characters so no runtime encoder polyfill is required. */
export function jsonlBytes(jsonl: string): Uint8Array {
  const ascii = jsonl.replace(
    /[\u0080-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  const bytes = new Uint8Array(ascii.length);
  for (let index = 0; index < ascii.length; index++) bytes[index] = ascii.charCodeAt(index);
  return bytes;
}
