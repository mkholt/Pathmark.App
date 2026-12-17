import { useCallback, useState } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useFocusEffect, router } from 'expo-router';
import { useSession } from '@/api/session';
import { useArea } from '@/hooks/use-area';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import { useMutation } from '@/api/use-mutation';
import { Action, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { RoadwayMap } from '@/components/roadway-map';
import { areaCompatible, startArea } from '@/area-collection';
import { sharedCoverageAlertSettings } from '@/shared-coverage-alert-settings';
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
  const { status, error } = useTrackingStatus();
  const [touching, setTouching] = useState(false);
  const [starting, setStarting] = useState(false);
  const [gpsConsentScope, setGpsConsentScope] = useState<string>();
  const [phoneAlertDefault, setPhoneAlertDefault] = useState<boolean | null>();
  const [mutedArea, setMutedArea] = useState<string>();
  const [savingAlertSetting, setSavingAlertSetting] = useState(false);
  const [alertSettingError, setAlertSettingError] = useState('');
  const [startError, setStartError] = useState('');
  const mutation = useMutation();
  const area = result.data?.area;
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
  const canStart = !!session && !!(area?.isWalker || session.isAdmin);
  const gpsDebug = debug === 'gps' && session?.isAdmin === true;
  const consentScope = gpsDebug && session ? JSON.stringify([session.id, id]) : undefined;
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
              'Phone alert setting could not be read. You can still start a walk.',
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
      setAlertSettingError('Phone alert setting could not be saved. Try again.');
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
      'Turn off phone alerts?',
      'Always applies to this device. You’ll still see warnings in the app.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'For this walk', onPress: () => setMutedArea(id) },
        { text: 'Always', onPress: () => void savePhoneAlertDefault(false) },
      ],
    );
  }
  async function start() {
    if (!session || !origin || !area || starting || savingAlertSetting || (gpsDebug && !recordGps))
      return;
    setStarting(true);
    setStartError('');
    setGpsConsentScope(undefined);
    try {
      await startArea(
        origin,
        session,
        { ...area, isWalker: area.isWalker || session.isAdmin },
        { mutePhoneAlertForWalk: mutedForWalk || phoneAlertDefault === null, recordGps },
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
  return (
    <Screen scrollEnabled={!touching}>
      <Stack.Screen options={{ title: area?.name ?? 'Area' }} />
      {result.loading && <Loading />}
      <Notice error>{result.error || mutation.error || startError || error}</Notice>
      {area && (
        <>
          {result.data?.offline && (
            <Notice>
              Offline · Saved area. Access and shared coverage last checked{' '}
              {new Date(area.fetchedAt).toLocaleString()}.
            </Notice>
          )}
          {!!area.description && (
            <Text selectable style={styles.text}>
              {area.description}
            </Text>
          )}
          {area.graph && areaCompatible(area, result.data?.packet ?? null) ? (
            <>
              <RoadwayMap
                packet={result.data?.packet ?? null}
                sharedIds={area.sharedChunkIds}
                onInteractionChange={setTouching}
              />
              <Text selectable style={styles.detail}>
                {area.graph.name} · {area.graph.requiredChunkCount} required sections. Not delivery
                completion.
              </Text>
              {canStart && !active && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: tokens.space.md }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.text}>Phone alert for shared coverage</Text>
                    <Text style={styles.detail}>
                      {phoneAlertDefault === undefined
                        ? 'Reading alert setting…'
                        : phoneAlertDefault === null
                          ? 'Off for this walk unless you turn it on.'
                          : !phoneAlertDefault
                            ? 'Off for all walks on this device.'
                            : mutedForWalk
                              ? 'Off for this walk only.'
                              : 'On unless you turn it off. In-app warnings always appear.'}
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="Phone alert for shared coverage"
                    accessibilityHint="Turning this off does not hide the in-app warning."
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
                    For your own consenting adult test walk only. This saves raw GPS on this device.
                    Do not enable it for a child or anyone else. Nothing is uploaded automatically.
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
              <Notice error>{alertSettingError}</Notice>
              <Action
                title={starting ? 'Starting…' : gpsDebug ? 'Start test walk' : 'Start walk'}
                disabled={
                  starting ||
                  savingAlertSetting ||
                  !!active ||
                  !status ||
                  !!error ||
                  !canStart ||
                  (gpsDebug && !recordGps)
                }
                onPress={() => {
                  void start();
                }}
              />
              {!!active && (
                <Action secondary title="Open active walk" onPress={() => router.push('/walk')} />
              )}
            </>
          ) : (
            <View style={styles.card}>
              <Text style={styles.heading}>
                {area.graph ? 'Map is not downloaded' : 'No roadway map assigned'}
              </Text>
              <Notice>
                {area.graph
                  ? 'Open this area online to download its verified graph and policy before starting.'
                  : 'Set up a boundary, load OSM roads and review the required roadways.'}
              </Notice>
            </View>
          )}
          {!area.isWalker && area.isCreator && (
            <Action
              secondary
              title="Join this area as walker"
              disabled={mutation.busy || result.data?.offline}
              onPress={() => {
                void mutation.run(async (api) => {
                  const invite = await api.createInvite.mutate({ id: area.id });
                  await api.joinMap.mutate({ token: invite.token });
                  result.reload();
                });
              }}
            />
          )}
          {(area.isCreator || session?.isAdmin) && (
            <Action
              secondary
              title="Set up roadway area"
              onPress={() => router.push({ pathname: '/setup-area', params: { id: area.id } })}
            />
          )}
          <Action secondary title="Saved walks" onPress={() => router.push('/walks')} />
        </>
      )}
      <Action
        secondary
        title="Refresh area"
        disabled={result.loading || starting}
        onPress={result.reload}
      />
    </Screen>
  );
}
