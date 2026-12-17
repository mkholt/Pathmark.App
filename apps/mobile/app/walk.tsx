import { useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Stack, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import { useLocalWalks } from '@/hooks/use-local-walks';
import { useArea } from '@/hooks/use-area';
import { RoadwayMap } from '@/components/roadway-map';
import { Action, Notice } from '@/components/ui';
import { SavedWalks } from '@/components/saved-walks';
import { tracking } from '@/tracking';
import { styles, tokens } from '@/theme';
export default function WalkRoute() {
  const { status, progress, error, mapPacket } = useTrackingStatus();
  const local = useLocalWalks();
  const walk = local.walks.find((walk) => walk.localId === status?.sessionId);
  const area = useArea(walk?.mapId ?? '00000000-0000-0000-0000-000000000000');
  const [touching, setTouching] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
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
      <Stack.Screen options={{ title: walk?.name ?? 'Local walk' }} />
      <RoadwayMap
        packet={walk ? mapPacket : null}
        progress={walk ? progress : null}
        sharedIds={
          area.data?.area.graph?.graphFingerprint === mapPacket?.descriptor.graphFingerprint
            ? (area.data?.area.sharedChunkIds ?? [])
            : []
        }
        onInteractionChange={setTouching}
        height={Math.max(240, window.height * 0.5)}
      />
      <View style={styles.page}>
        {!active && (
          <Text selectable style={[styles.heading, { fontVariant: ['tabular-nums'] }]}>
            {walk && progress
              ? progress.confirmedLengthM.toFixed(0) + ' m confirmed locally'
              : 'Open your signed-in area to view private local progress.'}
          </Text>
        )}
        <Notice error>{error || local.error}</Notice>
        {error ? (
          <Notice>Collection state could not be verified. Use Stop or recovery controls.</Notice>
        ) : active ? (
          <Notice>Collecting · Confirmed locally, not shared</Notice>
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
        {!active && <SavedWalks />}
        {walk?.state === 'shared' && (
          <Notice>Shared coverage updated · Server receipt saved</Notice>
        )}
        {!walk && (
          <Notice>
            This local walk is not associated with a signed-in area. No shared coverage upload.
          </Notice>
        )}
        {!active && <Action secondary title="Areas" onPress={() => router.replace('/')} />}
      </View>
    </ScrollView>
  );
}
