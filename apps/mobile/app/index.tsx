import { Text, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/api/session';
import { useAreas } from '@/hooks/use-areas';
import { Action, ConnectionLoading, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { styles, tokens } from '@/theme';

export default function AreasRoute() {
  const { origin } = useSession();
  const insets = useSafeAreaInsets();
  if (origin === undefined) return <ConnectionLoading />;
  if (!origin) return <Redirect href="/connect" />;
  return (
    <View style={{ flex: 1 }}>
      <PrivateScreen>
        <Areas />
      </PrivateScreen>
      <View
        style={{
          padding: tokens.space.lg,
          paddingBottom: insets.bottom + tokens.space.lg,
          paddingLeft: insets.left + tokens.space.lg,
          paddingRight: insets.right + tokens.space.lg,
          backgroundColor: tokens.color.background,
        }}
      >
        <Action
          secondary
          title="Private recordings"
          onPress={() => router.push('/private-recordings')}
        />
      </View>
    </View>
  );
}
function Areas() {
  const { offline, retry } = useSession();
  const result = useAreas();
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
      <Action secondary title="Create area" onPress={() => router.push('/create-area')} />
      <Action title="Join an area" onPress={() => router.push('/join')} />
      <Action secondary title="Account and walk records" onPress={() => router.push('/account')} />
      {result.loading && <Loading />}
      <Notice error>{result.error}</Notice>
      {!result.loading && !result.data?.length && !result.error && (
        <Notice>No areas yet. Use an invitation to join as a walker.</Notice>
      )}
      {result.data?.map((area) => (
        <View key={area.id} style={styles.card}>
          <Text selectable style={styles.heading}>
            {area.name}
          </Text>
          {!!area.description && (
            <Text selectable style={styles.text}>
              {area.description}
            </Text>
          )}
          <Text selectable style={styles.detail}>
            {[area.isCreator && 'Creator', area.isWalker && 'Walker'].filter(Boolean).join(' · ') ||
              'Admin access'}
          </Text>
          <Action
            secondary
            title={`Open ${area.name}`}
            onPress={() => router.push({ pathname: '/areas/[id]', params: { id: area.id } })}
          />
        </View>
      ))}
      <Action secondary title="Refresh areas" disabled={result.loading} onPress={result.reload} />
    </Screen>
  );
}
