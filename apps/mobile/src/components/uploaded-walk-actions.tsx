import { Alert } from 'react-native';
import type { MobileApi, RouterOutputs } from '@/api/client';
import { useSession } from '@/api/session';
import { useMutation } from '@/api/use-mutation';
import { removeUploadedWalkCopy } from '@/area-collection';
import { Action, Notice } from '@/components/ui';

type UploadedWalk = RouterOutputs['listCoverageWalks'][number];
export const loadUploadedWalks = (api: MobileApi, signal: AbortSignal) =>
  api.listCoverageWalks.query(undefined, { signal });

type Change = 'undo' | 'restore' | 'delete';
const labels = { undo: 'Undo coverage', restore: 'Re-add coverage', delete: 'Delete walk' };
const consequences = {
  undo: 'This removes the contribution from the shared map. Sections covered by other walks or manual coverage stay covered. You can re-add it later.',
  delete:
    'This permanently deletes the uploaded walk and any saved copy on this device. Its coverage is already undone and cannot be re-added after deletion.',
};

export function UploadedWalkActions({
  walk,
  reload,
  loading,
  onDeleted,
}: {
  walk: UploadedWalk;
  reload: () => void;
  loading: boolean;
  onDeleted?: () => void;
}) {
  const { offline, session, origin } = useSession();
  const mutation = useMutation();
  const disabled = mutation.busy || loading || offline;
  const confirm = (change: Change) => {
    const message =
      change === 'restore'
        ? walk.appliesToCurrentMap
          ? 'This restores the walk’s coverage on the current map.'
          : 'This restores the walk’s original coverage. It won’t count on the current map.'
        : consequences[change];
    Alert.alert(
      `${labels[change]}?`,
      `${walk.mapName} · ${new Date(walk.stoppedAtMs).toLocaleString()}\n\n${message}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: labels[change],
          style: change === 'restore' ? 'default' : 'destructive',
          onPress: () => {
            void mutation.run(async (api) => {
              const input = { id: walk.id };
              if (change === 'undo') await api.undoCoverageWalk.mutate(input);
              if (change === 'restore') await api.restoreCoverageWalk.mutate(input);
              if (change === 'delete') {
                await api.deleteUndoneCoverageWalk.mutate(input);
                if (walk.isOwn && origin && session)
                  await removeUploadedWalkCopy(origin, session.id, walk.id);
                onDeleted?.();
              }
              reload();
            });
          },
        },
      ],
    );
  };
  return (
    <>
      {walk.hidden && <Notice>Hidden from your walk history</Notice>}
      {walk.undone && <Notice>Coverage undone</Notice>}
      <Notice error>{mutation.error}</Notice>
      <Action
        secondary
        title={walk.hidden ? 'Unhide walk' : 'Hide walk'}
        disabled={disabled}
        onPress={() =>
          void mutation.run(async (api) => {
            await api.setCoverageWalkHidden.mutate({ id: walk.id, hidden: !walk.hidden });
            reload();
          })
        }
      />
      {walk.canUndo && (
        <Action
          secondary
          danger
          title={labels.undo}
          disabled={disabled}
          onPress={() => confirm('undo')}
        />
      )}
      {walk.canRestore && (
        <Action
          secondary
          title={labels.restore}
          disabled={disabled}
          onPress={() => confirm('restore')}
        />
      )}
      {walk.undone && (
        <Action
          secondary
          danger
          icon="trash"
          title={labels.delete}
          disabled={disabled}
          onPress={() => confirm('delete')}
        />
      )}
    </>
  );
}
