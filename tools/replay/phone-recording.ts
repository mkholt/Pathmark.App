import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { gpsEvent } from '../../apps/mobile/src/gps/model.ts';
import type { GpsEvent } from '../../apps/mobile/src/gps/model.ts';
export interface PhoneHeader {
  type: 'header';
  schemaVersion: 1;
  kind: 'consented-adult-phone-gps';
  walkId: string;
  graphFingerprint: string;
  startedAtMs: number;
  eventCount: number;
  batchCount: number;
  sealed: true;
  captureComplete: boolean;
  matcherProfile: string;
  buildRevision: string;
}
export interface RecordedPhoneEvent {
  type: 'event';
  sequence: number;
  batchNumber: number;
  eventIndex: number;
  receivedAtMs: number;
  owner: string;
  event: GpsEvent;
}
/** Raw input stays local. Refuse partial/broken capture rather than producing a plausible-looking walk. */
export async function readPhoneRecording(
  lines: AsyncIterable<string>,
  maxEvents = 10000,
): Promise<{ header: PhoneHeader; events: RecordedPhoneEvent[] }> {
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 100000)
    throw new Error('Invalid offline recording budget');
  let header: PhoneHeader | undefined,
    footer = false,
    batch = 0,
    index = -1,
    owner = '',
    receivedAt = 0;
  const events: RecordedPhoneEvent[] = [];
  for await (const text of lines) {
    if (!text.trim()) continue;
    if (text.length > 16384) throw new Error('GPS line budget exceeded');
    const raw: unknown = JSON.parse(text);
    if (!raw || typeof raw !== 'object') throw new Error('Invalid GPS record');
    const value = raw as Record<string, unknown>;
    if (!header) {
      const input = raw as PhoneHeader;
      if (
        input.type !== 'header' ||
        input.schemaVersion !== 1 ||
        input.kind !== 'consented-adult-phone-gps' ||
        input.sealed !== true ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(input.walkId) ||
        !/^[a-f0-9]{64}$/.test(input.graphFingerprint) ||
        !Number.isSafeInteger(input.startedAtMs) ||
        input.startedAtMs < 0 ||
        !Number.isSafeInteger(input.eventCount) ||
        input.eventCount < 0 ||
        !Number.isSafeInteger(input.batchCount) ||
        input.batchCount < 0 ||
        input.batchCount > input.eventCount ||
        typeof input.matcherProfile !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(input.matcherProfile) ||
        !/^(?:[a-f0-9]{7,40}(?:-dirty)?|unversioned-local)$/.test(input.buildRevision) ||
        input.captureComplete !== true
      )
        throw new Error('GPS header invalid or recording capture is incomplete');
      if (input.eventCount > maxEvents)
        throw new Error('Offline recording budget exceeded; no silent truncation');
      header = {
        type: 'header',
        schemaVersion: 1,
        kind: input.kind,
        walkId: input.walkId,
        graphFingerprint: input.graphFingerprint,
        startedAtMs: input.startedAtMs,
        eventCount: input.eventCount,
        batchCount: input.batchCount,
        sealed: true,
        captureComplete: true,
        matcherProfile: input.matcherProfile,
        buildRevision: input.buildRevision,
      };
      continue;
    }
    if (footer) throw new Error('GPS data follows footer');
    if (value.type === 'footer') {
      if (
        value.complete !== true ||
        value.eventCount !== events.length ||
        header.eventCount !== events.length ||
        header.batchCount !== batch
      )
        throw new Error('GPS footer/count mismatch');
      footer = true;
      continue;
    }
    const input = raw as RecordedPhoneEvent;
    if (
      input.type !== 'event' ||
      input.sequence !== events.length + 1 ||
      !Number.isSafeInteger(input.batchNumber) ||
      input.batchNumber < 1 ||
      !Number.isSafeInteger(input.eventIndex) ||
      input.eventIndex < 0 ||
      !Number.isSafeInteger(input.receivedAtMs) ||
      input.receivedAtMs < 0 ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(input.owner) ||
      canonicalJson(input.event) !== canonicalJson(gpsEvent(input.event))
    )
      throw new Error('Invalid GPS event/order');
    if (input.batchNumber !== batch) {
      if (input.batchNumber !== batch + 1 || input.eventIndex !== 0)
        throw new Error('GPS batch order mismatch');
      batch = input.batchNumber;
      index = -1;
      owner = input.owner;
      receivedAt = input.receivedAtMs;
    }
    if (
      input.eventIndex !== index + 1 ||
      input.owner !== owner ||
      input.receivedAtMs !== receivedAt
    )
      throw new Error('GPS callback metadata mismatch');
    index = input.eventIndex;
    events.push({
      type: 'event',
      sequence: input.sequence,
      batchNumber: input.batchNumber,
      eventIndex: input.eventIndex,
      receivedAtMs: input.receivedAtMs,
      owner: input.owner,
      event: gpsEvent(input.event),
    });
  }
  if (!header || !footer) throw new Error('Incomplete GPS file; missing valid header/footer');
  return { header, events };
}
