export const LOCATION_TASK = 'pathmark-location-v2';
export type Phase = 'inactive' | 'starting' | 'tracking' | 'stopping' | 'stopped' | 'interrupted';
export interface TrackingState {
  schemaVersion: 2;
  phase: Phase;
  sessionId: string;
  sequence: number;
  reason: string;
  startedAtMs: number;
  stoppedAtMs: number;
  fixCount: number;
  goodFixCount: number;
  mockedFixCount: number;
  rejectedFixCount: number;
  lastFixAtMs: number;
  lastCallbackAtMs: number;
}
export interface TrackingStatus extends TrackingState {
  providerActive: boolean;
}
export interface DiagnosticFix {
  timestamp: number;
  accuracy: number | null;
  mocked: boolean;
}
export interface StateStore {
  read(): Promise<TrackingState>;
  update(change: (current: TrackingState) => TrackingState): Promise<TrackingState>;
}
export interface TrackingPort {
  now(): number;
  isRunning(): Promise<boolean>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
export function isLive(phase: Phase): boolean {
  return phase === 'starting' || phase === 'tracking' || phase === 'stopping';
}
export function emptyState(sequence = 0): TrackingState {
  return {
    schemaVersion: 2,
    phase: 'inactive',
    sessionId: '',
    sequence,
    reason: '',
    startedAtMs: 0,
    stoppedAtMs: 0,
    fixCount: 0,
    goodFixCount: 0,
    mockedFixCount: 0,
    rejectedFixCount: 0,
    lastFixAtMs: 0,
    lastCallbackAtMs: 0,
  };
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
export function decodeState(text: string): TrackingState {
  const value: unknown = JSON.parse(text);
  const object = record(value);
  if (
    !object ||
    object.schemaVersion !== 2 ||
    !['inactive', 'starting', 'tracking', 'stopping', 'stopped', 'interrupted'].includes(
      String(object.phase),
    )
  )
    throw new Error('Invalid diagnostic state');
  for (const key of ['sessionId', 'reason'])
    if (typeof object[key] !== 'string') throw new Error('Invalid diagnostic state');
  for (const key of [
    'sequence',
    'startedAtMs',
    'stoppedAtMs',
    'fixCount',
    'goodFixCount',
    'mockedFixCount',
    'rejectedFixCount',
    'lastFixAtMs',
    'lastCallbackAtMs',
  ]) {
    if (typeof object[key] !== 'number' || !Number.isFinite(object[key]) || object[key] < 0)
      throw new Error('Invalid diagnostic counter');
  }
  // Only known fields survive decoding; unexpected identity/position properties cannot be copied forward.
  return {
    schemaVersion: 2,
    phase: object.phase as Phase,
    sessionId: object.sessionId as string,
    reason: object.reason as string,
    sequence: object.sequence as number,
    startedAtMs: object.startedAtMs as number,
    stoppedAtMs: object.stoppedAtMs as number,
    fixCount: object.fixCount as number,
    goodFixCount: object.goodFixCount as number,
    mockedFixCount: object.mockedFixCount as number,
    rejectedFixCount: object.rejectedFixCount as number,
    lastFixAtMs: object.lastFixAtMs as number,
    lastCallbackAtMs: object.lastCallbackAtMs as number,
  };
}
