import { SavedWalks } from '@/components/saved-walks';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { MobileApi, Walk } from '@/api/client';
import { useResource } from '@/api/session';
import { useMutation } from '@/api/use-mutation';
import { Action, Field, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { styles } from '@/theme';
const loadShared = (api: MobileApi, signal: AbortSignal) =>
  api.listCoverageWalks.query(undefined, { signal });
const load = (api: MobileApi, signal: AbortSignal) => api.listWalks.query(undefined, { signal });
export default function WalksRoute() {
  return (
    <PrivateScreen>
      <Walks />
    </PrivateScreen>
  );
}
function Walks() {
  const result = useResource(load);
  const shared = useResource(loadShared);
  return (
    <Screen>
      <SavedWalks />
      {shared.data?.map((walk) => (
        <View style={styles.card} key={walk.id}>
          <Text selectable style={styles.heading}>
            {walk.mapName}
          </Text>
          <Text selectable style={styles.detail}>
            {new Date(walk.stoppedAtMs).toLocaleString()} · {walk.confirmedLengthM.toFixed(0)} m
            confirmed
          </Text>
          <Notice>Shared coverage updated</Notice>
        </View>
      ))}
      <Notice error>{shared.error}</Notice>
      <Text accessibilityRole="header" style={styles.heading}>
        Manual walk records
      </Text>
      <Text style={styles.detail}>These records don’t collect GPS or update shared coverage.</Text>
      {result.loading && <Loading />}
      <Notice error>{result.error}</Notice>
      {!result.loading && !result.error && !result.data?.length && (
        <Notice>No manual walk records yet. Add one in the web workspace.</Notice>
      )}
      {result.data?.map((walk) => (
        <WalkCard key={walk.id} walk={walk} reload={result.reload} />
      ))}
      <Action secondary title="Refresh records" disabled={result.loading} onPress={result.reload} />
    </Screen>
  );
}
function WalkCard({ walk, reload }: { walk: Walk; reload: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(walk.name);
  const mutation = useMutation();
  return (
    <View style={styles.card}>
      <Text selectable style={styles.heading}>
        {walk.name}
      </Text>
      <Text selectable style={styles.detail}>
        {walk.mapName} · {new Date(walk.createdAt).toLocaleDateString()}
      </Text>
      {editing ? (
        <>
          <Field label="Walk name (required)" value={name} onChangeText={setName} />
          <Action
            title="Save changes"
            disabled={!name.trim() || mutation.busy}
            onPress={() => {
              void mutation.run(async (api) => {
                await api.updateWalk.mutate({ id: walk.id, name: name.trim() });
                setEditing(false);
                reload();
              });
            }}
          />
          <Action
            secondary
            title="Cancel"
            disabled={mutation.busy}
            onPress={() => {
              setEditing(false);
              setName(walk.name);
            }}
          />
        </>
      ) : (
        <Action
          secondary
          title="Rename"
          disabled={mutation.busy}
          onPress={() => {
            setName(walk.name);
            setEditing(true);
          }}
        />
      )}
      <Action
        danger
        secondary
        title="Delete record"
        disabled={mutation.busy}
        onPress={() =>
          Alert.alert(
            `Delete “${walk.name}”?`,
            'This permanently deletes this manual record. It does not delete local GPS test data.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  void mutation.run(async (api) => {
                    await api.deleteWalk.mutate({ id: walk.id });
                    reload();
                  });
                },
              },
            ],
          )
        }
      />
      <Notice error>{mutation.error}</Notice>
    </View>
  );
}
