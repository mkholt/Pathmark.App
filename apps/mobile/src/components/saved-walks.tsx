import { useState } from 'react';
import { Text, View } from 'react-native';
import { Action, Notice } from '@/components/ui';
import { useLocalWalks } from '@/hooks/use-local-walks';
import { useMutation } from '@/api/use-mutation';
import { useSession } from '@/api/session';
import { sharePending } from '@/area-collection';
import { styles } from '@/theme';
import type { MobileApi } from '@/api/client';
import type { WalkShareRejection, WalkShareRejections } from '@/participant-store';

const rejectionMessage: Record<WalkShareRejection, string> = {
  unavailable: 'Not shared. The area is unavailable or your access has changed.',
  conflict:
    'Not shared. The map or walk data differs from the server. Refresh the area before retrying.',
  invalid: 'Not shared. The server could not accept this walk.',
};
export function SavedWalks({ only }: { only?: string } = {}) {
  const { session, api, origin, offline } = useSession();
  const local = useLocalWalks();
  const mutation = useMutation();
  const [result, setResult] = useState<{ api: MobileApi; rejections: WalkShareRejections }>();
  const rejections = result?.api === api ? result.rejections : {};
  function share(localId?: string) {
    void mutation.run(async (client) => {
      if (!session || !origin) return;
      try {
        const rejected = await sharePending(origin, session.id, client, localId);
        setResult((previous) => ({
          api: client,
          rejections:
            localId && previous?.api === client
              ? { ...previous.rejections, [localId]: rejected[localId] }
              : rejected,
        }));
      } finally {
        local.reload();
      }
    });
  }
  const pending = local.walks.filter(
    (walk) => walk.state === 'pending' && (!only || walk.localId === only),
  );
  return (
    <View style={{ gap: 12 }}>
      <Notice error>{local.error || mutation.error}</Notice>
      {pending.map((walk) => {
        const rejection = rejections[walk.localId];
        return (
          <View key={walk.localId} style={styles.card}>
            <Text selectable style={styles.heading}>
              {walk.name}
            </Text>
            <Notice error={!!rejection}>
              {rejection
                ? `Saved on this device. ${rejectionMessage[rejection]}`
                : 'Saved on this device · Sharing pending'}
            </Notice>
            <Text selectable style={styles.detail}>
              {walk.payload?.confirmedChunkIds.length ?? 0} confirmed roadway sections
            </Text>
            <Action
              secondary={!only}
              title="Share coverage"
              disabled={mutation.busy || offline}
              onPress={() => share(walk.localId)}
            />
          </View>
        );
      })}
      {!!pending.length && offline && (
        <Notice>Offline · Share when connected. Your walk stays saved here.</Notice>
      )}
      {!only && !!pending.length && (
        <Action
          title={mutation.busy ? 'Sharing…' : 'Share saved walks'}
          disabled={mutation.busy || offline}
          onPress={() => share()}
        />
      )}
    </View>
  );
}
