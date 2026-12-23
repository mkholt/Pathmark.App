import { openSavedWalk, SavedWalkCard } from '@/components/saved-walk-card';
import { useLocalWalks } from '@/hooks/use-local-walks';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { MobileApi, Walk } from '@/api/client';
import { useResource, useSession } from '@/api/session';
import { useMutation } from '@/api/use-mutation';
import { Action, Field, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { styles } from '@/theme';
import { loadUploadedWalks, UploadedWalkActions } from '@/components/uploaded-walk-actions';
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
  const shared = useResource(loadUploadedWalks);
  const { offline } = useSession();
  const [showHidden, setShowHidden] = useState(false);
  const local = useLocalWalks();
  const saved = local.walks.filter((walk) => walk.state === 'pending' && !!walk.payload).reverse();
  const byReceipt = new Map(
    local.walks.flatMap((walk) => (walk.receipt ? ([[walk.receipt.id, walk]] as const) : [])),
  );
  const uploaded = shared.data?.filter((walk) => !walk.hidden || showHidden) ?? [];
  const loading = result.loading || shared.loading;
  return (
    <Screen>
      <Text accessibilityRole="header" style={styles.heading}>
        Saved on this device
      </Text>
      {local.loading && <Loading />}
      <Notice error>{local.error}</Notice>
      {!local.loading && !local.error && !saved.length && (
        <Notice>No walks waiting to upload on this device.</Notice>
      )}
      {saved.map((walk) => (
        <SavedWalkCard key={walk.localId} walk={walk} />
      ))}
      <Text accessibilityRole="header" style={styles.heading}>
        Uploaded walks
      </Text>
      {offline ? (
        <Notice>Reconnect to view your uploaded walk history.</Notice>
      ) : (
        <>
          <Notice>Hide a walk from your history without changing shared coverage.</Notice>
          {shared.loading && !shared.data && <Loading />}
          <Notice error>{shared.error}</Notice>
          {(showHidden || !!shared.data?.some((walk) => walk.hidden)) && (
            <Action
              secondary
              title={showHidden ? 'Show only visible walks' : 'Show hidden walks'}
              onPress={() => setShowHidden(!showHidden)}
            />
          )}
          {shared.data && !uploaded.length && <Notice>No uploaded walks to show.</Notice>}
          {uploaded.map((walk) => {
            const savedWalk = byReceipt.get(walk.id);
            return (
              <View style={styles.card} key={walk.id}>
                <Text selectable style={styles.heading}>
                  {savedWalk?.name ?? walk.mapName}
                </Text>
                {savedWalk?.route && (
                  <Text selectable style={styles.detail}>
                    Route: {savedWalk.route.name}
                  </Text>
                )}
                <Text selectable style={styles.detail}>
                  {new Date(walk.stoppedAtMs).toLocaleString()} · {walk.confirmedLengthM.toFixed(0)}{' '}
                  m confirmed
                </Text>
                {savedWalk && (
                  <Action
                    secondary
                    icon="map"
                    title="Review saved walk"
                    onPress={() => openSavedWalk(savedWalk.localId)}
                  />
                )}
                <UploadedWalkActions walk={walk} reload={shared.reload} loading={shared.loading} />
              </View>
            );
          })}
        </>
      )}
      <Text accessibilityRole="header" style={styles.heading}>
        Manual walk records
      </Text>
      <Text style={styles.detail}>These records don’t collect GPS or update shared coverage.</Text>
      {loading && !result.data && <Loading />}
      <Notice error>{result.error}</Notice>
      {!result.loading && !result.error && !result.data?.length && (
        <Notice>No manual walk records yet. Add one in the web workspace.</Notice>
      )}
      {result.data?.map((walk) => (
        <WalkCard key={walk.id} walk={walk} reload={result.reload} />
      ))}
      <Action
        secondary
        icon="refresh"
        title={loading ? 'Refreshing online records…' : 'Refresh online records'}
        busy={loading}
        onPress={() => {
          result.reload();
          shared.reload();
        }}
      />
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
            icon="save"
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
            icon="close"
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
          icon="edit"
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
        icon="trash"
        title="Delete record"
        disabled={mutation.busy}
        onPress={() =>
          Alert.alert(
            `Delete “${walk.name}”?`,
            'This permanently deletes this manual record. It does not affect saved walks.',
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
