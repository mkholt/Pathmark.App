import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, Switch, Text, View, useWindowDimensions } from 'react-native';
import { Stack, useLocalSearchParams, useFocusEffect, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/api/session';
import { useArea } from '@/hooks/use-area';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import { useMutation } from '@/api/use-mutation';
import { Action, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { RoadwayMap } from '@/components/roadway-map';
import { WalkRoutePicker } from '@/components/walk-route-picker';
import {
  routeRoadways,
  roadwayLength,
  selectedMapRoute,
  type RouteSelection,
} from '@/maps/route-roadways';
import { areaCompatible, startArea } from '@/area-collection';
import { sharedCoverageAlertSettings } from '@/shared-coverage-alert-settings';
import { formatRoadDistance } from '@/maps/road-segment';
import { styles, tokens } from '@/theme';
export default function AreaRoute() {
  return (
    <PrivateScreen>
      <AreaDetail />
    </PrivateScreen>
  );
}
function AreaDetail() {
  const { id, debug } = useLocalSearchParams<{ id: string; debug?: string }>();
  const { session, origin } = useSession();
  const result = useArea(id);
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { status, error } = useTrackingStatus();
  const [touching, setTouching] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const [starting, setStarting] = useState(false);
  const [gpsConsentScope, setGpsConsentScope] = useState<string>();
  const [phoneAlertDefault, setPhoneAlertDefault] = useState<boolean | null>();
  const [mutedArea, setMutedArea] = useState<string>();
  const [savingAlertSetting, setSavingAlertSetting] = useState(false);
  const [alertSettingError, setAlertSettingError] = useState('');
  const [startError, setStartError] = useState('');
  const [selection, setSelection] = useState<RouteSelection>();
  const mutation = useMutation();
  const area = !result.error && result.data?.area.graph ? result.data.area : undefined;
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
  const canStart = !!session && !!(area?.isWalker || session.isAdmin);
  const packet = result.data?.packet ?? null;
  const plan = area?.routePlan;
  const selectedRoute = selectedMapRoute(plan, selection);
  const routeView = useMemo(
    () => (packet && selectedRoute ? routeRoadways(packet.overlay, selectedRoute.chunkIds) : null),
    [packet, selectedRoute],
  );
  const invalidRoute = !!selection && !routeView;
  const remainingM =
    routeView && area
      ? routeView.requiredLengthM - roadwayLength(routeView.pieces, area.sharedChunkIds)
      : (area?.graph?.requiredLengthM ?? 0) - (area?.sharedLengthM ?? 0);
  const gpsDebug = debug === 'gps' && session?.isAdmin === true;
  const consentScope =
    gpsDebug && session ? JSON.stringify([session.id, id, selection]) : undefined;
  const recordGps = consentScope !== undefined && gpsConsentScope === consentScope;
  const mutedForWalk = mutedArea !== undefined && mutedArea === id;
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      void sharedCoverageAlertSettings.isEnabled().then(
        (enabled) => {
          if (focused) {
            setPhoneAlertDefault(enabled);
            setAlertSettingError('');
          }
        },
        () => {
          if (focused) {
            setPhoneAlertDefault(null);
            setAlertSettingError(
              'Notification setting could not be read. You can still start a walk.',
            );
          }
        },
      );
      return () => {
        focused = false;
        setGpsConsentScope(undefined);
      };
    }, []),
  );
  async function savePhoneAlertDefault(enabled: boolean) {
    setSavingAlertSetting(true);
    setAlertSettingError('');
    try {
      await sharedCoverageAlertSettings.setEnabled(enabled);
      setPhoneAlertDefault(enabled);
      setMutedArea(undefined);
    } catch {
      setAlertSettingError('Notification setting could not be saved. Try again.');
    } finally {
      setSavingAlertSetting(false);
    }
  }
  function changePhoneAlert(enabled: boolean) {
    if (enabled) {
      if (phoneAlertDefault) setMutedArea(undefined);
      else void savePhoneAlertDefault(true);
      return;
    }
    Alert.alert(
      'Mute the shared coverage notification?',
      'Mute it for the next walk in this area or for all walks on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'For this walk', onPress: () => setMutedArea(id) },
        { text: 'All walks on this device', onPress: () => void savePhoneAlertDefault(false) },
      ],
    );
  }
  async function start() {
    if (
      !session ||
      !origin ||
      !area ||
      result.loading ||
      starting ||
      savingAlertSetting ||
      invalidRoute ||
      (gpsDebug && !recordGps)
    )
      return;
    setStarting(true);
    setStartError('');
    setGpsConsentScope(undefined);
    try {
      await startArea(
        origin,
        session,
        { ...area, isWalker: area.isWalker || session.isAdmin },
        { mutePhoneAlertForWalk: mutedForWalk || phoneAlertDefault === null, recordGps, selection },
      );
      setMutedArea(undefined);
      router.push('/walk');
    } catch {
      setStartError(
        recordGps
          ? 'The test walk could not start. Check precise location, device storage, and any previous walk that still needs saving. Opt in again before retrying.'
          : 'Walk could not start. Check precise location and device location services. Finish saving any previous walk, then retry from the visible app.',
      );
    } finally {
      setStarting(false);
    }
  }
  const mapReady = area && areaCompatible(area, packet);
  return (
    <View style={{ flex: 1 }}>
      <Screen scrollEnabled={!touching}>
        <Stack.Screen options={{ title: area?.name ?? 'Area' }} />
        {result.loading && !result.data && <Loading />}
        <Notice error>{result.error || mutation.error || startError || error}</Notice>
        {result.data && !area && <Notice>This area is unavailable.</Notice>}
        {area && (
          <>
            {result.data?.offline && <Notice>Offline · Showing the saved map and coverage.</Notice>}
            {area.graph && mapReady ? (
              <>
                {((plan?.routes.length ?? 0) > 0 || invalidRoute) && (
                  <>
                    <Notice>
                      {invalidRoute
                        ? 'The selected route changed. Choose a route again or select the whole area.'
                        : selectedRoute
                          ? `Walking route: ${selectedRoute.name}`
                          : 'Walking route: Whole area'}
                    </Notice>
                    <WalkRoutePicker
                      routes={plan?.routes ?? []}
                      selected={invalidRoute ? undefined : (selection?.index ?? null)}
                      disabled={starting || result.loading}
                      choose={(index) =>
                        setSelection(
                          index === null || !plan ? undefined : { revision: plan.revision, index },
                        )
                      }
                    />
                  </>
                )}
                {!invalidRoute && (
                  <RoadwayMap
                    key={selection ? `${selection.revision}:${selection.index}` : 'whole-area'}
                    packet={packet}
                    routeChunkIds={selectedRoute?.chunkIds}
                    sharedIds={area.sharedChunkIds}
                    onInteractionChange={setTouching}
                    height={Math.max(220, Math.min(560, window.height * 0.55))}
                  />
                )}
                {!invalidRoute && (
                  <Text selectable style={styles.detail}>
                    {remainingM <= 0.01
                      ? `Coverage complete for this ${selectedRoute ? 'route' : 'area'}.`
                      : `${formatRoadDistance(remainingM)} of road left to cover.`}
                  </Text>
                )}
                <Text selectable style={styles.detail}>
                  Coverage last checked {new Date(area.fetchedAt).toLocaleString()}.
                </Text>
                {canStart && !active && (
                  <Action
                    secondary
                    icon="preferences"
                    title={preferences ? 'Hide walk preferences' : 'Walk preferences'}
                    onPress={() => setPreferences(!preferences)}
                  />
                )}
                {canStart && !active && preferences && (
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: tokens.space.md }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.text}>Shared coverage notification</Text>
                      <Text style={styles.detail}>
                        Get a phone notification if the route or area was already covered when you
                        started, or if you walk a road that was already marked.
                      </Text>
                    </View>
                    <Switch
                      accessibilityLabel="Shared coverage notification"
                      accessibilityHint="Notifies you when your walk overlaps roads already marked as covered."
                      disabled={starting || savingAlertSetting || phoneAlertDefault === undefined}
                      style={{ minHeight: tokens.target.native }}
                      value={!!phoneAlertDefault && !mutedForWalk}
                      onValueChange={changePhoneAlert}
                    />
                  </View>
                )}
                {gpsDebug && canStart && !active && (
                  <View style={styles.card}>
                    <Text selectable style={styles.detail}>
                      For your own consenting adult test walk only. This saves raw GPS on this
                      device. Do not enable it for a child or anyone else. Nothing is uploaded
                      automatically.
                    </Text>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel="Test recording for this walk"
                      accessibilityState={{ checked: recordGps, disabled: starting }}
                      disabled={starting}
                      onPress={() => setGpsConsentScope(recordGps ? undefined : consentScope)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        minHeight: tokens.target.native,
                        gap: tokens.space.sm,
                      }}
                    >
                      <Text importantForAccessibility="no" style={styles.text}>
                        {recordGps ? '☑' : '☐'}
                      </Text>
                      <Text style={styles.text}>Test recording for this walk</Text>
                    </Pressable>
                  </View>
                )}
                <Notice>
                  {mutedForWalk ? 'Notification muted for the next walk in this area.' : undefined}
                </Notice>
                <Notice error>{alertSettingError}</Notice>
              </>
            ) : (
              <View style={styles.card}>
                <Text style={styles.heading}>Map is not downloaded</Text>
                <Notice>Open this area online to download its reviewed map before starting.</Notice>
              </View>
            )}
            {!canStart && area.isCreator && (
              <Action
                secondary
                icon="join"
                title="Join this area as walker"
                disabled={mutation.busy || result.loading || result.data?.offline}
                onPress={() => {
                  void mutation.run(async (api) => {
                    const invite = await api.createInvite.mutate({ id: area.id });
                    await api.joinMap.mutate({ token: invite.token });
                    result.reload();
                  });
                }}
              />
            )}
          </>
        )}
        <Action
          secondary
          icon={area && !mapReady ? 'download' : 'refresh'}
          title={
            result.loading
              ? area && !mapReady
                ? 'Downloading map…'
                : 'Checking for updates…'
              : area && !mapReady
                ? 'Download map'
                : 'Check for map and coverage updates'
          }
          busy={result.loading}
          disabled={starting}
          onPress={result.reload}
        />
      </Screen>
      {mapReady && canStart && !active && (
        <View
          style={{
            padding: tokens.space.md,
            paddingLeft: tokens.space.md + insets.left,
            paddingRight: tokens.space.md + insets.right,
            paddingBottom: tokens.space.md + insets.bottom,
            backgroundColor: tokens.color.surface,
            borderTopWidth: 1,
            borderColor: tokens.color.border,
          }}
        >
          <Action
            icon="start"
            busy={starting}
            title={
              starting
                ? 'Starting…'
                : gpsDebug
                  ? 'Start test walk'
                  : selectedRoute
                    ? 'Start route walk'
                    : 'Start walk'
            }
            disabled={
              starting ||
              savingAlertSetting ||
              !!active ||
              !status ||
              result.loading ||
              !!error ||
              !canStart ||
              invalidRoute ||
              (gpsDebug && !recordGps)
            }
            onPress={() => {
              void start();
            }}
          />
        </View>
      )}
    </View>
  );
}
