import { Pressable, Text, View } from 'react-native';
import { Redirect, router, Stack } from 'expo-router';
import { useSession } from '@/api/session';
import { useAreas } from '@/hooks/use-areas';
import { Action, ConnectionLoading, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { AreaThumbnail } from '@/components/area-thumbnail';
import { Icon } from '@/components/icon';
import { styles, tokens } from '@/theme';

export default function AreasRoute() {
  const { origin, session } = useSession();
  if (origin === undefined) return <ConnectionLoading />;
  if (!origin) return <Redirect href="/connect" />;
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={session ? 'Account' : 'Device support'}
              onPress={() => router.push(session ? '/account' : '/debugging')}
              style={{
                minHeight: tokens.target.native,
                minWidth: tokens.target.native,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: tokens.space.sm,
              }}
            >
              <Icon name={session ? 'account' : 'help'} color={tokens.color.surface} />
            </Pressable>
          ),
        }}
      />
      <PrivateScreen>
        <Areas />
      </PrivateScreen>
    </>
  );
}
function Areas() {
  const { offline, retry, loading: reconnecting, error: connectionError } = useSession();
  const result = useAreas();
  const empty = !result.loading && !result.error && !result.data?.length;
  return (
    <Screen>
      {offline && (
        <Notice>Offline · Showing saved areas. Shared coverage and access may have changed.</Notice>
      )}
      {offline && (
        <Action
          secondary
          icon="refresh"
          title={reconnecting ? 'Reconnecting…' : 'Reconnect'}
          busy={reconnecting}
          onPress={() => {
            void retry();
          }}
        />
      )}
      {result.loading && !result.data && <Loading />}
      {offline && <Notice error>{connectionError}</Notice>}
      <Notice error>{result.error}</Notice>
      {empty && <Notice>No reviewed areas yet. Ask your organizer for an invitation.</Notice>}
      {!!result.data?.length && (
        <View style={{ gap: tokens.space.sm }}>
          {result.data.map((area) => (
            <Pressable
              key={area.id}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.card,
                { flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.75 : 1 },
              ]}
              onPress={() => router.push({ pathname: '/areas/[id]', params: { id: area.id } })}
            >
              <AreaThumbnail path={area.preview} />
              <View style={{ flex: 1, gap: tokens.space.xs }}>
                <Text style={styles.heading}>{area.name}</Text>
                <Text style={styles.detail}>
                  {[area.isCreator && 'Creator', area.isWalker && 'Walker']
                    .filter(Boolean)
                    .join(' · ') || 'Admin access'}
                </Text>
              </View>
              <Icon name="next" color={tokens.color.muted} />
            </Pressable>
          ))}
        </View>
      )}
      <Action
        secondary={!empty}
        icon="join"
        title="Join an area"
        onPress={() => router.push('/join')}
      />
      <Action secondary icon="walk" title="Walks" onPress={() => router.push('/walks')} />
      {!offline && (
        <Action
          secondary
          icon="refresh"
          title={result.loading ? 'Refreshing areas…' : 'Refresh areas'}
          busy={result.loading}
          onPress={result.reload}
        />
      )}
    </Screen>
  );
}
