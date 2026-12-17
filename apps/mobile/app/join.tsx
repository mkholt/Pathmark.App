import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import type { RouterOutputs } from '@/api/client';
import { useMutation } from '@/api/use-mutation';
import { Action, Field, Notice, PrivateScreen, Screen } from '@/components/ui';
import { styles } from '@/theme';
export default function JoinRoute() {
  return (
    <PrivateScreen>
      <Join />
    </PrivateScreen>
  );
}
function Join() {
  const [token, setToken] = useState('');
  const [preview, setPreview] = useState<{
    token: string;
    result: RouterOutputs['previewInvite'];
  }>();
  const mutation = useMutation();
  const valid = /^[a-fA-F0-9]{64}$/.test(token.trim());
  return (
    <Screen>
      <Field
        label="Invitation code (required)"
        value={token}
        maxLength={64}
        onChangeText={(value) => {
          setToken(value);
          setPreview(undefined);
        }}
      />
      {!!token && !valid && <Notice error>Enter the complete 64-character invitation code.</Notice>}
      <Action
        title="Review invitation"
        disabled={!valid || mutation.busy}
        onPress={() => {
          void mutation.run(async (api) => {
            const code = token.trim();
            const result = await api.previewInvite.mutate({ token: code });
            setPreview({ token: code, result });
          });
        }}
      />
      <Notice error>{mutation.error}</Notice>
      {preview && preview.token === token.trim() && (
        <View style={styles.card}>
          <Text selectable style={styles.heading}>
            {preview.result.name}
          </Text>
          <Text selectable style={styles.text}>
            {preview.result.description}
          </Text>
          <Text selectable style={styles.detail}>
            Expires {new Date(preview.result.expiresAt).toLocaleDateString()}
          </Text>
          <Action
            title="Join as walker"
            disabled={mutation.busy}
            onPress={() => {
              void mutation.run(async (api) => {
                const joined = await api.joinMap.mutate({ token: preview.token });
                setToken('');
                setPreview(undefined);
                router.replace({ pathname: '/areas/[id]', params: { id: joined.mapId } });
              });
            }}
          />
        </View>
      )}
    </Screen>
  );
}
