import { Alert, Linking, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/api/session';
import { Action, Notice, Screen } from '@/components/ui';
import { styles } from '@/theme';
export default function AccountRoute() {
  const auth = useSession();
  const siteOrigin = auth.origin;
  function confirmSignOut() {
    Alert.alert(
      'Sign out?',
      'Signing out stops any walk in progress. Saved walks stay on this device and are available when you sign back in with the same account.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', onPress: () => void auth.signOut() },
      ],
    );
  }
  return (
    <Screen>
      <View style={styles.card}>
        <Text selectable style={styles.heading}>
          {auth.session?.name || 'Pathmark'}
        </Text>
        {!!auth.session?.email && (
          <Text selectable style={styles.text}>
            {auth.session.email}
          </Text>
        )}
        {auth.session && (
          <Text style={styles.detail}>{auth.session.isAdmin ? 'Admin' : 'Member'}</Text>
        )}
        <Notice error>{auth.error}</Notice>
        <Action
          secondary
          icon="signOut"
          title={auth.loading ? 'Please wait…' : 'Sign out'}
          busy={auth.loading}
          disabled={auth.loading}
          onPress={confirmSignOut}
        />
      </View>
      <Action
        secondary
        icon="debug"
        title="Device support"
        onPress={() => router.push('/debugging')}
      />
      <Action
        secondary
        icon="privacy"
        title="Privacy"
        disabled={!siteOrigin}
        onPress={() => {
          void Linking.openURL(siteOrigin + '/privacy/').catch(() => undefined);
        }}
      />
      <Action
        secondary
        icon="terms"
        title="Use and limitations"
        disabled={!siteOrigin}
        onPress={() => {
          void Linking.openURL(siteOrigin + '/terms/').catch(() => undefined);
        }}
      />
    </Screen>
  );
}
