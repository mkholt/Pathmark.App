import { useState } from 'react';
import { router } from 'expo-router';
import { useMutation } from '@/api/use-mutation';
import { Action, Field, Notice, PrivateScreen, Screen } from '@/components/ui';
export default function CreateAreaRoute() {
  return (
    <PrivateScreen>
      <CreateArea />
    </PrivateScreen>
  );
}
function CreateArea() {
  const [name, setName] = useState('');
  const mutation = useMutation();
  return (
    <Screen>
      <Field label="Area name (required)" value={name} onChangeText={setName} />
      <Notice>
        Create an area and join it as its walker. Next, draw its boundary and review its roadways.
      </Notice>
      <Notice error>{mutation.error}</Notice>
      <Action
        title="Create area"
        disabled={!name.trim() || mutation.busy}
        onPress={() => {
          void mutation.run(async (api) => {
            const area = await api.createMap.mutate({
              name: name.trim(),
              joinAsWalker: true,
            });
            router.replace({
              pathname: '/setup-area',
              params: { id: area.id },
            });
          });
        }}
      />
    </Screen>
  );
}
