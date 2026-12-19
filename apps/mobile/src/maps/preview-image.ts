// expo-image on Android decodes data URLs as base64. The template and validated path use ASCII only.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function encodeAscii(input: string) {
  let output = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input.charCodeAt(i),
      b = input.charCodeAt(i + 1) || 0,
      c = input.charCodeAt(i + 2) || 0;
    output += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    output += i + 1 < input.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
    output += i + 2 < input.length ? alphabet[c & 63] : '=';
  }
  return output;
}

export function previewImage(path?: string | null, fill = '#ffffff', stroke = '#000000') {
  if (!path || !/^[MLZ\d,]+$/.test(path) || path.length > 5000) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><path d="${path}" fill-rule="evenodd" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;base64,${encodeAscii(svg)}`;
}
