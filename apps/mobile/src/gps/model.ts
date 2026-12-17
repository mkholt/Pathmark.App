/** Whitelisted OS location fields only. Unknown identity/debug fields are never serialized. */
export interface GpsEvent {
  timestamp: number | null;
  coords: {
    latitude: number | null;
    longitude: number | null;
    accuracy: number | null;
    altitude: number | null;
    altitudeAccuracy: number | null;
    heading: number | null;
    speed: number | null;
  };
  mocked: boolean;
}
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
export function gpsEvent(value: unknown): GpsEvent {
  const data = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const coords =
    data.coords && typeof data.coords === 'object' ? (data.coords as Record<string, unknown>) : {};
  return {
    timestamp: finite(data.timestamp),
    coords: {
      latitude: finite(coords.latitude),
      longitude: finite(coords.longitude),
      accuracy: finite(coords.accuracy),
      altitude: finite(coords.altitude),
      altitudeAccuracy: finite(coords.altitudeAccuracy),
      heading: finite(coords.heading),
      speed: finite(coords.speed),
    },
    mocked: data.mocked === true,
  };
}
export interface GpsRecording {
  walkId: string;
  startedAtMs: number;
  sealed: boolean;
  eventCount: number;
  batchCount: number;
  captureError: boolean;
}
export const GPS_EVENT_LIMIT = 250000;
