import { randomUUID } from 'node:crypto';
import {
  diagnosticRegistry,
  type AreaImportCode,
  type AreaImportStage,
  type DiagnosticCode,
  type DiagnosticCodeFor,
  type DiagnosticEvent,
  type DiagnosticSeverity,
} from './diagnostic-registry.ts';

type Counter = DiagnosticCodeFor<'operation_counts'>;
type DetailEvent = Exclude<DiagnosticEvent, 'operation_counts'>;
export type PublishFailure = DiagnosticCodeFor<'area_publish_failed'>;

export interface RequestDiagnostics {
  count: (reason: Counter) => void;
  publishFailure: (reason: PublishFailure) => void;
}

type RequestDetails = {
  requestId: string;
  procedure?: string;
  route?: string;
  status: number;
  elapsedMs: number;
};
type ImportDetails = {
  importId: string;
  stage: AreaImportStage;
  source: 'upload' | 'snapshot';
  elapsedMs: number;
  sourceBytes?: number;
  candidateRoadCount?: number;
  reviewRoadCount?: number;
};
type Details = {
  api_request_failed: RequestDetails;
  area_publish_failed: RequestDetails;
  area_import_failed: ImportDetails;
};

function definitionFor(code: DiagnosticCode) {
  // Drop unregistered codes even if an untyped caller reaches the logging boundary.
  return Object.hasOwn(diagnosticRegistry, code) ? diagnosticRegistry[code] : undefined;
}

function writeEvent(fields: Record<string, unknown>) {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), ...fields }));
}

function logDiagnostic<E extends DetailEvent>(
  event: E,
  code: DiagnosticCodeFor<NoInfer<E>>,
  details: Details[NoInfer<E>],
) {
  const definition = definitionFor(code);
  if (definition?.delivery !== 'event' || definition.event !== event) return;
  writeEvent({
    ...details,
    event: definition.event,
    severity: definition.severity,
    // The generic 5xx code is already the event name; keep its existing shape without a reason.
    reason: event === 'api_request_failed' ? undefined : code,
  });
}

export function logAreaImportEvent(code: AreaImportCode<AreaImportStage>, details: ImportDetails) {
  if (definitionFor(code)?.stage !== details.stage) return;
  const { importId, stage, source, elapsedMs, sourceBytes, candidateRoadCount, reviewRoadCount } =
    details;
  logDiagnostic('area_import_failed', code, {
    importId,
    stage,
    source,
    elapsedMs,
    sourceBytes,
    candidateRoadCount,
    reviewRoadCount,
  });
}

export function logRequestOutcome(
  status: number,
  elapsedMs: number,
  route: string | undefined,
  procedure: string | undefined,
  publishFailure?: PublishFailure,
) {
  if (!publishFailure && status < 500) return;
  // Only pass a registered route template or procedure, never a request or an exception.
  const details: RequestDetails = {
    requestId: randomUUID(),
    procedure,
    route: procedure ? undefined : route,
    status,
    elapsedMs: Math.round(elapsedMs),
  };
  if (publishFailure) logDiagnostic('area_publish_failed', publishFailure, details);
  else logDiagnostic('api_request_failed', 'api_request_failed', details);
}

const severityRank = { info: 0, warn: 1, error: 2 } satisfies Record<DiagnosticSeverity, number>;

export function operationCounts() {
  let counts: Partial<Record<Counter, number>> = {};
  let severity: DiagnosticSeverity = 'info';
  let started = performance.now();
  const flush = () => {
    const now = performance.now();
    if (Object.keys(counts).length > 0)
      writeEvent({
        event: 'operation_counts',
        severity,
        windowMs: Math.round(now - started),
        counts,
      });
    counts = {};
    severity = 'info';
    started = now;
  };
  const timer = setInterval(flush, 60_000).unref();
  return {
    count(code: Counter) {
      const definition = definitionFor(code);
      if (definition?.delivery !== 'counter' || definition.event !== 'operation_counts') return;
      counts[code] = (counts[code] ?? 0) + 1;
      if (severityRank[definition.severity] > severityRank[severity])
        severity = definition.severity;
    },
    close() {
      clearInterval(timer);
      flush();
    },
  };
}
