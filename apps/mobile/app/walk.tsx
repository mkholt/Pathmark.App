import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWalkDisplay } from '@/components/collection-safety';
import { useLocalWalks } from '@/hooks/use-local-walks';
import { useArea } from '@/hooks/use-area';
import { RoadwayMap } from '@/components/roadway-map';
import { Action, Notice } from '@/components/ui';
import { openSavedWalk } from '@/components/saved-walk-card';
import { tracking } from '@/tracking';
import { styles, tokens } from '@/theme';
export default function WalkRoute() {
  const { status, progress, error, mapPacket, position, confirmedLengthM } = useWalkDisplay();
  const local = useLocalWalks();
  const walk = local.walks.find((walk) => walk.localId === status?.sessionId);
  const area = useArea(walk?.mapId ?? '00000000-0000-0000-0000-000000000000');
  const [touching, setTouching] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const insets = useSafeAreaInsets();
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
  if (active)
    return (
      <ScrollView
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        scrollEnabled={!touching}
        disableScrollViewPanResponder={touching}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <Stack.Screen options={{ title: walk?.route?.name ?? walk?.name ?? 'Active walk' }} />
        <RoadwayMap
          key={walk?.localId}
          routeChunkIds={walk?.route?.chunkIds}
          fill
          followLocation
          showLiveMatch={status?.phase === 'tracking' && status.providerActive}
          packet={walk ? mapPacket : null}
          progress={walk ? progress : null}
          position={walk ? position : undefined}
          sharedIds={
            area.data?.area.graph?.graphFingerprint === mapPacket?.descriptor.graphFingerprint
              ? (area.data?.area.sharedChunkIds ?? [])
              : []
          }
          onInteractionChange={setTouching}
        />
      </ScrollView>
    );
  return (
    <ScrollView
      scrollEnabled={!touching}
      disableScrollViewPanResponder={touching}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingBottom: insets.bottom + tokens.space.lg,
        gap: tokens.space.md,
      }}
    >
      <Stack.Screen options={{ title: 'Walk summary' }} />
      <View style={styles.page}>
        {!active && (
          <Text selectable style={[styles.heading, { fontVariant: ['tabular-nums'] }]}>
            {walk && confirmedLengthM !== null
              ? confirmedLengthM.toFixed(0) + ' m confirmed locally'
              : 'Walk coverage is unavailable.'}
          </Text>
        )}
        <Notice error>{error || local.error}</Notice>
        {error ? (
          <Notice>Collection state could not be verified. Use Stop or recovery controls.</Notice>
        ) : (
          <Notice>
            {status?.phase === 'interrupted'
              ? 'Walk interrupted. Collection has not restarted.'
              : status
                ? 'Collection stopped.'
                : 'Reading local collection state…'}
          </Notice>
        )}
        {progress?.tailState === 'pending' && (
          <Notice>
            {progress.finalizationFailed
              ? 'Collection stopped. Final save needs a retry.'
              : 'Finalizing local coverage…'}
          </Notice>
        )}
        {progress?.tailState === 'pending' && progress.finalizationFailed && (
          <Action
            icon="refresh"
            title="Retry final save"
            disabled={retrying}
            onPress={() => {
              setRetrying(true);
              void tracking
                .retryFinalization()
                .catch(() => undefined)
                .finally(() => setRetrying(false));
            }}
          />
        )}
        {walk && progress?.tailState === 'lost' && (
          <Notice>Recent unconfirmed fixes were lost; confirmed sections were retained.</Notice>
        )}
        {walk && progress?.tailState === 'abstained' && (
          <Notice>Final analysis abstained; confirmed sections were retained.</Notice>
        )}
        {walk?.payload && (
          <Action
            icon="map"
            title="Review saved walk"
            onPress={() => openSavedWalk(walk.localId)}
          />
        )}
        {walk?.state === 'shared' && (
          <Notice>Shared coverage updated · Server receipt saved</Notice>
        )}
        {!walk && <Notice>There’s no saved walk to upload for this account.</Notice>}
        {!active && (
          <Action secondary icon="map" title="Areas" onPress={() => router.replace('/')} />
        )}
      </View>
    </ScrollView>
  );
}
