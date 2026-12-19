export function safeProviderCode(value: unknown): string {
  const known = [
    'SIGN_IN_CANCELLED',
    'SIGN_IN_REQUIRED',
    'IN_PROGRESS',
    'ASYNC_OP_IN_PROGRESS',
    'PLAY_SERVICES_NOT_AVAILABLE',
    'NETWORK_ERROR',
    'DEVELOPER_ERROR',
    'UNKNOWN',
  ];
  return typeof value === 'string' && (known.includes(value) || /^-?[0-9]{1,6}$/.test(value))
    ? value
    : 'UNKNOWN';
}
