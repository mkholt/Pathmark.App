import { useState } from 'react';
import { ActionIcon, Checkbox, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { LocateFixed, Search } from 'lucide-react';
import type { Coordinate } from '@pathmark/maps/boundary';
import type { RouterOutputs } from './client';

export type DraftRoad = NonNullable<RouterOutputs['getMapDraft']>['roads'][number];

const roadName = (name: string) => name.trim().normalize().toLocaleLowerCase('da');
const byName = new Intl.Collator('da', { sensitivity: 'accent', numeric: true });

export function groupRoadways(roads: DraftRoad[]) {
  const groups = new Map<string, { name: string; roads: DraftRoad[] }>();
  for (const road of roads) {
    if (!road.eligible) continue;
    const key = roadName(road.name);
    const group = groups.get(key);
    if (group) group.roads.push(road);
    else groups.set(key, { name: road.name.trim(), roads: [road] });
  }
  return [...groups.values()]
    .sort((a, b) => byName.compare(a.name, b.name))
    .map(({ name, roads }) => ({
      name,
      stretches: roads.map((road, index) => ({
        road,
        label: roads.length > 1 ? `Stretch ${index + 1}` : name,
        fullLabel: roads.length > 1 ? `${name} · Stretch ${index + 1}` : name,
      })),
    }));
}

export function roadwayLines(road: DraftRoad): Coordinate[][] {
  const lines = road.requiredGeometry?.coordinates ?? [road.geometry.coordinates];
  return lines.map((line) => line.map(([lng, lat]) => [lng, lat]));
}

export function RoadwayReview({
  groups,
  dataAsOf,
  selected,
  highlighted,
  disabled,
  selectRoad,
  showRoad,
}: {
  groups: ReturnType<typeof groupRoadways>;
  dataAsOf?: string | null;
  selected: ReadonlySet<string>;
  highlighted?: string;
  disabled: boolean;
  selectRoad: (id: string, included: boolean) => void;
  showRoad: (road: DraftRoad) => void;
}) {
  const [filter, setFilter] = useState('');
  const query = roadName(filter);
  const visible = groups.filter(({ name }) => roadName(name).includes(query));
  const renderStretch = ({
    road,
    label,
    fullLabel,
  }: (typeof groups)[number]['stretches'][number]) => (
    <Group gap="xs" wrap="nowrap" align="start" className="roadway-stretch">
      <Checkbox
        aria-label={`Include ${fullLabel}`}
        className="roadway-inclusion"
        disabled={disabled}
        checked={selected.has(road.id)}
        label={label}
        description={`${road.highway} · ${road.lengthM.toFixed(0)} m eligible${road.warning ? ` · ${road.warning}` : ''}`}
        onChange={(event) => selectRoad(road.id, event.currentTarget.checked)}
      />
      <ActionIcon
        variant={highlighted === road.id ? 'light' : 'default'}
        aria-current={highlighted === road.id || undefined}
        aria-label={`Show ${fullLabel} on map`}
        title={`Show ${fullLabel} on map`}
        disabled={disabled}
        onClick={() => showRoad(road)}
      >
        <LocateFixed size={18} />
      </ActionIcon>
    </Group>
  );
  return (
    <Stack component="section" aria-label="Review required roadways" gap="xs">
      <Title order={3} size="h5">
        Review required roadways
      </Title>
      {dataAsOf && (
        <Text size="sm">
          OpenStreetMap data as of {new Date(dataAsOf).toISOString().slice(0, 10)} (UTC)
        </Text>
      )}
      <Text size="sm" role="status">
        {selected.size} selected. Amber is included; dashed gray is removed. This is not visited
        coverage.
      </Text>
      <TextInput
        type="search"
        label="Filter by road name"
        leftSection={<Search size={16} />}
        value={filter}
        onChange={(event) => setFilter(event.currentTarget.value)}
      />
      {visible.length ? (
        <ul role="list" className="roadway-groups" aria-label="Roads">
          {visible.map(({ name, stretches }) => (
            <li key={name}>
              {stretches.length === 1 ? (
                renderStretch(stretches[0])
              ) : (
                <>
                  <Text fw={600}>{name}</Text>
                  <ul role="list" className="roadway-stretches" aria-label={`${name} stretches`}>
                    {stretches.map((stretch) => (
                      <li key={stretch.road.id}>{renderStretch(stretch)}</li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Text size="sm" role="status">
          {groups.length
            ? 'No road names match your filter.'
            : 'No eligible roadways in this area.'}
        </Text>
      )}
    </Stack>
  );
}
