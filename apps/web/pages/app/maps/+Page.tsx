import type { MapView, InviteView, InvitePreview } from '../../../src/client';
import { useCallback, useState, lazy, Suspense } from 'react';
import {
  Badge,
  Button,
  CopyButton,
  Group,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  MapPinPlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useAction, useApi, useResource, useSession } from '../../../src/api';
import { Empty, Failure, Loading, PageHeading } from '../../../src/components';
import { GpxReport } from '../../../src/gpx-report';

const AreaSetup = lazy(() =>
  import('../../../src/area-setup').then((module) => ({ default: module.AreaSetup })),
);

const ManualCoverage = lazy(() =>
  import('../../../src/manual-coverage').then((module) => ({ default: module.ManualCoverage })),
);

export default function MapsPage() {
  const api = useApi();
  const maps = useResource(
    useCallback((signal: AbortSignal) => api.listMaps.query(undefined, { signal }), [api]),
  );
  const [covering, setCovering] = useState<MapView | null>(null);
  const [reporting, setReporting] = useState<MapView | null>(null);
  const [settingUp, setSettingUp] = useState<MapView | null>(null);
  const [management, setManagement] = useState<{ map: MapView; kind: 'delete' | 'export' } | null>(
    null,
  );
  const manage = useAction();
  const { session } = useSession();
  const action = useAction();
  const [editor, setEditor] = useState<MapView | 'new' | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [joining, setJoining] = useState(false);
  const [token, setToken] = useState('');
  const [preview, setPreview] = useState<InvitePreview>();
  const [inviting, setInviting] = useState<MapView | null>(null);
  const [invite, setInvite] = useState<InviteView>();
  const edit = (map: MapView | 'new') => {
    action.clearError();
    setName(map === 'new' ? '' : map.name);
    setDescription(map === 'new' ? '' : map.description);
    setEditor(map);
  };
  const save = async () => {
    if (!editor) return;
    if (editor === 'new')
      await api.createMap.mutate({
        name,
        description,
      });
    else await api.updateMap.mutate({ id: editor.id, name, description });
    setEditor(null);
    maps.reload();
  };
  const openManagement = (map: MapView, kind: 'delete' | 'export') => {
    manage.clearError();
    setManagement({ map, kind });
  };
  const confirmManagement = async () => {
    if (!management) return;
    const { map, kind } = management;
    if (kind === 'delete') {
      await api.deleteMap.mutate({ id: map.id });
      maps.reload();
    } else {
      const data = await api.exportMapCoverage.query({ id: map.id });
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const file = document.createElement('a');
      file.href = url;
      file.download = `pathmark-coverage-${map.id}.json`;
      file.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setManagement(null);
  };
  const openInvite = (map: MapView) => {
    action.clearError();
    setInvite(undefined);
    setInviting(map);
  };
  return (
    <>
      <PageHeading
        eyebrow="MAP WORKSPACE"
        title="Maps"
        action={
          <Group>
            <Button
              variant="default"
              leftSection={<UserPlus size={17} />}
              onClick={() => {
                action.clearError();
                setToken('');
                setPreview(undefined);
                setJoining(true);
              }}
            >
              Join a map
            </Button>
            <Button leftSection={<Plus size={18} />} onClick={() => edit('new')}>
              Create a map
            </Button>
          </Group>
        }
      >
        Create a map or join by invitation.
      </PageHeading>
      <Failure message={maps.error} retry={maps.reload} />
      {maps.loading ? (
        <Loading />
      ) : maps.data?.length ? (
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          {maps.data.map((map) => (
            <Paper key={map.id} p="xl" withBorder className="map-card">
              <Stack gap="md">
                <Group gap={6}>
                  {map.isCreator && <Badge variant="light">Creator</Badge>}
                  {map.isWalker && (
                    <Badge color="blue" variant="light">
                      Walker
                    </Badge>
                  )}
                  {session.isAdmin && (
                    <Badge color="gray" variant="outline">
                      Admin access
                    </Badge>
                  )}
                </Group>
                <Title order={2} size="h3">
                  {map.name}
                </Title>
                <Text c="dimmed" size="sm">
                  {map.description || 'No description yet.'}
                </Text>
                <Text size="xs" c="dimmed">
                  {map.graphId ? 'Reviewed roadway geometry' : 'Draft · No geometry'}
                </Text>
                {map.graphId && (map.isWalker || session.isAdmin) && (
                  <Group>
                    <Button
                      h={44}
                      leftSection={<MapPinPlus size={18} />}
                      onClick={() => setCovering(map)}
                    >
                      Add coverage
                    </Button>
                    <Button
                      h={44}
                      variant="default"
                      leftSection={<Upload size={18} />}
                      onClick={() => setReporting(map)}
                    >
                      Report coverage from GPX
                    </Button>
                  </Group>
                )}
                {(map.isCreator || session.isAdmin) && (
                  <Group mt="xs">
                    <Button variant="default" onClick={() => setSettingUp(map)}>
                      Set up area
                    </Button>
                    <Button
                      variant="light"
                      size="sm"
                      leftSection={<Pencil size={15} />}
                      onClick={() => edit(map)}
                    >
                      Edit details
                    </Button>
                    <Button
                      variant="default"
                      size="sm"
                      leftSection={<KeyRound size={15} />}
                      onClick={() => openInvite(map)}
                    >
                      Invite a walker
                    </Button>
                    {map.graphId && (
                      <Button
                        h={44}
                        variant="default"
                        leftSection={<Download size={17} />}
                        onClick={() => openManagement(map, 'export')}
                      >
                        Export coverage
                      </Button>
                    )}
                    <Button
                      h={44}
                      color="red"
                      variant="subtle"
                      leftSection={<Trash2 size={17} />}
                      onClick={() => openManagement(map, 'delete')}
                    >
                      Delete map
                    </Button>
                  </Group>
                )}
              </Stack>
            </Paper>
          ))}
        </SimpleGrid>
      ) : (
        !maps.error && (
          <Empty title="No maps yet">
            Create a map, or ask a map creator for an invitation code to join their map.
          </Empty>
        )
      )}
      <Modal
        opened={management !== null}
        onClose={() => {
          if (!manage.busy) setManagement(null);
        }}
        withCloseButton={!manage.busy}
        title={management?.kind === 'delete' ? 'Delete map?' : 'Export coverage'}
        centered
      >
        {management && (
          <Stack>
            <Failure message={manage.error} />
            {management.kind === 'delete' ? (
              <Text>
                Deleting <strong>{management.map.name}</strong> permanently removes all its shared
                coverage, including coverage from earlier map versions. Invitations will stop
                working. Private walk records are not deleted.
              </Text>
            ) : (
              <Text>
                Download shared roadway coverage for <strong>{management.map.name}</strong> as JSON,
                grouped by map version. The file includes the shapes of covered road sections, not
                GPS recordings or contributor details. Share it only with people who should see this
                map’s coverage.
              </Text>
            )}
            <Group justify="end">
              <Button
                variant="default"
                h={44}
                disabled={manage.busy}
                data-autofocus
                onClick={() => setManagement(null)}
              >
                Cancel
              </Button>
              <Button
                h={44}
                color={management.kind === 'delete' ? 'red' : undefined}
                loading={manage.busy}
                onClick={() => void manage.run(confirmManagement)}
              >
                {management.kind === 'delete' ? 'Delete map' : 'Download JSON'}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      {reporting && <GpxReport map={reporting} close={() => setReporting(null)} />}
      <Modal
        opened={covering !== null}
        onClose={() => setCovering(null)}
        title={covering ? `Manual coverage · ${covering.name}` : 'Manual coverage'}
        size="xl"
        centered
      >
        {covering && (
          <Suspense fallback={<Loading />}>
            <ManualCoverage key={covering.id} mapId={covering.id} />
          </Suspense>
        )}
      </Modal>
      <Modal
        opened={settingUp !== null}
        onClose={() => setSettingUp(null)}
        title="Set up roadway area"
        size="min(88rem, 100%)"
        classNames={{ content: 'area-editor-dialog', inner: 'area-editor-frame' }}
        padding="lg"
        closeButtonProps={{ 'aria-label': 'Close area editor' }}
        centered
      >
        {settingUp && (
          <Suspense fallback={<Loading />}>
            <AreaSetup
              map={settingUp}
              saved={() => {
                setSettingUp(null);
                maps.reload();
              }}
            />
          </Suspense>
        )}
      </Modal>
      <Modal
        opened={editor !== null}
        onClose={() => {
          if (!action.busy) setEditor(null);
        }}
        title={editor === 'new' ? 'Create a map' : 'Edit map details'}
        centered
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(save);
          }}
        >
          <Stack>
            <Failure message={action.error} />
            <TextInput
              label="Map name"
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              autoFocus
            />
            <Textarea
              label="Description"
              maxLength={1000}
              value={description}
              onChange={(event) => setDescription(event.currentTarget.value)}
              minRows={3}
            />
            <Text c="dimmed" size="xs">
              You get creator access. Join by invitation to add walks. Use Set up area to review
              roadway geometry.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" disabled={action.busy} onClick={() => setEditor(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={action.busy}>
                {editor === 'new' ? 'Create map' : 'Save changes'}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      <Modal
        opened={joining}
        onClose={() => {
          if (!action.busy) setJoining(false);
        }}
        title="Join a map"
        centered
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              if (!preview) {
                setPreview(await api.previewInvite.mutate({ token: token.trim() }));
                return;
              }
              await api.joinMap.mutate({ token: token.trim() });
              setJoining(false);
              setToken('');
              maps.reload();
            });
          }}
        >
          <Stack>
            <Failure message={action.error} />
            <Text size="sm" c="dimmed">
              Enter a code from the map creator. One use; expires after seven days.
            </Text>
            <TextInput
              label="Invitation code"
              value={token}
              onChange={(event) => {
                setToken(event.currentTarget.value);
                setPreview(undefined);
              }}
              required
              minLength={64}
              maxLength={64}
              autoComplete="off"
              autoFocus
            />
            {preview && (
              <Paper withBorder p="md">
                <Text fw={600}>{preview.name}</Text>
                <Text size="sm" c="dimmed">
                  {preview.description || 'No description.'}
                </Text>
                <Text size="xs" mt="sm">
                  Access: walker
                </Text>
              </Paper>
            )}
            <Group justify="flex-end">
              <Button type="submit" loading={action.busy}>
                {preview ? 'Join as walker' : 'Review invitation'}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
      <Modal
        opened={inviting !== null}
        onClose={() => {
          if (!action.busy) {
            setInviting(null);
            setInvite(undefined);
          }
        }}
        title={`Invite a walker${inviting ? ` to ${inviting.name}` : ''}`}
        centered
      >
        <Stack>
          <Failure message={action.error} />
          {invite ? (
            <>
              <Text size="sm">
                Share privately with one walker. Copy before closing; the code cannot be retrieved
                later.
              </Text>
              <Text className="invite-code">{invite.token}</Text>
              <Text size="xs" c="dimmed">
                Expires {new Date(invite.expiresAt).toLocaleString()}
              </Text>
              <Group justify="space-between">
                <CopyButton value={invite.token}>
                  {({ copied, copy }) => (
                    <Button
                      variant="light"
                      leftSection={copied ? <Check size={16} /> : <Copy size={16} />}
                      onClick={copy}
                    >
                      {copied ? 'Copied' : 'Copy code'}
                    </Button>
                  )}
                </CopyButton>
                <Button
                  color="red"
                  variant="subtle"
                  loading={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await api.revokeInvite.mutate({ id: inviting!.id, inviteId: invite.id });
                      setInvite(undefined);
                      setInviting(null);
                    })
                  }
                >
                  Revoke code
                </Button>
              </Group>
            </>
          ) : (
            <>
              <Text size="sm" c="dimmed">
                Single-use code. Grants walker access only.
              </Text>
              <Button
                loading={action.busy}
                onClick={() =>
                  void action.run(async () =>
                    setInvite(await api.createInvite.mutate({ id: inviting!.id })),
                  )
                }
              >
                Create invitation code
              </Button>
            </>
          )}
        </Stack>
      </Modal>
    </>
  );
}
