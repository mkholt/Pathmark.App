import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useSession } from '@/api/session';
import { Action, ConnectionLoading, Field, Notice, Screen } from '@/components/ui';
import { apiOrigin } from '@/site';
import { styles } from '@/theme';

export default function ConnectRoute() {
  const { origin } = useLocalSearchParams<{ origin?: string | string[] }>();
  const auth = useSession();
  if (auth.origin) return <Redirect href="/" />;
  if (auth.origin === undefined) return <ConnectionLoading />;
  const suggested = typeof origin === 'string' && origin.length <= 300 ? origin : '';
  return <ConnectionForm key={suggested} suggested={suggested} />;
}

function ConnectionForm({ suggested }: { suggested: string }) {
  const { saveConnection } = useSession();
  const [address, setAddress] = useState(suggested);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    let origin: string;
    try {
      origin = apiOrigin(address);
    } catch {
      setError('Enter an HTTPS server address without a path or trailing slash.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveConnection(origin);
    } catch {
      setError('The server address could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Screen>
      <View style={styles.card}>
        <Text style={styles.text}>
          Use the address on the Pathmark website you trust. Check it before continuing to Google
          sign-in.
        </Text>
        <Field label="Server address" value={address} onChangeText={setAddress} maxLength={300} />
        <Notice error>{error}</Notice>
        <Action
          icon="link"
          title={saving ? 'Saving…' : 'Use this server'}
          disabled={saving || !address.trim()}
          onPress={() => void save()}
        />
      </View>
      <Action
        secondary
        icon="folder"
        title="Private recordings"
        onPress={() => router.push('/private-recordings')}
      />
    </Screen>
  );
}
