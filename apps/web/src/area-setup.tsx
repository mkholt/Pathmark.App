import { useCallback, useMemo, useState, useRef } from 'react';
import { Button, Checkbox, FileInput, Group, Stack, Text, Textarea } from '@mantine/core';
import {
  areaBoundaryError,
  boundaryFeature,
  decodePolygon,
  type Coordinate,
} from '@pathmark/maps/boundary';
import { useApi, useAction, useResource } from './api';
import type { MapView, RouterOutputs } from './client';
import { Failure, Loading } from './components';
import { BoundaryMap } from './boundary-map';
import { areaViewportExtent, inSnapshotExtent } from './boundary-edit';
import { groupRoadways, roadwayLines, RoadwayReview } from './roadway-review';
export function AreaSetup({ map, saved }: { map: MapView; saved: () => void }) {
  const api = useApi();
  const area = useResource(
    useCallback((signal) => api.getMapEditorArea.query({ id: map.id }, { signal }), [api, map.id]),
  );
  if (area.loading) return <Loading />;
  if (!area.data) return <Failure message={area.error} retry={area.reload} />;
  return <AreaEditor map={map} saved={saved} initialArea={area.data} />;
}

function AreaEditor({
  map,
  saved,
  initialArea,
}: {
  map: MapView;
  saved: () => void;
  initialArea: RouterOutputs['getMapEditorArea'];
}) {
  const fileVersion = useRef(0);
  const initialRings = initialArea.rings;
  const [reading, setReading] = useState(false);
  const api = useApi(),
    action = useAction();
  const extent = useResource(
    useCallback(
      (signal) => api.getMapImportExtent.query({ id: map.id }, { signal }),
      [api, map.id],
    ),
  );
  const [mapFocus, setMapFocus] = useState<Coordinate[] | undefined>(initialRings?.[0]);
  const [rings, setRings] = useState<Coordinate[][]>(initialRings ?? [[]]),
    [json, setJson] = useState(''),
    [message, setMessage] = useState(''),
    [xml, setXml] = useState<string>();
  const reviewMap = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<'boundary' | 'roads' | 'review'>(
    initialArea.draft ? 'roads' : 'boundary',
  );
  const [draft, setDraft] = useState(initialArea.draft),
    [selected, setSelected] = useState(
      () =>
        new Set(initialArea.draft?.roads.filter((r) => r.eligible && r.selected).map((r) => r.id)),
    ),
    [highlighted, setHighlighted] = useState<string>(),
    [reviewed, setReviewed] = useState(false);
  const groups = useMemo(() => (draft ? groupRoadways(draft.roads) : []), [draft]);
  const activeStretch = groups
    .flatMap((group) => group.stretches)
    .find(({ road }) => road.id === highlighted);
  const selectRoad = (roadIds: string[], included: boolean) => {
    if (action.busy) return;
    setSelected((ids) => {
      const next = new Set(ids);
      for (const id of roadIds) {
        if (included) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setReviewed(false);
  };
  const change = (next: Coordinate[][]) => {
    if (action.busy) return;
    action.clearError();
    setRings(next);
    setDraft(null);
    setSelected(new Set());
    setHighlighted(undefined);
    setReviewed(false);
  };
  const limit = extent.data;
  const viewport = useMemo(
    () => areaViewportExtent(limit, initialRings?.[0]),
    [limit, initialRings],
  );
  const outside =
    !!limit && rings.some((ring) => ring.some((point) => !inSnapshotExtent(point, limit)));
  const valid = !areaBoundaryError(rings) && !outside;
  const loadRoads = () =>
    void action.run(async () => {
      const next = await api.importMapArea.mutate({
        id: map.id,
        boundary: boundaryFeature(rings[0], rings.slice(1)),
        osmXml: xml,
      });
      setDraft(next);
      setStep('roads');
      setSelected(new Set(next.roads.filter((r) => r.eligible && r.selected).map((r) => r.id)));
      setHighlighted(undefined);
      setMapFocus([...rings[0]]);
      setReviewed(false);
    });
  const cannotLoad = !valid || action.busy || reading || !!message || (!limit && xml === undefined);
  return (
    <Stack gap="sm">
      <Failure message={action.error || message} />
      <Group gap="md" aria-label="Setup steps">
        {(['boundary', 'roads', 'review'] as const).map((value, index) => (
          <Text
            key={value}
            size="sm"
            fw={step === value ? 700 : 400}
            aria-current={step === value ? 'step' : undefined}
          >
            {index + 1}. {['Boundary', 'Required roadways', 'Review and save'][index]}
          </Text>
        ))}
      </Group>
      <Text size="sm" c="dimmed">
        {step === 'boundary'
          ? 'Draw a boundary up to 50 km². Add exclusions, then load roadways.'
          : step === 'roads'
            ? 'Select the required roadway stretches.'
            : 'Check the boundary and selected stretches before saving.'}
      </Text>
      <div className={step !== 'boundary' && draft ? 'area-roadway-review' : undefined}>
        {viewport ? (
          <BoundaryMap
            extent={viewport}
            focus={mapFocus}
            rings={rings}
            change={change}
            roads={draft?.roads}
            selected={selected}
            highlighted={highlighted}
            highlightRoad={setHighlighted}
            disabled={action.busy || step === 'review'}
            readOnly={step !== 'boundary'}
            roadActions={
              draft &&
              step === 'roads' && (
                <Group gap="xs" ref={reviewMap} className="roadway-map-actions">
                  <Text size="sm" role="status">
                    {activeStretch
                      ? `${activeStretch.fullLabel} · ${selected.has(activeStretch.road.id) ? 'Included' : 'Removed'}`
                      : 'No stretch highlighted.'}
                  </Text>
                  {activeStretch && (
                    <Button
                      variant="default"
                      disabled={action.busy}
                      onClick={() =>
                        selectRoad([activeStretch.road.id], !selected.has(activeStretch.road.id))
                      }
                    >
                      {selected.has(activeStretch.road.id)
                        ? 'Remove from required roads'
                        : 'Restore to required roads'}
                    </Button>
                  )}
                </Group>
              )
            }
          />
        ) : extent.loading ? (
          <Text size="sm" role="status">
            Loading the snapshot extent…
          </Text>
        ) : (
          <Failure
            message={
              extent.error || 'The snapshot extent is unavailable. The area map cannot open.'
            }
            retry={extent.reload}
          />
        )}
        {draft && step === 'roads' && (
          <RoadwayReview
            key={draft.id}
            groups={groups}
            dataAsOf={draft.source.dataAsOf}
            selected={selected}
            highlighted={highlighted}
            disabled={action.busy}
            selectRoad={selectRoad}
            showRoad={(road) => {
              setHighlighted(road.id);
              setMapFocus(roadwayLines(road).flat());
              reviewMap.current?.scrollIntoView({ block: 'nearest' });
            }}
          />
        )}
        {draft && step === 'review' && (
          <Stack gap="sm">
            <Text fw={600}>Selected road stretches</Text>
            <ul className="roadway-groups">
              {groups
                .filter((group) => group.stretches.some(({ road }) => selected.has(road.id)))
                .map((group) => (
                  <li key={group.name}>
                    {group.name} ·{' '}
                    {group.stretches.filter(({ road }) => selected.has(road.id)).length} stretches
                  </li>
                ))}
            </ul>
            <Checkbox
              disabled={action.busy}
              checked={reviewed}
              label="I reviewed the boundary, roadway selection and access."
              onChange={(event) => setReviewed(event.currentTarget.checked)}
            />
            <Text size="sm">
              Saving creates a new map version. Existing walks keep their version.
            </Text>
            <Button
              disabled={!reviewed || !selected.size || action.busy}
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await api.publishMapArea.mutate({
                    id: map.id,
                    draftId: draft.id,
                    requiredWayIds: [...selected],
                    reviewed: true,
                  });
                  saved();
                })
              }
            >
              Convert and save geometry
            </Button>
          </Stack>
        )}
      </div>
      {viewport && !limit && !extent.loading && (
        <Failure
          message="The regional road data is unavailable. You can still view the saved boundary or import an OSM file."
          retry={extent.reload}
        />
      )}
      {outside && (
        <Failure message="Move or replace the boundary points outside the snapshot extent before loading roads." />
      )}
      {step === 'boundary' && (
        <div className="area-editor-footer">
          <details className="area-editor-import">
            <summary>Import options</summary>
            <Stack gap="sm" pb="sm">
              <Textarea
                disabled={action.busy}
                label="GeoJSON boundary"
                description="A Polygon or Polygon Feature. The first ring is the outer boundary; any inner rings are exclusions."
                minRows={4}
                value={json}
                onChange={(e) => setJson(e.currentTarget.value)}
              />
              <Button
                style={{ alignSelf: 'start' }}
                variant="default"
                disabled={action.busy}
                onClick={() => {
                  try {
                    const value = JSON.parse(json);
                    const geometry = value?.type === 'Feature' ? value.geometry : value;
                    if (geometry?.type !== 'Polygon')
                      throw new Error('Use a GeoJSON Polygon or Polygon Feature.');
                    const next = decodePolygon(geometry.coordinates);
                    if (
                      limit &&
                      next.some((ring) => ring.some((point) => !inSnapshotExtent(point, limit)))
                    )
                      throw new Error('The GeoJSON boundary must be within the snapshot extent.');
                    change(next);
                    setMapFocus(next[0]);
                    setMessage('');
                  } catch (error) {
                    setMessage(
                      error instanceof SyntaxError
                        ? 'Enter valid GeoJSON.'
                        : error instanceof Error
                          ? error.message
                          : 'Could not read the GeoJSON boundary.',
                    );
                  }
                }}
              >
                Apply GeoJSON boundary
              </Button>
              <FileInput
                disabled={action.busy}
                label="Optional OSM XML file"
                accept=".osm,.xml,text/xml"
                clearable
                onChange={(file) => {
                  const version = ++fileVersion.current;
                  setXml(undefined);
                  setReading(false);
                  if (!file) {
                    setMessage('');
                    return;
                  }
                  if (file.size > 10000000) {
                    setMessage('OSM file is too large. Clear it and choose a smaller source.');
                    return;
                  }
                  setReading(true);
                  void file
                    .text()
                    .then((text) => {
                      if (fileVersion.current === version) {
                        setXml(text);
                        setMessage('');
                      }
                    })
                    .catch(() => {
                      if (fileVersion.current === version) setMessage('Could not read OSM source.');
                    })
                    .finally(() => {
                      if (fileVersion.current === version) setReading(false);
                    });
                }}
              />
              <Text size="sm" c="dimmed">
                Automatic imports use the server’s cached regional OpenStreetMap data. Pathmark does
                not send the boundary or recorded GPS locations to the data provider.
              </Text>
              {draft && (
                <Group>
                  <Button variant="default" disabled={cannotLoad} onClick={loadRoads}>
                    Reload OSM roads
                  </Button>
                </Group>
              )}
            </Stack>
          </details>
          <Button disabled={cannotLoad} loading={action.busy} onClick={loadRoads}>
            Load OSM roads
          </Button>
          {draft && (
            <Button variant="default" onClick={() => setStep('roads')}>
              Keep current roadway selection
            </Button>
          )}
        </div>
      )}
      {step === 'roads' && (
        <Group>
          <Button
            disabled={!selected.size || action.busy}
            onClick={() => {
              setMapFocus([...rings[0]]);
              setHighlighted(undefined);
              setStep('review');
            }}
          >
            Review and save
          </Button>
          <Button variant="default" disabled={action.busy} onClick={() => setStep('boundary')}>
            Edit boundary
          </Button>
        </Group>
      )}
      {step === 'review' && (
        <Button
          variant="default"
          w="fit-content"
          disabled={action.busy}
          onClick={() => setStep('roads')}
        >
          Back to roadways
        </Button>
      )}
    </Stack>
  );
}
