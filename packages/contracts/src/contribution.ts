// This M0 helper is deliberately IDs-only; trip/auth/wire protocol belongs to M2.
export interface PendingPieces {
  schemaVersion: 1;
  chunkIds: number[];
}
export function pendingPieces(ids: readonly number[]): PendingPieces {
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid chunk ID');
  return { schemaVersion: 1, chunkIds: [...new Set(ids)].sort((a, b) => a - b) };
}
