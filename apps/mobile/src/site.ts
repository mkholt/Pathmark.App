// Require a canonical origin so the confirmed address and storage scope are identical.
export function apiOrigin(value: string | undefined): string {
  const input = value?.trim();
  try {
    if (input && !/[\\\s%]/.test(input)) {
      const url = new URL(input);
      if (url.protocol === 'https:' && url.origin === input) return input;
    }
  } catch {
    // Show the same guidance for malformed URLs and addresses that aren't exact origins.
  }
  throw new Error('Enter an HTTPS server address without a path or trailing slash.');
}
