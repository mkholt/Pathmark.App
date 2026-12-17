import { useState } from 'react';
import { Text, View } from 'react-native';
import { Camera, Map, GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import {
  areaBoundaryError,
  boundaryPreview,
  MAX_BOUNDARY_VERTICES,
  boundaryVertexCount,
  type Coordinate,
} from '@pathmark/maps/boundary';
import type { RouterOutputs } from '@/api/client';
import { Action, Field, Notice } from '@/components/ui';
import { styles, tokens } from '@/theme';
type Road = NonNullable<RouterOutputs['getMapDraft']>['roads'][number];
export function AreaMapEditor({
  rings,
  onChange,
  roads = [],
  selected = [],
  disabled = false,
  onInteractionChange,
}: {
  rings: Coordinate[][];
  onChange: (rings: Coordinate[][]) => void;
  roads?: Road[];
  selected?: string[];
  disabled?: boolean;
  onInteractionChange: (active: boolean) => void;
}) {
  const [drawing, setDrawing] = useState(true),
    [offline, setOffline] = useState(false);
  const [lon, setLon] = useState(''),
    [lat, setLat] = useState(''),
    [center, setCenter] = useState<[number, number] | null>(null);
  const [ringIndex, setRingIndex] = useState(0);
  const active = rings[ringIndex] ? ringIndex : 0;
  const vertices = rings[active];
  const issue = areaBoundaryError(rings);
  const remainingVertices = MAX_BOUNDARY_VERTICES - boundaryVertexCount(rings);
  const { boundary, outlines, points } = boundaryPreview(rings, active, !issue);
  const lines = {
    type: 'FeatureCollection' as const,
    features: roads
      .flatMap((r) => {
        const required = selected.includes(r.id);
        const wholeRoad = {
          type: 'Feature' as const,
          properties: { required: required && !r.requiredGeometry },
          geometry: {
            type: 'LineString' as const,
            coordinates: r.geometry.coordinates.map((p) => [...p]),
          },
        };
        return required && r.requiredGeometry?.coordinates.length
          ? [
              wholeRoad,
              {
                type: 'Feature' as const,
                properties: { required: true },
                geometry: r.requiredGeometry,
              },
            ]
          : [wholeRoad];
      })
      .sort((a, b) => Number(a.properties.required) - Number(b.properties.required)),
  };
  return (
    <View style={{ gap: tokens.space.md }}>
      <Notice>
        {disabled
          ? 'Drawing is unavailable while saving or loading roads.'
          : drawing
            ? `Tap the map to draw ${active ? `exclusion ${active}` : 'the outer boundary'}.`
            : 'Drawing is paused. You can still pan or zoom.'}
      </Notice>
      <View
        style={{ height: 360, borderRadius: tokens.radius.card, overflow: 'hidden' }}
        onTouchStart={() => onInteractionChange(true)}
        onTouchEnd={(event) => onInteractionChange(event.nativeEvent.touches.length > 0)}
        onTouchCancel={() => onInteractionChange(false)}
      >
        <Map
          style={{ flex: 1 }}
          dragPan
          touchZoom
          mapStyle={offline ? BLANK_MAP_STYLE : OPENFREEMAP_STYLE}
          onDidFailLoadingMap={() => {
            setOffline(true);
            onInteractionChange(false);
          }}
          onPress={(event) => {
            if (disabled || !drawing || remainingVertices <= 0) return;
            const p = event.nativeEvent.lngLat;
            if (p && p.length === 2)
              onChange(rings.map((ring, i) => (i === active ? [...ring, [p[0], p[1]]] : ring)));
          }}
        >
          <Camera
            key={center?.join(':') ?? 'world'}
            initialViewState={{ center: center ?? [0, 0], zoom: center ? 14 : 1 }}
          />
          <GeoJSONSource id="area-boundary" data={boundary}>
            <Layer
              id="area-boundary-fill"
              type="fill"
              paint={{ 'fill-color': tokens.map.selection, 'fill-opacity': 0.12 }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="area-outlines" data={outlines}>
            <Layer
              id="area-boundary-outline"
              type="line"
              filter={['==', ['get', 'excluded'], false]}
              paint={{ 'line-color': tokens.map.selection, 'line-width': 3 }}
            />
            <Layer
              id="area-exclusion-outline"
              type="line"
              filter={['==', ['get', 'excluded'], true]}
              paint={{
                'line-color': tokens.map.selection,
                'line-width': 3,
                'line-dasharray': [2, 2],
              }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="area-points" data={points}>
            <Layer
              id="area-vertices"
              type="circle"
              paint={{ 'circle-color': tokens.map.selection, 'circle-radius': 5 }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="area-review-roads" data={lines}>
            <Layer
              id="area-review-lines"
              type="line"
              paint={{
                'line-color': [
                  'case',
                  ['get', 'required'],
                  tokens.map.remaining,
                  tokens.map.context,
                ],
                'line-width': 4,
              }}
            />
          </GeoJSONSource>
        </Map>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens.space.sm }}>
        {rings.map((_, i) => (
          <Action
            key={i}
            secondary={i !== active}
            disabled={disabled}
            title={`${i === 0 ? 'Outer boundary' : `Exclusion ${i}`}${i === active ? ' (editing)' : ''}`}
            onPress={() => {
              setRingIndex(i);
              setDrawing(true);
            }}
          />
        ))}
        <Action
          secondary
          title="Add exclusion"
          disabled={disabled || !!issue || remainingVertices < 3}
          onPress={() => {
            setRingIndex(rings.length);
            setDrawing(true);
            onChange([...rings, []]);
          }}
        />
      </View>
      {(remainingVertices === 0 || (!issue && remainingVertices < 3)) && (
        <Notice>
          Remove vertices from the outer boundary or an exclusion to make room for more.
        </Notice>
      )}
      <Text selectable style={styles.detail}>
        {vertices.length} vertices · Dashed outlines mark exclusions.
      </Text>
      <Notice error>{vertices.length > 0 || active > 0 ? issue : null}</Notice>
      <Action
        secondary
        title={drawing ? 'Pause drawing' : 'Resume drawing'}
        disabled={disabled}
        onPress={() => setDrawing((v) => !v)}
      />
      <Action
        secondary
        title="Undo last vertex"
        disabled={disabled || !vertices.length}
        onPress={() => onChange(rings.map((ring, i) => (i === active ? ring.slice(0, -1) : ring)))}
      />
      {active > 0 ? (
        <Action
          secondary
          title={`Remove exclusion ${active}`}
          disabled={disabled}
          onPress={() => {
            setRingIndex(0);
            onChange(rings.filter((_, i) => i !== active));
          }}
        />
      ) : (
        <Action
          secondary
          title="Clear outer boundary"
          disabled={disabled || !vertices.length}
          onPress={() => onChange([[], ...rings.slice(1)])}
        />
      )}
      <Field
        label="Map centre longitude"
        value={lon}
        onChangeText={(value) => {
          if (!disabled) setLon(value);
        }}
      />
      <Field
        label="Map centre latitude"
        value={lat}
        onChangeText={(value) => {
          if (!disabled) setLat(value);
        }}
      />
      <Action
        secondary
        title="Move map centre"
        disabled={
          disabled ||
          !lon.trim() ||
          !lat.trim() ||
          !Number.isFinite(Number(lon)) ||
          !Number.isFinite(Number(lat)) ||
          Number(lon) < -180 ||
          Number(lon) > 180 ||
          Number(lat) < -80 ||
          Number(lat) > 84
        }
        onPress={() => setCenter([Number(lon), Number(lat)])}
      />
      <Action
        secondary
        title={offline ? 'Retry online basemap' : 'Use outline only'}
        onPress={() => setOffline((v) => !v)}
      />
      <Text selectable style={styles.detail}>
        OpenFreeMap online basemap · {BASEMAP_ATTRIBUTION.map((a) => a.label).join(' · ')}
      </Text>
    </View>
  );
}
