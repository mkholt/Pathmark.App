import { Pressable, Text, View } from 'react-native';
import { Redirect, router, Stack } from 'expo-router';
import { useSession } from '@/api/session';
import { useAreas } from '@/hooks/use-areas';
import { Action, ConnectionLoading, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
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
              onPress={() => router.push(session ? '/account' : '/debugging')}
              style={{
                minHeight: tokens.target.native,
                justifyContent: 'center',
                paddingHorizontal: tokens.space.sm,
              }}
            >
              <Text style={{ color: tokens.color.surface }}>
                {session ? 'Account' : 'Device support'}
              </Text>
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
  const { offline, retry } = useSession();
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
          title="Reconnect"
          onPress={() => {
            void retry();
          }}
        />
      )}
      {result.loading && <Loading />}
      <Notice error>{result.error}</Notice>
      {empty && <Notice>No reviewed areas yet. Ask your organizer for an invitation.</Notice>}
      {!!result.data?.length && (
        <View style={{ gap: tokens.space.sm }}>
          {result.data.map((area) => (
            <Pressable
              key={area.id}
              accessibilityRole="button"
              style={styles.card}
              onPress={() => router.push({ pathname: '/areas/[id]', params: { id: area.id } })}
            >
              <Text style={styles.heading}>{area.name}</Text>
              <Text style={styles.detail}>
                {[area.isCreator && 'Creator', area.isWalker && 'Walker']
                  .filter(Boolean)
                  .join(' · ') || 'Admin access'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <Action secondary={!empty} title="Join an area" onPress={() => router.push('/join')} />
      <Action secondary title="Walks" onPress={() => router.push('/walks')} />
      {!offline && (
        <Action
          secondary
          title={result.error ? 'Retry' : 'Refresh areas'}
          disabled={result.loading}
          onPress={result.reload}
        />
      )}
    </Screen>
  );
}
