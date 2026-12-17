export class ConfigError extends Error {}

export function errorCode(error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error) return error.code;
}

export function missingEntry(error: unknown) {
  if (errorCode(error) !== 'ENOENT') throw error;
  return null;
}
