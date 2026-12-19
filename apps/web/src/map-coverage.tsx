import { useCallback } from 'react';
import { Stack, Text } from '@mantine/core';
import { useApi, useResource } from './api';
import type { MapView } from './client';
import { Failure, Loading } from './components';
import { CoverageMap } from './coverage-map';

export function MapCoverage({ map }: { map: MapView }) {
  const api = useApi();
  const result = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        const area = await api.getArea.query({ id: map.id }, { signal });
        if (!area.graph) return null;
        const packet = await api.getMapBundle.query(
          { id: map.id, graphId: area.graph.id },
          { signal },
        );
        return { area, packet };
      },
      [api, map.id],
    ),
  );
  if (result.loading) return <Loading />;
  if (!result.data)
    return (
      <Failure message={result.error || 'No reviewed map is available.'} retry={result.reload} />
    );
  const { area, packet } = result.data;
  return (
    <Stack>
      <Text>
        {area.sharedChunkIds.length} of {packet.overlay.requiredChunkCount} roadway sections covered
      </Text>
      <CoverageMap
        pieces={packet.overlay.pieces}
        bounds={packet.overlay.bounds}
        covered={new Set(area.sharedChunkIds)}
        selected={new Set()}
        focused={null}
      />
    </Stack>
  );
}
