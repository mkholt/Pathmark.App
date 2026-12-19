import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Button,
  Group,
  NativeSelect,
  Popover,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import {
  MousePointer2,
  Pencil,
  Plus,
  RectangleHorizontal,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import { designTokens as tokens } from '@pathmark/brand/tokens';
import {
  areaBoundaryError,
  boundaryPreview,
  MAX_BOUNDARY_VERTICES,
  boundaryVertexCount,
  type Coordinate,
} from '@pathmark/maps/boundary';
import { roadwayLines, type DraftRoad } from './roadway-review';
import { inSnapshotExtent, rectangleFromCorners, type SnapshotExtent } from './boundary-edit';
maplibregl.setWorkerUrl(mapWorkerUrl);
type Tool = 'points' | 'pan' | 'rectangle' | 'move' | 'insert';
const modes = [
  { tool: 'points', label: 'Draw points', icon: Pencil },
  { tool: 'rectangle', label: 'Rectangle', icon: RectangleHorizontal },
  { tool: 'pan', label: 'Select', icon: MousePointer2 },
] as const;
type Edit = { before: Coordinate[][]; after: Coordinate[][]; ring: number };
const ringName = (index: number) => (index ? `Exclusion ${index}` : 'Outer boundary');
const ROAD_LINES = 'area-road-lines';
function fitBoundary(map: maplibregl.Map | null, vertices: Coordinate[]) {
  if (!map || !vertices.length) return;
  const bounds = vertices.reduce((b, point) => b.extend(point), new maplibregl.LngLatBounds());
  map.fitBounds(bounds, { padding: 36, maxZoom: 16, duration: 0 });
}
export function BoundaryMap({
  extent,
  focus,
  rings,
  change,
  roads,
  selected,
  highlighted,
  highlightRoad,
  roadActions,
  disabled = false,
  readOnly = false,
}: {
  extent: SnapshotExtent;
  focus?: Coordinate[];
  rings: Coordinate[][];
  change: (rings: Coordinate[][]) => void;
  roads?: DraftRoad[];
  selected: ReadonlySet<string>;
  highlighted?: string;
  highlightRoad: (id?: string) => void;
  roadActions?: ReactNode;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const [ringIndex, setRingIndex] = useState(0);
  const active = rings[ringIndex] ? ringIndex : 0;
  const vertices = rings[active];
  const issue = areaBoundaryError(rings);
  const remainingVertices = MAX_BOUNDARY_VERTICES - boundaryVertexCount(rings);
  const [choice, setChoice] = useState<{ tool: Tool; roads?: DraftRoad[] }>({
    tool: rings[0].length ? 'pan' : 'points',
  });
  // A newly loaded draft opens in Select mode so clicking a road cannot edit the boundary.
  const tool = readOnly || (roads && choice.roads !== roads) ? 'pan' : choice.tool;
  const [history, setHistory] = useState<Edit[]>([]);
  const undo = history.at(-1)?.after === rings ? history.at(-1) : undefined;
  const recordEdit = (next: Coordinate[][]) => {
    // A loaded draft or applied GeoJSON starts a new editing history.
    setHistory((edits) => [
      ...(edits.at(-1)?.after === rings ? edits.slice(-49) : []),
      { before: rings, after: next, ring: active },
    ]);
    change(next);
  };
  const [corner, setCorner] = useState<Coordinate | null>(null);
  const [vertexIndex, setVertexIndex] = useState<number | null>(null);
  const [error, setError] = useState('');
  const point = vertexIndex !== null ? vertices[vertexIndex] : undefined;
  const [west, south, east, north] = extent;
  const [lon, setLon] = useState(() => ((west + east) / 2).toFixed(5));
  const [lat, setLat] = useState(() => ((south + north) / 2).toFixed(5));
  const promptId = useId();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const keyboardFocus = useRef<number | null>(null);
  const placePoint = useRef<(target: Coordinate) => void>(() => undefined);
  const selectMode = useRef<HTMLButtonElement>(null);
  const latest = useRef({
    rings,
    active,
    disabled,
    recordEdit,
    tool,
    corner,
    vertexIndex,
    roads,
    highlightRoad,
  });
  useEffect(() => {
    latest.current = {
      rings,
      active,
      disabled,
      recordEdit,
      tool,
      corner,
      vertexIndex,
      roads,
      highlightRoad,
    };
  });
  const activateTool = (next: Tool) => {
    setChoice({ tool: next, roads });
    if (next === 'points' || next === 'rectangle') setVertexIndex(null);
    setCorner(null);
    setError('');
  };
  const chooseRing = (index: number, mode: Tool = 'pan') => {
    setRingIndex(index);
    setVertexIndex(null);
    activateTool(mode);
  };
  useEffect(() => {
    if (!host.current) return;
    let instance: maplibregl.Map;
    const bounds: [Coordinate, Coordinate] = [
      [west, south],
      [east, north],
    ];
    try {
      instance = new maplibregl.Map({
        container: host.current,
        style: OPENFREEMAP_STYLE,
        bounds,
        maxBounds: bounds,
        renderWorldCopies: false,
        dragRotate: false,
      });
      map.current = instance;
      instance.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    } catch {
      void Promise.resolve().then(() =>
        setError('Map rendering is unavailable. Open Import options to use a GeoJSON boundary.'),
      );
      return;
    }
    placePoint.current = (target) => {
      const editor = latest.current;
      if (editor.disabled || editor.tool === 'pan') return;
      if (!inSnapshotExtent(target, [west, south, east, north])) return;
      const ring = editor.rings[editor.active];
      let next: Coordinate[];
      if (editor.tool === 'rectangle') {
        if (!editor.corner) {
          setCorner(target);
          return;
        }
        const rectangle = rectangleFromCorners(editor.corner, target);
        if (!rectangle) {
          setError('Choose an opposite corner to make a rectangle with a width and height.');
          return;
        }
        next = rectangle;
        setCorner(null);
        setVertexIndex(null);
        setChoice({ tool: 'pan', roads: editor.roads });
      } else if (editor.tool === 'insert' || editor.tool === 'move') {
        const vertex = editor.vertexIndex;
        if (vertex === null || !ring[vertex]) return;
        if (editor.tool === 'insert') {
          if (boundaryVertexCount(editor.rings) >= MAX_BOUNDARY_VERTICES) return;
          next = [...ring.slice(0, vertex + 1), target, ...ring.slice(vertex + 1)];
          setVertexIndex(vertex + 1);
        } else next = ring.map((p, index) => (index === vertex ? target : p));
        setChoice({ tool: 'pan', roads: editor.roads });
      } else {
        if (boundaryVertexCount(editor.rings) >= MAX_BOUNDARY_VERTICES) return;
        next = [...ring, target];
      }
      setError('');
      editor.recordEdit(editor.rings.map((r, i) => (i === editor.active ? next : r)));
    };
    instance.on('click', (event) => {
      const editor = latest.current;
      if (editor.disabled) return;
      if (editor.tool === 'pan' && editor.roads && instance.getLayer(ROAD_LINES)) {
        const { x, y } = event.point;
        const options = { layers: [ROAD_LINES] };
        const hit =
          instance.queryRenderedFeatures(event.point, options)[0] ??
          instance.queryRenderedFeatures(
            [
              [x - 5, y - 5],
              [x + 5, y + 5],
            ],
            options,
          )[0];
        const id: unknown = hit?.properties.roadId;
        editor.highlightRoad(typeof id === 'string' ? id : undefined);
        if (hit) setVertexIndex(null);
        return;
      }
      placePoint.current([event.lngLat.lng, event.lngLat.lat]);
    });
    instance.on('error', () =>
      setError('Basemap unavailable. Use the outline or GeoJSON to edit the boundary.'),
    );
    return () => {
      placePoint.current = () => undefined;
      instance.remove();
      map.current = null;
    };
  }, [west, south, east, north]);
  useEffect(() => {
    // Fit once for a loaded draft or applied GeoJSON, not while a point is being moved.
    map.current?.resize();
    if (focus?.every((point) => inSnapshotExtent(point, [west, south, east, north])))
      fitBoundary(map.current, focus);
  }, [focus, west, south, east, north]);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const items = vertices.map((position, index) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'boundary-vertex';
      element.style.setProperty('--boundary-point-color', tokens.map.selection);
      element.setAttribute('aria-label', `Select point ${index + 1}`);
      element.disabled = disabled || readOnly;
      const marker = new maplibregl.Marker({
        element,
        draggable: !disabled && !readOnly,
        clickTolerance: 4,
      })
        .setLngLat(position)
        .addTo(instance);
      element.addEventListener('click', (event) => {
        event.stopPropagation();
        setVertexIndex(index);
        setCorner(null);
        setError('');
        setChoice({ tool: 'pan', roads: latest.current.roads });
      });
      const move = (lng: number, lat: number) => {
        const editor = latest.current;
        if (editor.disabled || editor.active !== active) {
          marker.setLngLat(position);
          return;
        }
        const next: Coordinate = [
          Math.max(west, Math.min(east, lng)),
          Math.max(south, Math.min(north, lat)),
        ];
        setVertexIndex(index);
        setCorner(null);
        setChoice({ tool: 'pan', roads: latest.current.roads });
        setError('');
        editor.recordEdit(
          editor.rings.map((ring, r) =>
            r === active ? ring.map((p, i) => (i === index ? next : p)) : ring,
          ),
        );
      };
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat();
        move(lng, lat);
      });
      element.addEventListener('keydown', (event) => {
        const offsets: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        };
        const offset = offsets[event.key];
        if (!offset) return;
        event.preventDefault();
        event.stopPropagation();
        const screen = instance.project(position);
        const step = event.shiftKey ? 10 : 1;
        const { lng, lat } = instance.unproject([
          screen.x + offset[0] * step,
          screen.y + offset[1] * step,
        ]);
        keyboardFocus.current = index;
        move(lng, lat);
      });
      return marker;
    });
    markers.current = items;
    if (keyboardFocus.current !== null) {
      items[keyboardFocus.current]?.getElement().focus({ preventScroll: true });
      keyboardFocus.current = null;
    }
    return () => {
      items.forEach((marker) => marker.remove());
      markers.current = [];
    };
  }, [vertices, active, disabled, readOnly, west, south, east, north]);
  useEffect(() => {
    markers.current.forEach((marker, index) =>
      marker.getElement().setAttribute('aria-pressed', String(index === vertexIndex)),
    );
  }, [vertexIndex, vertices, active, disabled, extent]);
  useEffect(() => {
    if (!corner || !map.current) return;
    const element = document.createElement('span');
    element.className = 'boundary-rectangle-corner';
    element.style.setProperty('--boundary-point-color', tokens.map.selection);
    element.setAttribute('aria-hidden', 'true');
    const marker = new maplibregl.Marker({ element }).setLngLat(corner).addTo(map.current);
    return () => {
      marker.remove();
    };
  }, [corner]);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const { boundary, outlines } = boundaryPreview(rings, active, !issue);
    const points = {
      type: 'FeatureCollection' as const,
      features: rings.flatMap((ring, i) =>
        i === active
          ? []
          : ring.map((coordinates) => ({
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'Point' as const, coordinates },
            })),
      ),
    };
    const lines = {
      type: 'FeatureCollection' as const,
      features: (roads ?? [])
        .filter((road) => road.eligible)
        .map((road) => ({
          type: 'Feature' as const,
          properties: {
            roadId: road.id,
            required: selected.has(road.id),
            highlighted: highlighted === road.id,
          },
          geometry: { type: 'MultiLineString' as const, coordinates: roadwayLines(road) },
        })),
    };
    const draw = () => {
      for (const [id, data] of [
        ['area-boundary', boundary],
        ['area-outlines', outlines],
        ['area-points', points],
        ['area-roads', lines],
      ] as const) {
        const source = instance.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (source)
          void source
            .setData(data)
            .catch(() => setError('Map overlay update failed. The boundary input is retained.'));
        else instance.addSource(id, { type: 'geojson', data });
      }
      if (!instance.getLayer('area-fill'))
        instance.addLayer({
          id: 'area-fill',
          type: 'fill',
          source: 'area-boundary',
          paint: { 'fill-color': tokens.map.selection, 'fill-opacity': 0.12 },
        });
      if (!instance.getLayer('area-outline'))
        instance.addLayer({
          id: 'area-outline',
          type: 'line',
          source: 'area-outlines',
          filter: ['==', ['get', 'excluded'], false],
          paint: { 'line-color': tokens.map.selection, 'line-width': 3 },
        });
      if (!instance.getLayer('area-exclusion-outline'))
        instance.addLayer({
          id: 'area-exclusion-outline',
          type: 'line',
          source: 'area-outlines',
          filter: ['==', ['get', 'excluded'], true],
          paint: { 'line-color': tokens.map.selection, 'line-width': 3, 'line-dasharray': [2, 2] },
        });
      if (!instance.getLayer('area-vertices'))
        instance.addLayer({
          id: 'area-vertices',
          type: 'circle',
          source: 'area-points',
          paint: { 'circle-color': tokens.map.selection, 'circle-radius': 5 },
        });
      if (!instance.getLayer('area-road-highlight'))
        instance.addLayer({
          id: 'area-road-highlight',
          type: 'line',
          source: 'area-roads',
          filter: ['==', ['get', 'highlighted'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': tokens.map.selection, 'line-width': 10 },
        });
      if (!instance.getLayer(ROAD_LINES))
        instance.addLayer({
          id: ROAD_LINES,
          type: 'line',
          source: 'area-roads',
          layout: { 'line-sort-key': ['case', ['get', 'required'], 1, 0] },
          paint: {
            'line-color': ['case', ['get', 'required'], tokens.map.remaining, tokens.map.context],
            'line-dasharray': [
              'case',
              ['get', 'required'],
              ['literal', [1, 0]],
              ['literal', [2, 2]],
            ],
            'line-width': 4,
          },
        });
    };
    // The style can accept overlays at style.load, before its tiles and sprites finish loading.
    instance.on('style.load', draw);
    if (instance.getSource('area-boundary') || instance.isStyleLoaded()) draw();
    return () => {
      instance.off('style.load', draw);
    };
  }, [rings, active, issue, roads, selected, highlighted, west, south, east, north]);
  const prompt =
    readOnly && disabled
      ? 'Inspect the boundary and required roadways before saving.'
      : disabled
        ? 'Drawing is unavailable while saving or loading roads.'
        : {
            points: remainingVertices
              ? `Click the map to add points to ${active ? `exclusion ${active}` : 'the outer boundary'}.`
              : 'Point limit reached. Select and remove a point to make room.',
            rectangle: corner
              ? 'Choose the opposite corner.'
              : vertices.length
                ? 'Choose two opposite corners to replace the current outline.'
                : 'Zoom in to the area, then choose the first corner of the rectangle.',
            pan: roads
              ? 'Click a roadway stretch to highlight it and change whether it is required.'
              : 'Drag to pan. Select a point to edit it, or move it by dragging or using the arrow keys.',
            move: 'Click the map to move the selected point.',
            insert: 'Click the map to add a new point after the selected point.',
          }[tool];
  const updateRing = (next: Coordinate[]) =>
    recordEdit(rings.map((ring, i) => (i === active ? next : ring)));
  const mode = tool === 'move' || tool === 'insert' ? 'pan' : tool;
  const canPlace = !disabled && tool !== 'pan' && (tool !== 'points' || remainingVertices > 0);
  return (
    <Stack gap="xs">
      {!readOnly && (
        <>
          <Group gap="xs" role="group" aria-label="Boundary tools" className="boundary-tools">
            {modes.map(({ tool: value, label, icon: Icon }) => (
              <Button
                key={value}
                ref={value === 'pan' ? selectMode : undefined}
                variant={mode === value ? 'filled' : 'default'}
                aria-pressed={mode === value}
                leftSection={<Icon size={16} />}
                disabled={
                  disabled || (value === 'rectangle' && remainingVertices + vertices.length < 4)
                }
                onClick={() => {
                  if (tool !== value) activateTool(value);
                }}
              >
                {label}
              </Button>
            ))}
            <ActionIcon
              variant="default"
              aria-label="Undo boundary edit"
              title="Undo boundary edit"
              disabled={disabled || !undo}
              onClick={() => {
                if (!undo) return;
                setHistory((edits) => edits.slice(0, -1));
                chooseRing(undo.ring, mode === 'points' ? 'points' : 'pan');
                change(undo.before);
              }}
            >
              <Undo2 size={17} />
            </ActionIcon>
          </Group>
          <Group gap="xs" role="group" aria-label="Boundary outlines" className="boundary-outlines">
            <NativeSelect
              className="boundary-ring-select"
              aria-label="Boundary outline"
              value={String(active)}
              disabled={disabled}
              data={rings.map((_, index) => ({ value: String(index), label: ringName(index) }))}
              onChange={(event) => chooseRing(Number(event.currentTarget.value))}
            />
            <Button
              variant="default"
              leftSection={<Plus size={16} />}
              disabled={disabled || !!issue || remainingVertices < 3}
              onClick={() => {
                chooseRing(rings.length, 'points');
                recordEdit([...rings, []]);
              }}
            >
              Add exclusion
            </Button>
            <ActionIcon
              variant="default"
              aria-label={active ? `Remove exclusion ${active}` : 'Clear outer boundary'}
              title={active ? `Remove exclusion ${active}` : 'Clear outer boundary'}
              disabled={disabled || (!active && !vertices.length)}
              onClick={() => {
                chooseRing(0);
                recordEdit(active ? rings.filter((_, i) => i !== active) : [[], ...rings.slice(1)]);
              }}
            >
              <Trash2 size={16} />
            </ActionIcon>
            <Popover withinPortal={false} position="bottom-end" width={270} trapFocus returnFocus>
              <Popover.Target>
                <ActionIcon
                  variant="default"
                  aria-label="Map options"
                  title="Map options"
                  className="boundary-map-options"
                >
                  <SlidersHorizontal size={17} />
                </ActionIcon>
              </Popover.Target>
              {/* Let Escape close the popover before Mantine's parent modal. */}
              <Popover.Dropdown data-mantine-stop-propagation="true">
                <Stack gap="sm">
                  <Button
                    data-mantine-stop-propagation="true"
                    variant="default"
                    disabled={!canPlace}
                    onClick={() => {
                      const center = map.current?.getCenter();
                      if (center) placePoint.current([center.lng, center.lat]);
                    }}
                  >
                    Place at map centre
                  </Button>
                  <Button
                    data-mantine-stop-propagation="true"
                    variant="default"
                    disabled={!rings[0].length}
                    onClick={() => fitBoundary(map.current, rings[0])}
                  >
                    Fit boundary
                  </Button>
                  <TextInput
                    data-mantine-stop-propagation="true"
                    label="Map centre longitude"
                    value={lon}
                    onChange={(e) => setLon(e.currentTarget.value)}
                  />
                  <TextInput
                    data-mantine-stop-propagation="true"
                    label="Map centre latitude"
                    value={lat}
                    onChange={(e) => setLat(e.currentTarget.value)}
                  />
                  <Button
                    data-mantine-stop-propagation="true"
                    variant="default"
                    disabled={
                      !lon.trim() ||
                      !lat.trim() ||
                      !inSnapshotExtent([Number(lon), Number(lat)], extent)
                    }
                    onClick={() =>
                      map.current?.jumpTo({ center: [Number(lon), Number(lat)], zoom: 14 })
                    }
                  >
                    Move map centre
                  </Button>
                  <Button
                    data-mantine-stop-propagation="true"
                    variant="default"
                    onClick={() => map.current?.setStyle(BLANK_MAP_STYLE)}
                  >
                    Use outline only
                  </Button>
                </Stack>
              </Popover.Dropdown>
            </Popover>
          </Group>
        </>
      )}
      {readOnly && (
        <Group gap="xs">
          <Button variant="default" onClick={() => fitBoundary(map.current, rings[0])}>
            Fit boundary
          </Button>
          <Button variant="default" onClick={() => map.current?.setStyle(BLANK_MAP_STYLE)}>
            Use outline only
          </Button>
        </Group>
      )}
      <Text id={promptId} size="sm" c="dimmed" aria-live="polite" className="boundary-tool-prompt">
        {prompt}
      </Text>
      {error && (
        <Text size="sm" role="status">
          {error}
        </Text>
      )}
      {roadActions}
      <div
        ref={host}
        className="boundary-map-canvas"
        aria-label={readOnly ? 'Roadway preview map' : 'Area boundary editor'}
        aria-describedby={promptId}
        data-drawing={canPlace || undefined}
        data-placement={
          tool === 'rectangle' || tool === 'move' || tool === 'insert' ? 'true' : undefined
        }
      />
      {!readOnly && point && mode === 'pan' && (
        <Group
          gap="xs"
          role="group"
          aria-label={`Point ${vertexIndex! + 1} actions`}
          className="boundary-point-actions"
        >
          <Text size="sm" fw={600}>
            Point {vertexIndex! + 1}
          </Text>
          <Button
            variant={tool === 'move' ? 'filled' : 'default'}
            aria-pressed={tool === 'move'}
            disabled={disabled}
            onClick={() => activateTool(tool === 'move' ? 'pan' : 'move')}
          >
            Move point
          </Button>
          <Button
            variant={tool === 'insert' ? 'filled' : 'default'}
            aria-pressed={tool === 'insert'}
            disabled={disabled || !remainingVertices}
            onClick={() => activateTool(tool === 'insert' ? 'pan' : 'insert')}
          >
            Add point after
          </Button>
          <Button
            variant="default"
            disabled={disabled}
            onClick={() => {
              updateRing(vertices.filter((_, i) => i !== vertexIndex));
              setVertexIndex(null);
              activateTool('pan');
              selectMode.current?.focus({ preventScroll: true });
            }}
          >
            Remove point
          </Button>
        </Group>
      )}
      <Group justify="space-between" gap="xs">
        <Text size="xs" c="dimmed">
          {vertices.length} {vertices.length === 1 ? 'point' : 'points'} · Dashed outlines mark
          exclusions
        </Text>
        <Text size="xs" c="dimmed">
          OpenFreeMap online basemap · {BASEMAP_ATTRIBUTION.map((a) => a.label).join(' · ')}
        </Text>
      </Group>
      {(remainingVertices === 0 || (!issue && remainingVertices < 3)) && (
        <Text size="sm">
          Remove vertices from the outer boundary or an exclusion to make room for more.
        </Text>
      )}
      {issue && (vertices.length > 0 || active > 0) && (
        <Text size="sm" role="status">
          {issue}
        </Text>
      )}
    </Stack>
  );
}
