import { useCallback, useState } from 'react';
import {
  Button,
  Checkbox,
  Group,
  NumberInput,
  Pagination,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { TRPCClientError } from '@trpc/client';
import type { RouterOutputs } from './client';
import { useAction, useApi, useResource } from './api';
import { CoverageMap } from './coverage-map';
import { Failure, Loading } from './components';

type RoutesData = RouterOutputs['getMapRoutes'];
type Routes = NonNullable<RoutesData['plan']>['routes'];
const pageSize = 12;

export function MapRoutes({ mapId }: { mapId: string }) {
  const [version, setVersion] = useState(0);
  return <RoutesLoader key={version} mapId={mapId} reload={() => setVersion((v) => v + 1)} />;
}

function RoutesLoader({ mapId, reload }: { mapId: string; reload: () => void }) {
  const api = useApi();
  const result = useResource(
    useCallback(
      (signal: AbortSignal) => api.getMapRoutes.query({ id: mapId }, { signal }),
      [api, mapId],
    ),
  );
  if (result.loading) return <Loading />;
  if (!result.data) return <Failure message={result.error} retry={reload} />;
  return <RoutesEditor mapId={mapId} data={result.data} reload={reload} />;
}

function RoutesEditor({
  mapId,
  data,
  reload,
}: {
  mapId: string;
  data: RoutesData;
  reload: () => void;
}) {
  const api = useApi();
  const action = useAction();
  const [plan, setPlan] = useState(data.plan);
  const [draft, setDraft] = useState<Routes | null>(null);
  const [count, setCount] = useState<number | string>(2);
  const [active, setActive] = useState(0);
  const [filter, setFilter] = useState('');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [page, setPage] = useState(1);
  const [focused, setFocused] = useState<{ id: number } | null>(null);
  const [stale, setStale] = useState(false);
  const [status, setStatus] = useState('');

  const routes = draft ?? plan?.routes ?? [];
  const owners = new Map<number, number>();
  routes.forEach((route, index) => route.chunkIds.forEach((id) => owners.set(id, index)));
  const selected = new Set(routes[active]?.chunkIds);
  const pieces = data.pieces.features;
  const lengths = routes.map(() => 0);
  for (const { properties } of pieces) {
    const owner = owners.get(properties.chunkId);
    if (owner !== undefined) lengths[owner] += properties.lengthM;
  }
  const unassigned = pieces.length - owners.size;
  const nameOf = (index: number) => routes[index].name.trim() || `Route ${index + 1}`;
  const names = routes.map(({ name }) => name.trim().toLowerCase());
  const validNames = names.every(Boolean) && new Set(names).size === names.length;
  const ready = !unassigned && validNames && routes.every((route) => route.chunkIds.length > 0);
  const locked = action.busy || stale;
  const query = filter.trim().toLowerCase();
  const visible = pieces.filter(
    ({ properties: { chunkId, roadName } }) =>
      (draft ? !onlyUnassigned || !owners.has(chunkId) : selected.has(chunkId)) &&
      `section ${chunkId} ${roadName ?? ''}`.toLowerCase().includes(query),
  );
  const pages = Math.ceil(visible.length / pageSize);
  const currentPage = Math.min(page, Math.max(1, pages));

  const begin = (next: Routes | null) => {
    action.clearError();
    setDraft(next);
    setActive(0);
    setPage(1);
    setFilter('');
    setOnlyUnassigned(false);
    setStatus('');
  };
  const run = (task: () => Promise<void>) =>
    void action.run(async () => {
      try {
        await task();
      } catch (error) {
        if (error instanceof TRPCClientError && error.data?.code === 'CONFLICT') setStale(true);
        throw error;
      }
    });
  const toggle = (id: number) => {
    if (!draft || locked) return;
    action.clearError();
    const previous = owners.get(id);
    setDraft(
      draft.map((route, index) => {
        if (index === previous)
          return { ...route, chunkIds: route.chunkIds.filter((chunkId) => chunkId !== id) };
        if (index === active) return { ...route, chunkIds: [...route.chunkIds, id] };
        return route;
      }),
    );
    setStatus(
      previous === active
        ? `Section ${id} is unassigned.`
        : `Section ${id} assigned to ${nameOf(active)}.`,
    );
  };
  const addRoute = () => {
    const nextNumber = Array.from({ length: routes.length + 1 }, (_, index) => index + 1).find(
      (n) => !names.includes(`route ${n}`),
    );
    setDraft([...routes, { name: `Route ${nextNumber}`, chunkIds: [] }]);
    setActive(routes.length);
    setStatus('');
  };

  return (
    <Stack>
      <Text>
        Routes divide the required roadways into parts. Saving routes does not mark sections as
        covered.
      </Text>
      {!plan && !draft && <Text>No routes have been saved for this map version.</Text>}
      {data.canEdit && data.maxRoutes < 2 && (
        <Text>At least two roadway sections are needed to split this map.</Text>
      )}
      {data.canEdit && data.maxRoutes >= 2 && (
        <Stack gap="xs">
          {!draft && (
            <Button
              w="fit-content"
              variant="default"
              h={44}
              disabled={locked}
              onClick={() =>
                begin(
                  plan?.routes ?? [
                    { name: 'Route 1', chunkIds: [] },
                    { name: 'Route 2', chunkIds: [] },
                  ],
                )
              }
            >
              {plan ? 'Edit routes' : 'Set up manually'}
            </Button>
          )}
          <Group align="end">
            <NumberInput
              label="Number of routes"
              value={count}
              onChange={setCount}
              min={2}
              max={data.maxRoutes}
              allowDecimal={false}
              disabled={locked}
            />
            <Button
              variant="default"
              h={44}
              disabled={locked || typeof count !== 'number' || count < 2 || count > data.maxRoutes}
              onClick={() => {
                if (typeof count === 'number')
                  run(async () =>
                    begin(
                      await api.previewMapRouteSplit.query({ mapId, graphId: data.graphId, count }),
                    ),
                  );
              }}
            >
              Preview auto split
            </Button>
          </Group>
          <Text size="sm" c="dimmed">
            Auto split groups nearby sections by roadway length. Parts may be disconnected.
            {draft && ' Previewing a new split replaces this draft, not the saved routes.'}
          </Text>
        </Stack>
      )}
      {routes.length > 0 && (
        <>
          <Title order={2} size="h4">
            {draft ? 'Route draft' : 'Saved routes'}
          </Title>
          <Group role="group" aria-label="Routes">
            {routes.map((route, index) => (
              <Button
                key={index}
                variant={index === active ? 'light' : 'default'}
                mih={44}
                maw="100%"
                h="auto"
                py="xs"
                styles={{ label: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }}
                aria-pressed={index === active}
                onClick={() => {
                  setActive(index);
                  setPage(1);
                }}
              >
                {nameOf(index)} · {Math.round(lengths[index])} m · {route.chunkIds.length}{' '}
                {route.chunkIds.length === 1 ? 'section' : 'sections'}
              </Button>
            ))}
          </Group>
          {draft && (
            <Stack gap="xs">
              <TextInput
                label="Route name"
                required
                maxLength={120}
                disabled={locked}
                value={routes[active].name}
                onChange={(event) => {
                  const name = event.currentTarget.value;
                  setDraft(
                    routes.map((route, index) => (index === active ? { ...route, name } : route)),
                  );
                }}
              />
              <Group>
                <Button
                  variant="default"
                  h={44}
                  disabled={locked || routes.length >= data.maxRoutes}
                  onClick={addRoute}
                >
                  Add route
                </Button>
                <Button
                  variant="default"
                  h={44}
                  disabled={locked || routes.length <= 2}
                  onClick={() => {
                    setDraft(routes.filter((_, index) => index !== active));
                    setActive(0);
                    setStatus(
                      `${nameOf(active)} removed from the draft. Its sections are now unassigned.`,
                    );
                  }}
                >
                  Remove selected route from draft
                </Button>
              </Group>
              <Text size="sm">
                Select sections on the map or in the list to add them to {nameOf(active)}. Selecting
                a section moves it from its current route or unassigns it if it is already in this
                route.
              </Text>
            </Stack>
          )}
          <div className="area-roadway-review">
            <Stack>
              <CoverageMap
                pieces={data.pieces}
                bounds={data.bounds}
                selected={selected}
                focused={focused}
                routePlanning
                pick={draft && !locked ? toggle : undefined}
              />
            </Stack>
            <Stack gap="xs">
              <Title order={3} size="h5">
                {draft ? 'Roadway sections' : `Sections in ${nameOf(active)}`}
              </Title>
              <TextInput
                type="search"
                label="Find roadway sections"
                placeholder="Road name or section number"
                value={filter}
                onChange={(event) => {
                  setFilter(event.currentTarget.value);
                  setPage(1);
                }}
              />
              {draft && (
                <Checkbox
                  label="Show only unassigned sections"
                  checked={onlyUnassigned}
                  onChange={(event) => {
                    setOnlyUnassigned(event.currentTarget.checked);
                    setPage(1);
                  }}
                />
              )}
              {!visible.length && <Text size="sm">No sections match.</Text>}
              {visible
                .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                .map(({ properties: { chunkId, lengthM, roadName } }) => {
                  const owner = owners.get(chunkId);
                  const label = `Section ${chunkId} · ${roadName ? `${roadName} · ` : ''}${Math.round(lengthM)} m`;
                  return (
                    <Group key={chunkId} justify="space-between" gap="xs">
                      {draft ? (
                        <Checkbox
                          label={`${label} · ${owner === undefined ? 'Unassigned' : nameOf(owner)}`}
                          checked={owner === active}
                          disabled={locked}
                          onChange={() => toggle(chunkId)}
                        />
                      ) : (
                        <Text size="sm">{label}</Text>
                      )}
                      <Button
                        variant="subtle"
                        h={44}
                        aria-label={`Show section ${chunkId} on map`}
                        onClick={() => setFocused({ id: chunkId })}
                      >
                        Show on map
                      </Button>
                    </Group>
                  );
                })}
              {pages > 1 && <Pagination total={pages} value={currentPage} onChange={setPage} />}
            </Stack>
          </div>
        </>
      )}
      <Text role="status" size="sm">
        {status} {draft && `${unassigned} ${unassigned === 1 ? 'section' : 'sections'} unassigned.`}
      </Text>
      {draft && !ready && (
        <Text size="sm">
          To save, give each route a different name and at least one section, and assign every
          section.
        </Text>
      )}
      <Failure message={action.error} />
      {stale && (
        <Button variant="default" w="fit-content" onClick={reload}>
          Discard draft and reload routes
        </Button>
      )}
      {draft && (
        <Group>
          <Button
            h={44}
            loading={action.busy}
            disabled={locked || !ready}
            onClick={() =>
              run(async () => {
                setPlan(
                  await api.saveMapRoutes.mutate({
                    mapId,
                    graphId: data.graphId,
                    expectedRevision: plan?.revision ?? null,
                    routes: draft,
                  }),
                );
                setDraft(null);
                setFilter('');
                setPage(1);
                setStatus('Routes saved.');
              })
            }
          >
            Save routes
          </Button>
          <Button
            variant="default"
            h={44}
            disabled={action.busy || stale}
            onClick={() => {
              begin([]);
              setDraft(null);
            }}
          >
            Discard draft
          </Button>
        </Group>
      )}
    </Stack>
  );
}
