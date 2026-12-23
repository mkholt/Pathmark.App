import { useCallback, useState } from 'react';
import { Button, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useApi, useResource, useSession } from './api';
import { Failure, Loading } from './components';
import { CoverageMap } from './coverage-map';

export function MapCoverage({ mapId }: { mapId: string }) {
  const api = useApi();
  const { session } = useSession();
  const [selectedWalkId, setSelectedWalkId] = useState<string>();
  const result = useResource(
    useCallback(
      (signal: AbortSignal) => api.getMapCoverage.query({ id: mapId }, { signal }),
      [api, mapId],
    ),
  );
  if (result.loading) return <Loading />;
  if (result.error) return <Failure message={result.error} retry={result.reload} />;
  if (!result.data) return <Text>No reviewed map is available.</Text>;
  const { walks, bounds, pieces, sharedChunkIds, requiredChunkCount } = result.data;
  const selectedWalk = walks.find((walk) => walk.id === selectedWalkId);
  return (
    <Stack>
      <Text>
        {sharedChunkIds.length} of {requiredChunkCount} roadway sections covered
      </Text>
      <CoverageMap
        pieces={pieces}
        bounds={bounds}
        covered={new Set(sharedChunkIds)}
        selected={new Set(selectedWalk?.confirmedChunkIds)}
        focused={null}
      />
      <Stack component="section" aria-labelledby="contributing-walks" gap="sm">
        <Title order={2} size="h3" id="contributing-walks">
          Contributing walks
        </Title>
        <Text size="sm" c="dimmed">
          {!session.isAdmin && 'Only your uploaded walks are listed. '}
          The map total includes shared coverage from all walkers and manual entries.
        </Text>
        {walks.length ? (
          <Stack component="ul" role="list" gap="xs" m={0} p={0} style={{ listStyle: 'none' }}>
            {walks.map((walk) => {
              const stoppedAt = new Date(walk.stoppedAtMs);
              const date = stoppedAt.toLocaleString();
              const count = walk.confirmedChunkIds.length;
              const selected = walk.id === selectedWalk?.id;
              return (
                <Paper component="li" key={walk.id} withBorder p="md">
                  <Group justify="space-between">
                    <div>
                      <Text fw={600}>
                        {walk.isOwn ? 'Your walk' : 'Walk'} ·{' '}
                        <time dateTime={stoppedAt.toISOString()}>{date}</time>
                      </Text>
                      <Text size="sm" c="dimmed">
                        {count} {count === 1 ? 'section' : 'sections'} ·{' '}
                        {Math.round(walk.confirmedLengthM)} m confirmed
                      </Text>
                    </div>
                    <Button
                      variant={selected ? 'filled' : 'default'}
                      h={44}
                      aria-label={`Highlight sections for walk ended ${date}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedWalkId(selected ? undefined : walk.id)}
                    >
                      Highlight sections
                    </Button>
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        ) : (
          <Text size="sm">
            {session.isAdmin
              ? 'No uploaded walks contributed to this coverage yet.'
              : 'None of your uploaded walks contributed to this coverage yet.'}
          </Text>
        )}
      </Stack>
    </Stack>
  );
}
