import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/api/session';
import { Action, Notice, Screen } from '@/components/ui';
import { styles } from '@/theme';
export default function AccountRoute() {
  const auth = useSession();
  const siteOrigin = auth.origin;
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await auth.signOut();
    } catch {
      /* Provider displays a safe recovery message. */
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <View style={styles.card}>
        <Text selectable style={styles.heading}>
          {auth.session?.name || 'Pathmark'}
        </Text>
        {auth.session && (
          <Text style={styles.detail}>{auth.session.isAdmin ? 'Admin' : 'Member'}</Text>
        )}
        <Notice error>{auth.error}</Notice>
        {auth.session && (
          <Action secondary title="Walk records" onPress={() => router.push('/walks')} />
        )}
        <Action
          secondary
          title={busy ? 'Signing out…' : 'Sign out / retry provider sign-out'}
          disabled={busy || auth.loading}
          onPress={() => {
            void signOut();
          }}
        />
        <Notice>
          Sign-out clears private account screens. Local collection and private test recordings stay
          on this device; use Stop and the private recording controls separately.
        </Notice>
      </View>
      <Action secondary title="Debugging" onPress={() => router.push('/debugging')} />
      <Action
        secondary
        title="Privacy"
        disabled={!siteOrigin}
        onPress={() => {
          void Linking.openURL(siteOrigin + '/privacy/').catch(() => undefined);
        }}
      />
      <Action
        secondary
        title="Use and limitations"
        disabled={!siteOrigin}
        onPress={() => {
          void Linking.openURL(siteOrigin + '/terms/').catch(() => undefined);
        }}
      />
    </Screen>
  );
}
