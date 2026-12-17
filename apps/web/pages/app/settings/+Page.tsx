import { useCallback, useState } from 'react';
import { Button, Group, Paper, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { Settings } from 'lucide-react';
import { designTokens } from '@pathmark/brand/tokens';
import { useAction, useApi, useResource, useSession } from '../../../src/api';
import { Failure, Loading, PageHeading } from '../../../src/components';
export default function SettingsPage() {
  const { session } = useSession();
  return session.isAdmin ? (
    <AdminSettings />
  ) : (
    <Failure message="System settings are only available to admins." />
  );
}
function AdminSettings() {
  const api = useApi();
  const settings = useResource(
    useCallback((signal: AbortSignal) => api.getSettings.query(undefined, { signal }), [api]),
  );
  const action = useAction();
  return (
    <>
      <PageHeading eyebrow="ADMINISTRATION" title="System settings">
        Manage who can sign in and create maps.
      </PageHeading>
      <BetaAccess />
      <Failure message={settings.error || action.error} retry={settings.reload} />
      {settings.loading ? (
        <Loading />
      ) : (
        settings.data && (
          <Paper p="xl" withBorder>
            <Stack gap="lg">
              <Group>
                <Settings size={22} />
                <Text fw={600}>Map creation</Text>
              </Group>
              <Switch
                label="Allow members to create maps"
                description="Off: only admins can create maps. Existing access is unchanged."
                checked={settings.data.allowMapCreation}
                disabled={action.busy}
                onChange={(event) => {
                  const allowMapCreation = event.currentTarget.checked;
                  void action.run(async () => {
                    await api.updateSettings.mutate({ allowMapCreation });
                    settings.reload();
                  });
                }}
              />
              <Text size="xs" c="dimmed">
                Saved automatically.
              </Text>
              <Button component="a" href="/app/maps" variant="light" w="fit-content">
                View all maps
              </Button>
            </Stack>
          </Paper>
        )
      )}
    </>
  );
}

function BetaAccess() {
  const api = useApi();
  const action = useAction();
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  return (
    <Paper p="xl" mb="lg" withBorder>
      <Stack
        component="form"
        gap="md"
        onSubmit={(event) => {
          event.preventDefault();
          setNotice('');
          void action.run(async () => {
            const { added } = await api.grantBetaAccess.mutate({ email: email.trim() });
            setNotice(
              added
                ? 'Email added to the beta access list.'
                : 'This email is already on the beta access list.',
            );
            setEmail('');
          });
        }}
      >
        <Title order={2} size="h3">
          Beta access
        </Title>
        <Text c="dimmed">
          Add a Google account to let that person sign in. This does not give them access to any
          private maps.
        </Text>
        <TextInput
          label="Google account email"
          description="Use a Gmail or Google Workspace address."
          type="email"
          autoComplete="off"
          size="md"
          maw={460}
          maxLength={254}
          required
          disabled={action.busy}
          value={email}
          onChange={(event) => {
            setEmail(event.currentTarget.value);
            setNotice('');
            action.clearError();
          }}
        />
        <Button type="submit" loading={action.busy} w="fit-content" mih={designTokens.target.web}>
          Grant beta access
        </Button>
        <Failure message={action.error} />
        <Text role="status">{notice}</Text>
      </Stack>
    </Paper>
  );
}
