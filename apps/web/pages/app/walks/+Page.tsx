import type { WalkView } from '../../../src/client';
import { useCallback, useState } from 'react';
import {
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useAction, useApi, useResource, useSession } from '../../../src/api';
import { Empty, Failure, Loading, PageHeading } from '../../../src/components';
import { UploadedWalks } from '../../../src/uploaded-walks';
export default function WalksPage() {
  const api = useApi();
  const walks = useResource(
    useCallback((signal: AbortSignal) => api.listWalks.query(undefined, { signal }), [api]),
  );
  const maps = useResource(
    useCallback((signal: AbortSignal) => api.listMaps.query(undefined, { signal }), [api]),
  );
  const { session } = useSession();
  const action = useAction();
  const [editor, setEditor] = useState<WalkView | 'new' | null>(null);
  const [deleting, setDeleting] = useState<WalkView | null>(null);
  const [name, setName] = useState('');
  const [mapId, setMapId] = useState<string | null>(null);
  const availableMaps = maps.data?.filter((map) => map.isWalker || session.isAdmin) ?? [];
  const edit = (walk: WalkView | 'new') => {
    action.clearError();
    setEditor(walk);
    setName(walk === 'new' ? '' : walk.name);
    setMapId(walk === 'new' ? null : walk.mapId);
  };
  return (
    <>
      <PageHeading
        eyebrow="WALK RECORDS"
        title={session.isAdmin ? 'Walks' : 'Your walks'}
        action={
          <Button
            leftSection={<Plus size={18} />}
            onClick={() => edit('new')}
            disabled={!availableMaps.length}
          >
            Add walk record
          </Button>
        }
      >
        Manage manual walk records and uploaded coverage.
        {session.isAdmin ? ' Admin access includes all records.' : ''}
      </PageHeading>
      <Title order={2} mb="sm">
        Manual walk records
      </Title>
      <Failure
        message={walks.error || maps.error}
        retry={() => {
          walks.reload();
          maps.reload();
        }}
      />
      {walks.loading ? (
        <Loading />
      ) : walks.data?.length ? (
        <Stack>
          {walks.data.map((walk) => (
            <Paper p="lg" withBorder key={walk.id}>
              <Group justify="space-between">
                <Stack gap={5}>
                  <Group>
                    <Title order={2} size="h4">
                      {walk.name}
                    </Title>
                    {!walk.isOwn && (
                      <Badge color="gray" variant="light">
                        Admin access
                      </Badge>
                    )}
                  </Group>
                  <Text size="sm" c="dimmed">
                    {walk.mapName} · Added {new Date(walk.createdAt).toLocaleDateString()}
                  </Text>
                </Stack>
                <Group gap="xs">
                  <Button
                    variant="subtle"
                    leftSection={<Pencil size={16} />}
                    onClick={() => edit(walk)}
                  >
                    Rename
                  </Button>
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<Trash2 size={16} />}
                    onClick={() => {
                      action.clearError();
                      setDeleting(walk);
                    }}
                  >
                    Delete
                  </Button>
                </Group>
              </Group>
            </Paper>
          ))}
        </Stack>
      ) : (
        !walks.error && (
          <Empty title="No walk records yet">
            Join a map as a walker, then add a manual record here.
          </Empty>
        )
      )}
      <Stack mt="xl">
        <UploadedWalks />
      </Stack>
      <Modal
        opened={editor !== null}
        onClose={() => {
          if (!action.busy) setEditor(null);
        }}
        title={editor === 'new' ? 'Add walk record' : 'Rename walk'}
        centered
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              if (!editor || (editor === 'new' && !mapId)) return;
              if (editor === 'new') await api.createWalk.mutate({ id: mapId!, name });
              else await api.updateWalk.mutate({ id: editor.id, name });
              setEditor(null);
              walks.reload();
            });
          }}
        >
          <Stack>
            <Failure message={action.error} />
            {editor === 'new' && (
              <Select
                label="Map"
                placeholder="Choose a map you walk"
                data={availableMaps.map((map) => ({ value: map.id, label: map.name }))}
                value={mapId}
                onChange={setMapId}
                required
              />
            )}
            <TextInput
              label="Walk name"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              required
              autoFocus
            />
            <Group justify="flex-end">
              <Button variant="default" disabled={action.busy} onClick={() => setEditor(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={action.busy}>
                Save record
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      <Modal
        opened={deleting !== null}
        onClose={() => {
          if (!action.busy) setDeleting(null);
        }}
        title="Delete walk record?"
        centered
      >
        <Stack>
          <Failure message={action.error} />
          <Text>
            “{deleting?.name}” will be permanently deleted from this workspace. This does not delete
            a walk stored on your phone.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" disabled={action.busy} onClick={() => setDeleting(null)}>
              Keep record
            </Button>
            <Button
              color="red"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await api.deleteWalk.mutate({ id: deleting!.id });
                  setDeleting(null);
                  walks.reload();
                })
              }
            >
              Delete record
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
