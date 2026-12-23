import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WalkRouteScope } from '@/participant-store';
import { routeRoadways, roadwayLength } from '@/maps/route-roadways';
import { participantStore } from '@/participant';
import { useSession } from '@/api/session';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import { tracking } from '@/tracking';
import { stopFailureMessage } from '@/tracking-controller';
import { Action, Notice } from '@/components/ui';
import { styles, tokens } from '@/theme';
import { coverageWarningBody, coverageWarningTitle } from '@/shared-coverage-alert';
import { getSharedCoverageWarningStore } from '@/tracking-store';
import type { SharedCoverageWarning } from '@/shared-coverage-warning-store';
import { useWalkLocation } from '@/hooks/use-walk-location';
import { detectedRoad } from '@/maps/detected-road';

const WalkDisplay = createContext<
  | (ReturnType<typeof useTrackingStatus> & {
      position: [number, number] | undefined;
      confirmedLengthM: number | null;
    })
  | null
>(null);
export function useWalkDisplay() {
  const display = useContext(WalkDisplay);
  if (!display) throw new Error('Walk display requires the collection shell.');
  return display;
}
export function CollectionSafety({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [stopError, setStopError] = useState('');
  const [saveError, setSaveError] = useState('');
  const { session, origin, offline } = useSession();
  const trackingState = useTrackingStatus(busy);
  const { status, setStatus, progress, error, needsStopRecovery, mapPacket } = trackingState;
  const onWalk = usePathname() === '/walk';
  const [binding, setBinding] = useState<{
    id: string;
    owner?: string;
    origin?: string | null;
    own: boolean;
    route?: WalkRouteScope | null;
    warning: SharedCoverageWarning | null;
  }>();
  const insets = useSafeAreaInsets();
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
  useEffect(() => {
    if (!status || !progress) return;
    let mounted = true;
    void participantStore()
      .then(async (store) => {
        await store.observe(status, progress);
        const walk =
          session && origin
            ? (await (await participantStore(origin)).walks(session.id)).find(
                (walk) => walk.localId === status.sessionId,
              )
            : undefined;
        const warning =
          walk && status.phase === 'tracking'
            ? await getSharedCoverageWarningStore()
                .then((store) => store.visible(status.sessionId))
                .catch(() => null)
            : null;
        if (mounted) {
          setBinding({
            id: status.sessionId,
            owner: session?.id,
            origin,
            own: !!walk,
            route: walk?.route,
            warning,
          });
          setSaveError('');
        }
      })
      .catch(() => {
        if (mounted)
          setSaveError('Local sharing record needs a retry. Do not start another walk yet.');
      });
    return () => {
      mounted = false;
    };
  }, [status, progress, session, origin]);
  async function stop() {
    if (busy) return;
    setBusy(true);
    setStopError('');
    setMessage('');
    try {
      setStatus(await tracking.stopTracking());
      setMessage(onWalk ? '' : 'Collection stopped.');
      if (!onWalk) router.navigate('/walk');
    } catch (failure) {
      setStopError(stopFailureMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const own =
    binding?.id === status?.sessionId &&
    binding?.owner === session?.id &&
    binding?.origin === origin &&
    binding?.own;
  const warning = own && status?.phase === 'tracking' ? binding.warning : null;
  const fix = useWalkLocation(
    onWalk &&
      own &&
      !error &&
      !stopError &&
      !busy &&
      status?.providerActive &&
      status.phase === 'tracking'
      ? status.sessionId
      : undefined,
    status?.startedAtMs,
  );
  const route = own ? binding.route : null;
  const overlay = mapPacket?.overlay;
  const scoped = useMemo(
    () => (route && overlay ? routeRoadways(overlay, route.chunkIds) : null),
    [route, overlay],
  );
  const pieces = route ? undefined : overlay?.pieces;
  const confirmedLengthM =
    progress && own
      ? route
        ? scoped && roadwayLength(scoped.pieces, progress.confirmedChunkIds)
        : progress.confirmedLengthM
      : null;
  const road = useMemo(
    () => (fix && pieces ? detectedRoad(pieces, fix.coordinate, fix.accuracy) : undefined),
    [fix, pieces],
  );
  const current =
    status?.phase === 'starting'
      ? 'Starting walk…'
      : status?.phase === 'stopping'
        ? 'Stopping collection…'
        : !status?.providerActive
          ? 'Collection registration needs recovery. Use Stop.'
          : !onWalk || !own
            ? 'Walk in progress'
            : !fix
              ? 'Waiting for location'
              : route
                ? 'Route walk in progress'
                : road === undefined
                  ? 'Road not identified'
                  : road === null
                    ? 'Near an unnamed road'
                    : `Near ${road}`;
  const show = active || error || message || saveError || stopError;
  return (
    <WalkDisplay.Provider value={{ ...trackingState, confirmedLengthM, position: fix?.coordinate }}>
      {children}
      {show ? (
        <View
          style={{
            padding: tokens.space.md,
            paddingLeft: insets.left + tokens.space.md,
            paddingRight: insets.right + tokens.space.md,
            paddingBottom: insets.bottom + tokens.space.md,
            gap: tokens.space.sm,
            backgroundColor: tokens.color.surface,
            borderTopWidth: 1,
            borderColor: tokens.color.border,
          }}
        >
          {(stopError || saveError || error) && (
            <Notice error>{stopError || saveError || error}</Notice>
          )}
          {active || needsStopRecovery || stopError ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: tokens.space.md }}>
              <View style={{ flex: 1 }}>
                {active && !error && !stopError && (
                  <Text selectable accessibilityLiveRegion="polite" style={styles.heading}>
                    {current}
                  </Text>
                )}
                {active && onWalk && confirmedLengthM !== null && (
                  <Text style={styles.detail}>
                    {confirmedLengthM.toFixed(0)} m confirmed locally · Not shared
                    {offline ? ' · Offline' : ''}
                  </Text>
                )}
                {!onWalk && (
                  <Action
                    secondary
                    icon="walk"
                    title="Open active walk"
                    onPress={() => router.navigate('/walk')}
                  />
                )}
              </View>
              <Action
                danger
                icon="stop"
                title={busy ? 'Stopping…' : 'Stop'}
                disabled={busy}
                onPress={() => void stop()}
              />
            </View>
          ) : (
            <Notice>{message}</Notice>
          )}
          {warning && (
            <ScrollView
              style={{
                flexGrow: 0,
                maxHeight: 150,
                borderStartWidth: tokens.space.xs,
                borderStartColor: tokens.color.focus,
              }}
              contentContainerStyle={styles.card}
            >
              <Text selectable accessibilityLiveRegion="polite" style={styles.text}>
                <Text style={{ fontWeight: '600' }}>{coverageWarningTitle}. </Text>
                {coverageWarningBody(warning)}
              </Text>
              <Action
                secondary
                icon="close"
                title="Dismiss warning"
                onPress={() => {
                  const walkId = binding?.id;
                  if (!walkId) return;
                  void getSharedCoverageWarningStore()
                    .then((store) => store.dismiss(walkId))
                    .then(() => {
                      setBinding((current) =>
                        current?.id === walkId ? { ...current, warning: null } : current,
                      );
                    })
                    .catch(() => undefined);
                }}
              />
            </ScrollView>
          )}
          {!active && !error && !stopError && (
            <Action secondary icon="close" title="Dismiss" onPress={() => setMessage('')} />
          )}
        </View>
      ) : null}
    </WalkDisplay.Provider>
  );
}
