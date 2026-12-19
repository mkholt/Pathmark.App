import { safeProviderCode } from './provider-error-code.ts';

export type SignInStage =
  | 'configuration'
  | 'play-services'
  | 'google-sign-in'
  | 'google-session-token'
  | 'pathmark-request'
  | 'pathmark-response'
  | 'local-account-save'
  | 'local-server-save'
  | 'session-active'
  | 'session-ended';

export type SessionEndReason =
  'SIGN_IN_REQUIRED' | 'NO_ID_TOKEN' | 'ACCOUNT_MISMATCH' | 'UNAUTHORIZED';

export type SignInFailure =
  SessionEndReason | 'CLIENT_ID_MISSING' | 'PLAY_SERVICES_NOT_AVAILABLE' | 'FORBIDDEN';

type Step = {
  stage: SignInStage;
  status: 'started' | 'completed' | 'failed' | 'cancelled';
  elapsedMs: number;
  code?: string;
  httpStatus?: number;
};
export type SignInReport = readonly Step[];

// Keep only the current attempt in memory. Never copy exception text, request data or SDK results.
export function signInTrace(publish: (report: SignInReport) => void, clock = Date.now) {
  const startedAt = clock();
  let finished: SignInReport = [];
  let current: Step | undefined;
  const elapsedMs = () => Math.max(0, clock() - startedAt);
  function finish(status: 'completed' | 'failed' | 'cancelled', code?: string, notify = true) {
    if (!current) return;
    finished = [...finished, { ...current, status, elapsedMs: elapsedMs(), ...(code && { code }) }];
    current = undefined;
    if (notify) publish(finished);
  }
  return {
    start(stage: SignInStage, httpStatus?: number) {
      finish('completed', undefined, false);
      current = { stage, status: 'started', elapsedMs: elapsedMs() };
      if (
        httpStatus !== undefined &&
        Number.isInteger(httpStatus) &&
        httpStatus >= 100 &&
        httpStatus <= 599
      ) {
        current.httpStatus = httpStatus;
      }
      publish([...finished, current]);
    },
    complete: () => finish('completed'),
    sessionEnded(code: SessionEndReason) {
      const last = finished.at(-1);
      if (last?.stage !== 'session-active' || last.status !== 'completed') return;
      finished = [
        ...finished,
        {
          stage: 'session-ended',
          status: 'failed',
          elapsedMs: elapsedMs(),
          code,
          ...(code === 'UNAUTHORIZED' && { httpStatus: 401 }),
        },
      ];
      publish(finished);
    },
    cancel: () => finish('cancelled'),
    fail(cause: unknown, reason?: SignInFailure) {
      if (!current) return;
      const stage = current.stage;
      const provider =
        stage === 'configuration' || stage === 'play-services' || stage.startsWith('google-');
      const code =
        provider && cause && typeof cause === 'object' && 'code' in cause
          ? safeProviderCode(cause.code)
          : undefined;
      finish('failed', reason ?? code);
    },
  };
}
