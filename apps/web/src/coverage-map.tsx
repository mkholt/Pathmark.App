import { useEffect, useRef, useState } from 'react';
import { Anchor, Button, Group, Text } from '@mantine/core';
import * as maplibregl from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import { designTokens as tokens } from '@pathmark/brand/tokens';
import type { RouterOutputs } from './client';

maplibregl.setWorkerUrl(mapWorkerUrl);
type Coverage = RouterOutputs['getManualCoverage'];
export function CoverageMap({
  pieces,
  bounds,
  selected,
  covered,
  focused,
  pick,
  routePlanning = false,
}: {
  pieces: Coverage['pieces'];
  bounds: Coverage['bounds'];
  selected: ReadonlySet<number>;
  covered?: ReadonlySet<number>;
  routePlanning?: boolean;
  focused: { id: number } | null;
  pick?: (id: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const onPick = useRef(pick);
  const [west, south, east, north] = bounds;
  const [message, setMessage] = useState('');
  useEffect(() => {
    onPick.current = pick;
  }, [pick]);
  useEffect(() => {
    if (!host.current) return;
    let instance: maplibregl.Map;
    try {
      instance = new maplibregl.Map({
        container: host.current,
        style: OPENFREEMAP_STYLE,
        bounds: [west, south, east, north],
        fitBoundsOptions: { padding: 24, maxZoom: 17 },
        attributionControl: false,
      });
    } catch {
      void Promise.resolve().then(() =>
        setMessage('The map could not open. Use the section list.'),
      );
      return;
    }
    map.current = instance;
    instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    instance.on('error', () => {
      setMessage('The map could not load fully. Use the outline or the section list.');
    });
    instance.on('click', (event) => {
      if (!instance.getLayer('coverage-lines')) return;
      const { x, y } = event.point;
      const ids = new Set(
        instance
          .queryRenderedFeatures(
            [
              [x - 4, y - 4],
              [x + 4, y + 4],
            ],
            { layers: ['coverage-lines'] },
          )
          .map((feature) => feature.id),
      );
      if (ids.size > 1) {
        setMessage('Several sections meet here. Zoom in or use the section list.');
        return;
      }
      const id = ids.values().next().value;
      if (typeof id === 'number') {
        setMessage('');
        onPick.current?.(id);
      }
    });
    return () => {
      instance.remove();
      map.current = null;
    };
  }, [west, south, east, north]);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    const data = {
      ...pieces,
      features: pieces.features.map((piece) => ({
        ...piece,
        properties: {
          ...piece.properties,
          selected: selected.has(piece.properties.chunkId),
          covered: covered?.has(piece.properties.chunkId),
        },
      })),
    };
    const draw = () => {
      const source = instance.getSource<maplibregl.GeoJSONSource>('coverage');
      if (source) {
        void source
          .setData(data)
          .catch(() => setMessage('The road overlay could not update. Use the section list.'));
        return;
      }
      instance.addSource('coverage', { type: 'geojson', data });
      instance.addLayer({
        id: 'coverage-casing',
        type: 'line',
        source: 'coverage',
        layout: { 'line-cap': 'round' },
        paint: { 'line-width': 8, 'line-color': tokens.map.casing },
      });
      instance.addLayer({
        id: 'coverage-selection',
        type: 'line',
        source: 'coverage',
        filter: ['==', ['get', 'selected'], true],
        layout: { 'line-cap': 'round' },
        paint: { 'line-width': 9, 'line-color': tokens.map.selection },
      });
      instance.addLayer({
        id: 'coverage-lines',
        type: 'line',
        source: 'coverage',
        paint: {
          'line-width': 4,
          'line-color': routePlanning
            ? ['case', ['get', 'selected'], tokens.map.selection, tokens.color.muted]
            : ['case', ['get', 'covered'], tokens.map.coveredOther, tokens.map.remaining],
        },
      });
    };
    if (instance.getSource('coverage') || instance.isStyleLoaded()) draw();
    instance.on('style.load', draw);
    return () => {
      instance.off('style.load', draw);
    };
  }, [west, south, east, north, pieces, covered, selected, routePlanning]);
  useEffect(() => {
    if (!focused) return;
    const coords = pieces.features.find((piece) => piece.id === focused.id)?.geometry.coordinates;
    if (!coords) return;
    const extent = new maplibregl.LngLatBounds();
    for (const [lng, lat] of coords) extent.extend([lng, lat]);
    map.current?.fitBounds(extent, { padding: 70, maxZoom: 20, duration: 0 });
  }, [focused, pieces]);
  return (
    <>
      <div
        ref={host}
        style={{ height: 340, borderRadius: tokens.radius.card, overflow: 'hidden' }}
        aria-label={routePlanning ? 'Route planning map' : 'Roadway coverage map'}
      />
      <Group gap="md" aria-label="Map legend">
        {(routePlanning
          ? ([
              ['Other roadway sections', tokens.color.muted],
              ['Selected route', tokens.map.selection],
            ] as const)
          : ([
              ['Remaining', tokens.map.remaining],
              ['Shared coverage', tokens.map.coveredOther],
              ['Selected', tokens.map.selection],
            ] as const)
        ).map(([label, color]) => (
          <Text key={label} size="sm">
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                background: color,
                width: 16,
                height: 4,
                verticalAlign: 'middle',
              }}
            />{' '}
            {label}
          </Text>
        ))}
      </Group>
      <Group justify="space-between">
        <Text size="xs">
          Online basemap:{' '}
          {BASEMAP_ATTRIBUTION.map(({ label, url }, index) => (
            <span key={label}>
              {index > 0 && ' · '}
              <Anchor href={url} size="xs" target="_blank" rel="noreferrer">
                {label}
              </Anchor>
            </span>
          ))}
        </Text>
        <Button
          variant="default"
          h={44}
          onClick={() => {
            map.current?.setStyle(BLANK_MAP_STYLE);
            setMessage('');
          }}
        >
          Use outline only
        </Button>
      </Group>
      {message && (
        <Text role="status" size="sm">
          {message}
        </Text>
      )}
    </>
  );
}
