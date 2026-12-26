import { ExplicitStartGate } from '@/public-map-store';
import { participantStore } from '@/participant';
import { tokens } from '@/theme';
import type { TrackingState, TrackingStatus } from '@/tracking-model';
import { WALK_SAMPLING } from '@/matching/sampling';
import { createHmmProgressReader } from '@/matching/hmm-progress';
import { AppState, Platform, PermissionsAndroid } from 'react-native';
import * as Location from 'expo-location';
import { StopPersistenceError, TrackingController } from '@/tracking-controller';
import {
  trackingStore,
  lifecycleStore,
  getGpsStore,
  resetTrackingMapStore,
} from '@/tracking-store';
import { LOCATION_TASK } from '@/tracking-model';
import { LiveHmmMatcher } from '@/matching/live-hmm';
import type { MapPacket } from '@pathmark/maps';
import { activeMapPacket, selectMapPacket } from '@/map-cache';
import { checkSharedCoverageWarning } from '@/shared-coverage-alert';
import { createNotificationPermissionRequest } from '@/notification-permission';
export type { TrackingStatus } from '@/tracking-model';
const requestTrackingNotifications = createNotificationPermissionRequest({
  apiLevel: process.env.EXPO_OS === 'android' ? Number(Platform.Version) : 0,
  check: () => PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS),
  request: () =>
    PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS, {
      title: 'Show active tracking',
      message:
        'Allow notifications so Android can show that Pathmark is collecting location while the app is closed. Open Pathmark to stop tracking. Declining hides the notification; it does not disable tracking.',
      buttonPositive: 'Continue',
      buttonNegative: 'Not now',
    }),
});
const controller = new TrackingController(
  trackingStore,
  {
    now: () => Date.now(),
    isRunning: () => Location.hasStartedLocationUpdatesAsync(LOCATION_TASK),
    start: async () => {
      if (AppState.currentState !== 'active')
        throw new Error('Start tracking from the visible app.');
      await Location.startLocationUpdatesAsync(LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        distanceInterval: WALK_SAMPLING.distanceInterval,
        timeInterval: WALK_SAMPLING.timeInterval,
        foregroundService: {
          notificationTitle: 'Pathmark — road tracking active',
          notificationBody: 'Open Pathmark to stop tracking.',
          notificationColor: tokens.color.primary,
          killServiceOnDestroy: false,
        },
      });
    },
    stop: async () => {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    },
  },
  lifecycleStore,
);
const gpsOwner = `gps_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
let runtime:
  | {
      key: string;
      packet: MapPacket;
      matcher: LiveHmmMatcher;
      reader: ReturnType<typeof createHmmProgressReader>;
    }
  | undefined;
async function matchingRuntime() {
  const packet = await activeMapPacket();
  if (!packet) return null;
  const d = packet.descriptor,
    key = d.id + ':' + d.graphFingerprint + ':' + d.policyFingerprint;
  if (!runtime || runtime.key !== key)
    runtime = {
      key,
      packet,
      matcher: new LiveHmmMatcher(trackingStore, packet.matcher, packet.policy, () => Date.now()),
      reader: createHmmProgressReader(packet.matcher, packet.policy),
    };
  return runtime;
}
const startGate = new ExplicitStartGate();
async function startWalk(
  packet: MapPacket,
  prepare: (state: TrackingState) => Promise<void>,
  recordGps: boolean,
  cancelled: () => void,
) {
  cancelled();
  if (process.env.EXPO_OS !== 'android' || AppState.currentState !== 'active')
    throw new Error('Start from the visible Android app.');
  const previous = await tracking.getDisplayState(),
    participant = await participantStore();
  if (
    previous.status.providerActive ||
    ['starting', 'tracking', 'stopping'].includes(previous.status.phase)
  )
    throw new Error('Stop the active walk before changing maps.');
  if (previous.progress) await participant.observe(previous.status, previous.progress);
  if (
    (await participant.unfinished(previous.status.sessionId)) ||
    previous.progress?.tailState === 'pending'
  )
    throw new Error('Finish saving the previous walk before starting another.');
  cancelled();
  const current = await activeMapPacket();
  if (current?.descriptor.id !== packet.descriptor.id) {
    await selectMapPacket(packet);
    await resetTrackingMapStore();
    runtime = undefined;
  }
  cancelled();
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted || permission.android?.accuracy !== 'fine')
    throw new Error(
      'Precise foreground location is required; approximate-only does not start tracking.',
    );
  if (!(await Location.hasServicesEnabledAsync()))
    throw new Error('Enable device location services.');
  const notificationPermission = await requestTrackingNotifications();
  cancelled();
  if (AppState.currentState !== 'active')
    throw new Error('Return to the visible app and press Start.');
  const match = await matchingRuntime();
  if (!match) throw new Error('Download the area map before starting.');
  match.matcher.discardVolatile();
  const started = await controller.startTracking(async (state) => {
    cancelled();
    if (recordGps) {
      const revision = process.env.EXPO_PUBLIC_BUILD_REVISION?.trim() ?? '';
      await (
        await getGpsStore()
      ).begin(state.sessionId, true, {
        graphFingerprint: packet.descriptor.graphFingerprint,
        matcherProfile: 'rolling-roadway-hmm-v1',
        policyFingerprint: packet.descriptor.policyFingerprint,
        settingsFingerprint: packet.descriptor.settingsFingerprint,
        buildRevision: /^[a-f0-9]{7,40}(?:-dirty)?$/.test(revision)
          ? revision
          : 'unversioned-local',
        sampling: { ...WALK_SAMPLING },
      });
      cancelled();
    }
    await prepare(state);
    cancelled();
  });
  void checkSharedCoverageWarning(started.sessionId);
  return { ...started, notificationPermission };
}
function queueFinalization(status: TrackingStatus) {
  if (status.providerActive || status.phase !== 'stopped') {
    if (status.phase === 'interrupted') runtime?.matcher.discardVolatile();
    return;
  }
  // Stop already succeeded. Map/checkpoint errors belong to local progress and its retry UI.
  void matchingRuntime()
    .then((match) => match?.matcher.scheduleFinalization(status))
    .catch(() => undefined);
}
async function stopTracking(options?: { onlyIfActive?: boolean }) {
  // Stop cancels only pending explicit Starts in this service; a new JS runtime never cancels a walk.
  startGate.cancelPending();
  try {
    const status = await controller.stopTracking(options);
    queueFinalization(status);
    return status;
  } catch (error) {
    if (!(error instanceof StopPersistenceError)) runtime?.matcher.discardVolatile();
    throw error;
  }
}
export const tracking = {
  getStatus: () => controller.getStatus(),
  retryFinalization: async () => {
    const status = await controller.getStatus();
    const match = await matchingRuntime();
    if (!match) throw new Error('The active walk map is missing.');
    match.matcher.scheduleFinalization(status);
    return status;
  },
  getDisplayState: async () => {
    const match = await matchingRuntime();
    if (!match) return { status: await controller.getStatus(), progress: null, mapPacket: null };
    const snapshot = await trackingStore.readWalk(),
      providerActive = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
    return {
      status: { ...snapshot.state, providerActive },
      progress: {
        ...match.reader(snapshot, match.matcher.tentativeChunkIds(snapshot)),
        finalizationFailed: match.matcher.metrics().finalizationFailed,
        maxCallbackComputeMs: match.matcher.metrics().maxAnalysisMs,
      },
      mapPacket: match.packet,
    };
  },
  reconcileOnOpen: async () => {
    const status = await controller.reconcileOnOpen();
    queueFinalization(status);
    return status;
  },
  stopTracking,
  withWalkStopped: <T>(action: () => Promise<T>) =>
    startGate.whileBlocked(async () => {
      await stopTracking({ onlyIfActive: true });
      return action();
    }),
  startTracking: (
    load: () => Promise<{
      packet: MapPacket;
      prepare: (state: TrackingState) => Promise<void>;
    }>,
    recordGps = false,
  ) =>
    startGate.run(async (check) => {
      const { packet, prepare } = await load();
      return startWalk(packet, prepare, recordGps, check);
    }),
};
let locationCallbacks: Promise<void> = Promise.resolve();
export function receiveLocationBatch(locations: readonly Location.LocationObject[]): Promise<void> {
  const receivedAt = Date.now();
  // Capture the walk near delivery time; serialize processing in callback order within this runtime.
  const result = Promise.all([locationCallbacks, lifecycleStore.read()]).then(([, state]) =>
    processLocationBatch(state, locations, receivedAt),
  );
  locationCallbacks = result.catch(() => undefined);
  return result;
}
async function processLocationBatch(
  state: TrackingState,
  locations: readonly Location.LocationObject[],
  receivedAt: number,
): Promise<void> {
  if (!['starting', 'tracking'].includes(state.phase)) return;
  const permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted || permission.android?.accuracy !== 'fine') {
    runtime?.matcher.discardVolatile();
    await controller.taskFailed(state.sessionId);
    return;
  }
  await (await getGpsStore()).append(state.sessionId, locations, receivedAt, gpsOwner);
  const fixes = locations.slice(0, 512).map((fix) => ({
    timestamp: fix.timestamp,
    latitude: fix.coords.latitude,
    longitude: fix.coords.longitude,
    accuracy: fix.coords.accuracy,
    mocked: fix.mocked === true,
  }));
  const match = await matchingRuntime();
  if (!match) return;
  await match.matcher.ingest(fixes, state.sessionId);
  await checkSharedCoverageWarning(state.sessionId);
}
export async function receiveTaskFailure(): Promise<void> {
  await controller.taskFailed();
}
