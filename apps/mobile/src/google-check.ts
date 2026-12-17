export type GoogleCheck =
  | 'not-configured'
  | 'cancelled'
  | 'id-token-received-not-validated'
  | 'no-id-token'
  | 'failed'
  | 'cleanup-failed';
export interface GoogleCheckResult {
  outcome: GoogleCheck;
  code?: string;
}
export interface GoogleProbePort {
  configure(clientId: string): void | Promise<void>;
  hasPlayServices(): Promise<boolean>;
  signIn(): Promise<{ cancelled: boolean; idTokenReceived: boolean }>;
  signOut(): Promise<unknown>;
  errorCode(error: unknown): unknown;
}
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
// SDK orchestration only; no token strings, identity, validation or OAuth implementation here.
export async function runGoogleProbe(
  port: GoogleProbePort,
  clientId: string | undefined,
  diagnostics?: (event: GoogleDiagnosticEvent) => void,
): Promise<GoogleCheckResult> {
  const started = Date.now();
  const emit = (event: Omit<GoogleDiagnosticEvent, 'elapsedMs'>) => {
    try {
      diagnostics?.({ ...event, elapsedMs: Date.now() - started });
    } catch {
      /* Diagnostics must never break authentication or cleanup. */
    }
  };
  let stage: GoogleStage = 'configuration';
  const configured = clientId?.trim();
  if (!configured) {
    emit({ stage, status: 'failed', code: 'CLIENT_ID_MISSING' });
    return { outcome: 'not-configured' };
  }
  let result: GoogleCheckResult;
  try {
    emit({ stage, status: 'started' });
    await port.configure(configured);
    emit({ stage, status: 'completed' });
    stage = 'play-services';
    emit({ stage, status: 'started' });
    if (!(await port.hasPlayServices())) {
      result = { outcome: 'failed', code: 'PLAY_SERVICES_NOT_AVAILABLE' };
      emit({ stage, status: 'failed', code: result.code });
    } else {
      emit({ stage, status: 'completed' });
      stage = 'sign-in';
      emit({ stage, status: 'started' });
      const evidence = await port.signIn();
      emit({
        stage,
        status: 'completed',
        cancelled: evidence.cancelled,
        idTokenReceived: evidence.idTokenReceived,
      });
      result = {
        outcome: evidence.cancelled
          ? 'cancelled'
          : evidence.idTokenReceived
            ? 'id-token-received-not-validated'
            : 'no-id-token',
      };
    }
  } catch (error) {
    result = { outcome: 'failed', code: safeProviderCode(port.errorCode(error)) };
    emit({ stage, status: 'failed', code: result.code, ...safeGoogleErrorDetails(error) });
  } finally {
    stage = 'cleanup';
    emit({ stage, status: 'started' });
    try {
      await port.signOut();
      emit({ stage, status: 'completed' });
    } catch {
      result = { outcome: 'cleanup-failed', code: 'SIGN_OUT_FAILED' };
      emit({ stage, status: 'failed', code: result.code });
    }
  }
  return result;
}

export type GoogleStage = 'configuration' | 'play-services' | 'sign-in' | 'cleanup';
export interface GoogleDiagnosticEvent {
  stage: GoogleStage;
  status: 'started' | 'completed' | 'failed';
  elapsedMs: number;
  code?: string;
  messageKind?: string;
  errorType?: string;
  nativeStackFrameCount?: number;
  cancelled?: boolean;
  idTokenReceived?: boolean;
}
export function safeGoogleErrorDetails(
  error: unknown,
): Pick<GoogleDiagnosticEvent, 'messageKind' | 'errorType' | 'nativeStackFrameCount'> {
  if (!error || typeof error !== 'object') return { messageKind: 'unrecognised-error' };
  const record = error as Record<string, unknown>;
  const message = typeof record.message === 'string' ? record.message : '';
  const patterns: [RegExp, string][] = [
    [/DEVELOPER_ERROR|developer console is not set up correctly/i, 'developer-configuration-error'],
    [/non.recoverable sign.in failure/i, 'non-recoverable-sign-in'],
    [/NETWORK_ERROR|network error/i, 'network-error'],
    [/SIGN_IN_CANCELLED|cancelled|canceled/i, 'sign-in-cancelled'],
    [/IN_PROGRESS|in progress/i, 'operation-in-progress'],
    [/play services/i, 'play-services-error'],
  ];
  const knownTypes = ['Error', 'TypeError', 'ApiException', 'Exception'];
  return {
    messageKind:
      patterns.find(([pattern]) => pattern.test(message))?.[1] ?? 'unrecognised-provider-message',
    errorType:
      typeof record.name === 'string' && knownTypes.includes(record.name)
        ? record.name
        : 'provider-error',
    nativeStackFrameCount: Array.isArray(record.nativeStackAndroid)
      ? Math.min(record.nativeStackAndroid.length, 100)
      : 0,
  };
}
export function googleClientDiagnostics(value: string | undefined) {
  const id = value?.trim() ?? '';
  const valid = /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id);
  return {
    configured: id.length > 0,
    validFormat: valid,
    trimmed: value !== undefined && value !== id,
    publicWebClientId: valid ? id : id ? '[invalid value hidden]' : '[not configured]',
    clientProjectNumber: valid ? id.split('-')[0] : null,
  };
}
