import { useCallback } from 'react';
import { Button, Group, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { ArrowRight, Footprints, Map, Pencil } from 'lucide-react';
import { useResource, useSession, useApi } from '../../../src/api';
import { Failure, Loading, PageHeading } from '../../../src/components';
export default function Overview() {
  const api = useApi();
  const { session } = useSession();
  const maps = useResource(
    useCallback((signal: AbortSignal) => api.listMaps.query(undefined, { signal }), [api]),
  );
  const walks = useResource(
    useCallback((signal: AbortSignal) => api.listWalks.query(undefined, { signal }), [api]),
  );
  return (
    <>
      <PageHeading eyebrow="YOUR WORKSPACE" title="Overview">
        Maps and walk records. Phone sync is not connected yet.
      </PageHeading>
      <Failure
        message={maps.error || walks.error}
        retry={() => {
          maps.reload();
          walks.reload();
        }}
      />
      {maps.loading || walks.loading ? (
        <Loading />
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 3 }} mb="xl">
          {[
            {
              title: session.isAdmin ? 'All maps' : 'Your maps',
              count: maps.data?.length,
              icon: Map,
            },
            {
              title: 'Maps you create',
              count: maps.data?.filter((m) => m.isCreator).length,
              icon: Pencil,
            },
            {
              title: 'Your walk records',
              count: walks.data?.filter((w) => w.isOwn).length,
              icon: Footprints,
            },
          ].map((stat) => (
            <Paper key={stat.title} withBorder p="xl" className="stat-card">
              <Group justify="space-between">
                <Text c="dimmed" size="sm">
                  {stat.title}
                </Text>
                <ThemeIcon variant="light">
                  <stat.icon size={18} />
                </ThemeIcon>
              </Group>
              <Text size="36px" fw={650} mt="sm">
                {stat.count ?? '—'}
              </Text>
            </Paper>
          ))}
        </SimpleGrid>
      )}
      <Paper withBorder p="xl">
        <Group justify="space-between" gap="lg">
          <Stack gap={6}>
            <Title order={2} size="h3">
              Start with a map
            </Title>
            <Text c="dimmed">Create a map or join by invitation.</Text>
          </Stack>
          <Button component="a" href="/app/maps" rightSection={<ArrowRight size={17} />}>
            Go to maps
          </Button>
        </Group>
      </Paper>
    </>
  );
}
