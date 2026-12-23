import { useCallback, useRef, useState } from 'react';
import { Alert, Text, View, useWindowDimensions } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import type { MobileApi } from '@/api/client';
import { useResource, useSession } from '@/api/session';
import { useMutation } from '@/api/use-mutation';
import { discardPending, removeUploadedWalkCopy, sharePending } from '@/area-collection';
import { Action, Loading, Notice, PrivateScreen, Screen } from '@/components/ui';
import { RoadwayMap } from '@/components/roadway-map';
import { UploadedWalkActions } from '@/components/uploaded-walk-actions';
import { useLocalWalks } from '@/hooks/use-local-walks';
import { cachedMapPacket } from '@/map-cache';
import { formatRoadDistance } from '@/maps/road-segment';
import type { WalkShareRejection } from '@/participant-store';
import { styles } from '@/theme';

const rejectionMessage: Record<WalkShareRejection, string> = {
  unavailable: 'This area is unavailable or your access has changed.',
  conflict: 'This walk no longer matches the area on the server.',
  invalid: 'The server could not accept this walk.',
  deleted: 'This walk was deleted online and cannot be uploaded again. Discard the saved copy.',
};

export default function SavedWalkRoute() {
  const { session, origin } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <PrivateScreen>
      <SavedWalkDetail key={JSON.stringify([origin, session?.id, id])} id={id} />
    </PrivateScreen>
  );
}

function useWalkPacket(graphId: string | undefined) {
  return useResource(
    useCallback(() => (graphId ? cachedMapPacket(graphId) : Promise.resolve(null)), [graphId]),
  );
}

function SavedWalkDetail({ id }: { id: string }) {
  const { session, origin, offline } = useSession();
  const local = useLocalWalks();
  const walk = local.walks.find(
    (candidate) => candidate.localId === id && candidate.state !== 'collecting',
  );
  const payload = walk?.payload;
  const map = useWalkPacket(payload?.graphId);
  const descriptor = map.data?.descriptor;
  const packet =
    descriptor &&
    payload &&
    descriptor.graphFingerprint === payload.graphFingerprint &&
    descriptor.policyFingerprint === payload.policyFingerprint &&
    descriptor.settingsFingerprint === payload.settingsFingerprint
      ? map.data
      : null;
  const mutation = useMutation();
  const [touching, setTouching] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState('');
  const [rejection, setRejection] = useState<WalkShareRejection>();
  const updating = useRef(false);
  const window = useWindowDimensions();

  if (local.loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (!walk || !payload || !session || !origin)
    return (
      <Screen>
        <Notice error={!!local.error}>
          {local.error || 'This walk is not saved on this device.'}
        </Notice>
      </Screen>
    );

  const owner = session.id;
  const server = origin;
  const coveredIds = new Set(payload.confirmedChunkIds);
  const length =
    walk.receipt?.confirmedLengthM ??
    packet?.overlay.pieces.features.reduce(
      (sum, piece) =>
        sum + (coveredIds.has(piece.properties.chunkId) ? piece.properties.lengthM : 0),
      0,
    );

  async function upload() {
    if (updating.current || offline) return;
    updating.current = true;
    setRejection(undefined);
    setDiscardError('');
    try {
      await mutation.run(async (api) => {
        const rejected = await sharePending(server, owner, api, id);
        setRejection(rejected[id]);
        local.reload();
      });
    } finally {
      updating.current = false;
    }
  }

  function confirmDiscard(name: string) {
    Alert.alert(
      `Discard the walk in ${name}?`,
      'This removes the saved walk from this device. It won’t remove any coverage already uploaded.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard walk',
          style: 'destructive',
          onPress: () => {
            if (updating.current) return;
            updating.current = true;
            setDiscardError('');
            setDiscarding(true);
            void discardPending(server, owner, id)
              .then((removed) => {
                local.reload();
                if (removed) router.dismissTo('/walks');
                else setDiscardError('This walk is no longer available to discard.');
              })
              .catch(() => {
                setDiscardError('Could not discard this walk. Try again.');
              })
              .finally(() => {
                setDiscarding(false);
                updating.current = false;
              });
          },
        },
      ],
    );
  }
  return (
    <Screen scrollEnabled={!touching}>
      <Stack.Screen options={{ title: walk.name }} />
      <View style={styles.card}>
        <Text selectable style={styles.heading}>
          {walk.state === 'shared' ? 'Upload receipt saved' : 'Saved on this device'}
        </Text>
        {walk.route && (
          <Text selectable style={styles.detail}>
            Route: {walk.route.name}
          </Text>
        )}
        <Text selectable style={styles.detail}>
          Started {new Date(payload.startedAtMs).toLocaleString()}
        </Text>
        <Text selectable style={styles.detail}>
          Ended {new Date(payload.stoppedAtMs).toLocaleString()}
        </Text>
        <Text selectable style={styles.text}>
          {length !== undefined
            ? `${formatRoadDistance(length)} of road covered on this walk`
            : payload.confirmedChunkIds.length
              ? 'Road coverage saved'
              : 'No road coverage confirmed'}
        </Text>
      </View>
      {packet ? (
        <RoadwayMap
          saved
          routeChunkIds={walk.route?.chunkIds}
          packet={packet}
          progress={payload}
          onInteractionChange={setTouching}
          height={Math.max(220, Math.min(560, window.height * 0.55))}
        />
      ) : map.loading ? (
        <Loading />
      ) : (
        <Notice>The map for this walk is unavailable on this device.</Notice>
      )}
      {walk.receipt && !offline && (
        <SavedUploadActions id={walk.receipt.id} owner={owner} origin={server} />
      )}
      {walk.receipt && offline && <Notice>Reconnect to manage this upload.</Notice>}
      {walk.state === 'pending' && (
        <>
          <Notice>
            {offline
              ? 'Offline · Reconnect to upload coverage.'
              : 'Upload to add this walk’s coverage to the shared area map.'}
          </Notice>
          <Notice error>
            {mutation.error ||
              (rejection && `Upload failed. ${rejectionMessage[rejection]}`) ||
              discardError}
          </Notice>
          <Action
            icon="upload"
            title={mutation.busy ? 'Uploading…' : 'Upload coverage'}
            busy={mutation.busy}
            disabled={offline || discarding}
            onPress={() => void upload()}
          />
          <Action
            secondary
            danger
            icon="trash"
            title={discarding ? 'Discarding…' : 'Discard walk'}
            busy={discarding}
            disabled={mutation.busy}
            onPress={() => confirmDiscard(walk.name)}
          />
        </>
      )}
    </Screen>
  );
}

function SavedUploadActions({ id, owner, origin }: { id: string; owner: string; origin: string }) {
  const uploaded = useResource(
    useCallback(
      async (api: MobileApi, signal: AbortSignal) => {
        const result = await api.getCoverageWalk.query({ id }, { signal });
        if (result.deleted && !signal.aborted) await removeUploadedWalkCopy(origin, owner, id);
        return result;
      },
      [id, origin, owner],
    ),
  );
  if (uploaded.data?.walk)
    return (
      <UploadedWalkActions
        walk={uploaded.data.walk}
        reload={uploaded.reload}
        loading={uploaded.loading}
        onDeleted={() => router.dismissTo('/walks')}
      />
    );
  if (uploaded.loading) return <Loading />;
  return (
    <Notice error={!!uploaded.error}>
      {uploaded.error || 'This upload is no longer available on the server.'}
    </Notice>
  );
}
