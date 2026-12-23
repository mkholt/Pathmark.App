import { Badge, Button, Group, Modal, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { Eye, EyeOff, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useAction, useApi, useResource } from './api';
import type { RouterOutputs } from './client';
import { Empty, Failure, Loading } from './components';

type UploadedWalk = RouterOutputs['listCoverageWalks'][number];
type Change = 'undo' | 'restore' | 'delete';
const labels = {
  undo: 'Undo coverage',
  restore: 'Re-add coverage',
  delete: 'Delete walk',
};
const consequences = {
  undo: 'This removes the contribution from the shared map. Sections covered by other walks or manual coverage stay covered. You can re-add it later.',
  delete:
    'This permanently deletes the uploaded walk. Its coverage is already undone and cannot be re-added after deletion. Copies on Android are removed when the saved walk is checked online.',
};

export function UploadedWalks() {
  const api = useApi();
  const walks = useResource(
    useCallback((signal: AbortSignal) => api.listCoverageWalks.query(undefined, { signal }), [api]),
  );
  const action = useAction();
  const [showHidden, setShowHidden] = useState(false);
  const [confirm, setConfirm] = useState<{ walk: UploadedWalk; change: Change } | null>(null);
  const request = (walk: UploadedWalk, change: Change) => {
    action.clearError();
    setConfirm({ walk, change });
  };
  const visible = walks.data?.filter((walk) => !walk.hidden || showHidden) ?? [];
  return (
    <Stack>
      <Title order={2}>Uploaded walks</Title>
      <Text c="dimmed">Hide a walk from your history without changing shared coverage.</Text>
      {(showHidden || !!walks.data?.some((walk) => walk.hidden)) && (
        <Switch
          label="Show hidden walks"
          checked={showHidden}
          onChange={(event) => setShowHidden(event.currentTarget.checked)}
        />
      )}
      <Failure message={walks.error} retry={walks.reload} />
      {!confirm && <Failure message={action.error} />}
      {walks.loading ? (
        <Loading />
      ) : !walks.error && !visible.length ? (
        <Empty title="No uploaded walks to show">
          Walks appear here after their coverage is uploaded. Use Show hidden walks if you’ve hidden
          any.
        </Empty>
      ) : (
        visible.map((walk) => (
          <Paper p="lg" withBorder key={walk.id}>
            <Group justify="space-between">
              <Stack gap={5} miw={0}>
                <Group>
                  <Title order={3} size="h4">
                    {walk.mapName}
                  </Title>
                  {!walk.isOwn && (
                    <Badge color="gray" variant="light">
                      Admin access
                    </Badge>
                  )}
                  {walk.hidden && (
                    <Badge color="gray" variant="light">
                      Hidden
                    </Badge>
                  )}
                  {walk.undone && (
                    <Badge color="gray" variant="light">
                      Coverage undone
                    </Badge>
                  )}
                </Group>
                <Text size="sm" c="dimmed">
                  {new Date(walk.stoppedAtMs).toLocaleString()} · {walk.confirmedLengthM.toFixed(0)}{' '}
                  m confirmed
                </Text>
                <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  Map version ID: {walk.mapVersionId}
                </Text>
              </Stack>
              <Group gap="xs">
                <Button
                  variant="subtle"
                  leftSection={walk.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await api.setCoverageWalkHidden.mutate({ id: walk.id, hidden: !walk.hidden });
                      walks.reload();
                    })
                  }
                >
                  {walk.hidden ? 'Unhide walk' : 'Hide walk'}
                </Button>
                {walk.canUndo && (
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<Undo2 size={16} />}
                    disabled={action.busy}
                    onClick={() => request(walk, 'undo')}
                  >
                    {labels.undo}
                  </Button>
                )}
                {walk.canRestore && (
                  <Button
                    variant="subtle"
                    leftSection={<RotateCcw size={16} />}
                    disabled={action.busy}
                    onClick={() => request(walk, 'restore')}
                  >
                    {labels.restore}
                  </Button>
                )}
                {walk.undone && (
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<Trash2 size={16} />}
                    disabled={action.busy}
                    onClick={() => request(walk, 'delete')}
                  >
                    {labels.delete}
                  </Button>
                )}
              </Group>
            </Group>
          </Paper>
        ))
      )}
      <Modal
        opened={confirm !== null}
        onClose={() => {
          if (!action.busy) setConfirm(null);
        }}
        title={confirm ? `${labels[confirm.change]}?` : undefined}
        centered
      >
        {confirm && (
          <Stack>
            <Failure message={action.error} />
            <Text>
              {confirm.walk.mapName} · {new Date(confirm.walk.stoppedAtMs).toLocaleString()}
            </Text>
            <Text>
              {confirm.change === 'restore'
                ? confirm.walk.appliesToCurrentMap
                  ? 'This restores the walk’s coverage on the current map.'
                  : 'This restores the walk’s original coverage. It won’t count on the current map.'
                : consequences[confirm.change]}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" disabled={action.busy} onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                color={confirm.change === 'restore' ? undefined : 'red'}
                loading={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const input = { id: confirm.walk.id };
                    if (confirm.change === 'undo') await api.undoCoverageWalk.mutate(input);
                    if (confirm.change === 'restore') await api.restoreCoverageWalk.mutate(input);
                    if (confirm.change === 'delete')
                      await api.deleteUndoneCoverageWalk.mutate(input);
                    setConfirm(null);
                    walks.reload();
                  })
                }
              >
                {labels[confirm.change]}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
