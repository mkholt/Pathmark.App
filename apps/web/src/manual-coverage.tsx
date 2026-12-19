import { useCallback, useId, useMemo, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  Group,
  Pagination,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { Search } from 'lucide-react';
import { TRPCClientError } from '@trpc/client';
import { useAction, useApi, useResource } from './api';
import { Failure, Loading } from './components';
import { CoverageMap } from './coverage-map';
import type { RouterOutputs } from './client';

type Coverage = RouterOutputs['getManualCoverage'];
const pageSize = 10;
const searchKey = (value: string) => value.trim().toLocaleLowerCase('da').normalize('NFC');
export function ManualCoverage({ mapId }: { mapId: string }) {
  const api = useApi();
  const { data, error, loading, reload } = useResource(
    useCallback(
      (signal: AbortSignal) => api.getManualCoverage.query({ id: mapId }, { signal }),
      [api, mapId],
    ),
  );
  if (loading) return <Loading />;
  if (error || !data)
    return <Failure message={error ?? 'No reviewed roadway map is available.'} retry={reload} />;
  return <CoverageEditor key={data.graphId} data={data} mapId={mapId} reload={reload} />;
}

function CoverageEditor({
  data,
  mapId,
  reload,
}: {
  data: Coverage;
  mapId: string;
  reload: () => void;
}) {
  const api = useApi();
  const action = useAction();
  const [review, setReview] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [entryId, setEntryId] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [status, setStatus] = useState('');
  const [stale, setStale] = useState(false);
  const [refreshingFrom, setRefreshingFrom] = useState<Coverage>();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const listId = useId();
  const mapPanel = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<{ id: number } | null>(null);
  const covered = useMemo(() => new Set(data.sharedChunkIds), [data.sharedChunkIds]);
  const available = [...selected].filter((id) => !covered.has(id));
  const pieces = data.pieces.features;
  const query = searchKey(filter);
  const hasNames = pieces.some((piece) => piece.properties.roadName);
  const visible = query
    ? pieces.filter(
        ({ properties: { roadName } }) => roadName && searchKey(roadName).includes(query),
      )
    : pieces;
  const matchedRoadName = query ? visible[0]?.properties.roadName : undefined;
  const remainingOnRoad =
    matchedRoadName &&
    visible.every(
      ({ properties }) => searchKey(properties.roadName ?? '') === searchKey(matchedRoadName),
    )
      ? visible.map(({ properties }) => properties.chunkId).filter((id) => !covered.has(id))
      : [];
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visible.length / pageSize)));
  const locked = action.busy || stale || refreshingFrom === data || removing !== undefined;
  const refresh = () => {
    setRefreshingFrom(data);
    reload();
  };
  const clearSelection = () => {
    setEntryId(undefined);
    setSelected(new Set());
    setReview(false);
  };
  const toggle = (id: number) => {
    if (locked) return;
    if (covered.has(id)) {
      setStatus(`Section ${id} is already covered.`);
      return;
    }
    action.clearError();
    setStatus('');
    setEntryId(undefined);
    const next = new Set(available);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    const index = visible.findIndex((piece) => piece.id === id);
    if (index >= 0) setPage(Math.floor(index / pageSize) + 1);
  };
  const save = async () => {
    if (locked || !available.length) return;
    setStatus('');
    const id = entryId ?? crypto.randomUUID();
    setEntryId(id);
    try {
      await api.addManualCoverage.mutate({
        mapId,
        graphId: data.graphId,
        entryId: id,
        chunkIds: available,
      });
    } catch (error) {
      if (error instanceof TRPCClientError && error.data?.code === 'CONFLICT') {
        setStale(true);
        return;
      }
      throw error;
    }
    clearSelection();
    setFocused(null);
    setStatus('Shared coverage updated.');
    refresh();
  };
  const remove = async (entry: string) => {
    setStatus('');
    await api.removeManualCoverage.mutate({ mapId, entryId: entry });
    setRemoving(undefined);
    setStatus('Manual entry removed.');
    refresh();
  };
  return (
    <Stack>
      <Text size="sm">
        Select the roadway sections you walked. Saving adds them to shared coverage without creating
        a GPS walk.
      </Text>
      <div className="area-roadway-review">
        <Stack ref={mapPanel}>
          <CoverageMap
            bounds={data.bounds}
            pieces={data.pieces}
            selected={selected}
            covered={covered}
            pick={review ? undefined : toggle}
            focused={focused}
          />
        </Stack>
        <Stack gap="sm">
          <Title order={3} size="h4">
            {review ? 'Selected road stretches' : 'Road stretches'}
          </Title>
          {review ? (
            <ul className="roadway-groups">
              {pieces
                .filter((piece) => available.includes(piece.properties.chunkId))
                .map(({ properties }) => (
                  <li key={properties.chunkId}>
                    {properties.roadName || `Section ${properties.chunkId}`} ·{' '}
                    {Math.round(properties.lengthM)} m
                  </li>
                ))}
            </ul>
          ) : (
            <>
              {hasNames ? (
                <TextInput
                  type="search"
                  label="Search by road name"
                  size="md"
                  leftSection={<Search size={16} aria-hidden="true" />}
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.currentTarget.value);
                    setPage(1);
                  }}
                />
              ) : (
                <Text size="sm" c="dimmed">
                  Road names are not available for this map. Use the map or the section list.
                </Text>
              )}
              {!query && (
                <Button
                  h={44}
                  variant="default"
                  aria-expanded={browsing}
                  aria-controls={listId}
                  onClick={() => setBrowsing(!browsing)}
                >
                  Select from the section list
                </Button>
              )}
              <div id={listId} hidden={!query && !browsing}>
                {query && (
                  <Text size="sm" role="status" mb={visible.length ? 'xs' : undefined}>
                    {visible.length
                      ? `${visible.length} matching ${visible.length === 1 ? 'section' : 'sections'}.`
                      : 'No road names match your search.'}
                  </Text>
                )}
                <Stack gap="xs">
                  {remainingOnRoad.length > 1 && (
                    <Button
                      variant="default"
                      h={44}
                      disabled={locked || remainingOnRoad.every((id) => selected.has(id))}
                      onClick={() => {
                        action.clearError();
                        setStatus('');
                        setEntryId(undefined);
                        setSelected(new Set([...available, ...remainingOnRoad]));
                      }}
                    >
                      Select all {remainingOnRoad.length} uncovered sections
                    </Button>
                  )}
                  {visible
                    .slice((currentPage - 1) * pageSize, currentPage * pageSize)
                    .map(({ properties: { chunkId, lengthM, roadName } }) => (
                      <Group key={chunkId} justify="space-between" gap="xs">
                        <Checkbox
                          label={`Section ${chunkId} · ${roadName ? `${roadName} · ` : ''}${Math.max(1, Math.round(lengthM))} m${covered.has(chunkId) ? ' · Covered' : ''}`}
                          checked={available.includes(chunkId)}
                          disabled={locked || covered.has(chunkId)}
                          onChange={() => toggle(chunkId)}
                        />
                        <Button
                          variant="subtle"
                          h={44}
                          aria-label={`Show section ${chunkId} on map`}
                          onClick={() => {
                            setFocused({ id: chunkId });
                            mapPanel.current?.scrollIntoView({ block: 'nearest' });
                          }}
                        >
                          Show on map
                        </Button>
                      </Group>
                    ))}
                  {visible.length > pageSize && (
                    <Pagination
                      total={Math.ceil(visible.length / pageSize)}
                      value={currentPage}
                      onChange={setPage}
                    />
                  )}
                </Stack>
              </div>
            </>
          )}
          <Failure message={action.error} />
          {stale && (
            <Failure
              message="The map or entry changed. Reload the map and select the sections again."
              retry={() => {
                setStale(false);
                clearSelection();
                refresh();
              }}
            />
          )}
          <Text role="status" size="sm">
            {status ||
              `${available.length} ${available.length === 1 ? 'section' : 'sections'} selected.`}
          </Text>
          <Group>
            <Button
              h={44}
              disabled={locked || !available.length}
              loading={action.busy && !removing}
              onClick={() => {
                if (review) void action.run(save);
                else setReview(true);
              }}
            >
              {review ? 'Save manual coverage' : 'Review selection'}
            </Button>
            {review && (
              <Button
                h={44}
                variant="default"
                disabled={action.busy}
                onClick={() => setReview(false)}
              >
                Back to selection
              </Button>
            )}
            {!review && available.length > 0 && (
              <Button
                h={44}
                variant="default"
                disabled={locked}
                onClick={() => {
                  clearSelection();
                  action.clearError();
                  setStatus('');
                }}
              >
                Clear selection
              </Button>
            )}
          </Group>
        </Stack>
      </div>
      <Title order={3} size="h4">
        Manual entries
      </Title>
      {data.entries.length === 0 && (
        <Text size="sm" c="dimmed">
          No manual entries to manage.
        </Text>
      )}
      {data.entries.map((entry) => (
        <Paper key={entry.id} p="sm" withBorder>
          <Group justify="space-between">
            <div>
              <Text size="sm">
                {entry.chunkIds.length} {entry.chunkIds.length === 1 ? 'section' : 'sections'}
                {entry.graphId !== data.graphId && ' · Previous map version'}
              </Text>
              <Text size="xs" c="dimmed" component="time" dateTime={entry.createdAt}>
                {new Date(entry.createdAt).toLocaleString()}
              </Text>
            </div>
            {removing !== entry.id && (
              <Button
                h={44}
                variant="default"
                disabled={locked}
                onClick={() => {
                  action.clearError();
                  setRemoving(entry.id);
                }}
              >
                Remove entry
              </Button>
            )}
          </Group>
          {removing === entry.id && (
            <Stack gap="xs" mt="sm">
              <Text size="sm">
                Remove this manual entry? Sections covered by a GPS walk or another entry will stay
                covered.
              </Text>
              <Group>
                <Button
                  h={44}
                  variant="default"
                  disabled={action.busy}
                  onClick={() => setRemoving(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  h={44}
                  color="red"
                  loading={action.busy}
                  onClick={() => void action.run(() => remove(entry.id))}
                >
                  Remove manual coverage
                </Button>
              </Group>
            </Stack>
          )}
        </Paper>
      ))}
    </Stack>
  );
}
