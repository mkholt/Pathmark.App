import { Action } from '@/components/ui';
import { productPiecePaint } from '@/maps/product-paint';
import { graphContextLines } from '@/maps/context-lines';
import type { MapPacket } from '@pathmark/maps';
import { tokens } from '@/theme';
import type { LocalProgress } from '@/matching/local-progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Text, View } from 'react-native';
import { Camera, Map, GeoJSONSource, Layer, type MapRef } from '@maplibre/maplibre-react-native';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import { queryPressedRoadPiece, ROADWAY_PIECES_LAYER_ID } from '@/maps/road-piece-press';
import { mapGestureKeepsPageLocked } from '@/maps/map-gesture';
export function RoadwayMap({
  progress,
  onInteractionChange,
  sharedIds = [],
  height = 420,
  packet,
}: {
  progress?: LocalProgress | null;
  sharedIds?: readonly number[];
  height?: number;
  packet: MapPacket | null;
  onInteractionChange?: (active: boolean) => void;
}) {
  const map = useRef<MapRef>(null);
  const tapRevision = useRef(0);
  const [online, setOnline] = useState(true),
    [loaded, setLoaded] = useState(false),
    [mapError, setMapError] = useState(''),
    [selection, setSelection] = useState<{ graph: string; id: number | null }>({
      graph: '',
      id: null,
    }),
    [tapMessage, setTapMessage] = useState('Tap a colored road piece to inspect it.');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') onInteractionChange?.(false);
    });
    return () => {
      listener.remove();
      onInteractionChange?.(false);
    };
  }, [onInteractionChange]);
  const overlay = packet?.overlay;
  const graph = overlay?.graphFingerprint;
  useEffect(
    () => () => {
      tapRevision.current++;
    },
    [graph, online],
  );
  const context = useMemo(
    () => (packet ? graphContextLines(packet.matcher.graph) : null),
    [packet],
  );
  const selectedId = selection.graph === overlay?.graphFingerprint ? selection.id : null;
  const setSelectedId = (id: number | null) =>
    setSelection({ graph: overlay?.graphFingerprint ?? '', id });
  const compatible = progress?.graphFingerprint === overlay?.graphFingerprint;
  const confirmed = compatible ? (progress?.confirmedChunkIds ?? []) : [];
  const selected = overlay?.pieces.features.find((f) => f.id === selectedId);
  async function inspectAt(point: unknown, lngLat: unknown) {
    const view = map.current;
    if (!view || !overlay || !loaded) return;
    const revision = ++tapRevision.current;
    try {
      const id = await queryPressedRoadPiece(
        (bounds, options) => view.queryRenderedFeatures(bounds, options),
        point,
        lngLat,
        overlay,
      );
      if (revision !== tapRevision.current) return;
      setSelectedId(id);
      setTapMessage(
        id === null
          ? 'No reviewed road at this tap. Tap a colored roadway.'
          : 'Road piece selected.',
      );
    } catch {
      if (revision !== tapRevision.current) return;
      setSelectedId(null);
      setTapMessage('Could not inspect this roadway. Try tapping it again.');
    }
  }
  function changeMode(value: boolean) {
    tapRevision.current++;
    onInteractionChange?.(false);
    setOnline(value);
    setLoaded(false);
    setMapError('');
  }
  if (!overlay || !context)
    return (
      <Text selectable>
        Open the area online to download its map. Stop remains available independently.
      </Text>
    );
  return (
    <>
      <View
        style={{ height, borderRadius: 8, borderCurve: 'continuous', overflow: 'hidden' }}
        accessibilityLabel="Roadway alignments: remaining, this walk confirmed locally, and last fetched shared coverage"
        collapsable={false}
        onStartShouldSetResponderCapture={() => {
          onInteractionChange?.(true);
          // Do not claim the responder: MapLibre must retain pan, pinch and press handling.
          return false;
        }}
        onTouchStart={() => onInteractionChange?.(true)}
        onTouchEnd={(event) =>
          onInteractionChange?.(mapGestureKeepsPageLocked(event.nativeEvent.touches.length))
        }
        onTouchCancel={(event) =>
          onInteractionChange?.(mapGestureKeepsPageLocked(event.nativeEvent.touches.length))
        }
      >
        <Map
          ref={map}
          key={
            (overlay?.graphFingerprint ?? 'none') + ':' + (online ? 'openfreemap' : 'overlay-only')
          }
          style={{ flex: 1 }}
          dragPan={true}
          touchZoom={true}
          mapStyle={online ? OPENFREEMAP_STYLE : BLANK_MAP_STYLE}
          onPress={({ nativeEvent: { point, lngLat } }) => {
            void inspectAt(point, lngLat);
          }}
          onDidFinishLoadingMap={() => setLoaded(true)}
          onDidFailLoadingMap={() => {
            tapRevision.current++;
            onInteractionChange?.(false);
            setOnline(false);
            setLoaded(false);
            setMapError(
              'Basemap/style loading failed. Use overlay-only mode; tracking is unaffected.',
            );
          }}
          onDidFinishLoadingStyle={() => setLoaded(true)}
        >
          <Camera
            initialViewState={
              overlay
                ? { bounds: overlay.bounds, padding: { top: 30, bottom: 30, left: 30, right: 30 } }
                : { center: [0, 0], zoom: 1 }
            }
          />
          {overlay && (
            <>
              <GeoJSONSource id="pathmark-context" data={context}>
                <Layer
                  id="pathmark-context-lines"
                  type="line"
                  paint={{
                    'line-color': tokens.map.context,
                    'line-width': 2,
                    'line-dasharray': [2, 2],
                  }}
                />
              </GeoJSONSource>
              <GeoJSONSource id="pathmark-boundary" data={overlay.boundary}>
                <Layer
                  id="pathmark-boundary-fill"
                  type="fill"
                  paint={{ 'fill-color': tokens.map.selection, 'fill-opacity': 0.06 }}
                />
                <Layer
                  id="pathmark-boundary-outline"
                  type="line"
                  paint={{
                    'line-color': tokens.map.selection,
                    'line-width': 2,
                    'line-dasharray': [3, 2],
                  }}
                />
              </GeoJSONSource>
              <GeoJSONSource id="pathmark-reviewed-pieces" data={overlay.pieces}>
                {/* Keep native layer order stable. Zero is not a reviewed piece ID. */}
                <Layer
                  id="pathmark-selection-halo"
                  type="line"
                  filter={['==', ['get', 'chunkId'], selectedId ?? 0]}
                  paint={{ 'line-color': tokens.map.selection, 'line-width': 14 }}
                />
                <Layer
                  id="pathmark-road-casing"
                  type="line"
                  paint={{ 'line-color': tokens.map.casing, 'line-width': 10 }}
                />
                <Layer
                  id={ROADWAY_PIECES_LAYER_ID}
                  type="line"
                  paint={productPiecePaint(confirmed, sharedIds)}
                />
              </GeoJSONSource>
            </>
          )}
        </Map>
      </View>
      <Text selectable>
        Drag or pinch inside the map to pan/zoom. Scroll the page outside the map.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {BASEMAP_ATTRIBUTION.map((item) => (
          <Text
            key={item.label}
            selectable
            accessibilityRole="link"
            style={{
              fontSize: tokens.type.caption.size,
              textDecorationLine: 'underline',
              minHeight: tokens.target.native,
              minWidth: tokens.target.native,
              paddingVertical: tokens.space.md,
            }}
            onPress={() => {
              void Linking.openURL(item.url).catch(() =>
                setMapError('Could not open attribution link.'),
              );
            }}
          >
            {item.label}
          </Text>
        ))}
      </View>
      <Text selectable>
        {online ? 'OpenFreeMap online basemap' : 'Overlay-only: no basemap network requests'} •{' '}
        {loaded ? 'style loaded' : 'loading style; imagery availability not yet confirmed'}
      </Text>
      <Action
        title={online ? 'Use overlay only (offline)' : 'Retry OpenFreeMap basemap'}
        onPress={() => changeMode(!online)}
      />
      {!!mapError && (
        <Text selectable accessibilityLiveRegion="polite">
          {mapError}
        </Text>
      )}
      <Text selectable>
        Amber · Remaining; green · This walk confirmed locally; gray · Shared coverage (last
        fetched); dashed gray · Context, not a target; blue halo · Selected.
      </Text>
      {progress && !compatible && (
        <Text selectable>
          Progress graph does not match this overlay; no progress colors are shown.
        </Text>
      )}
      <Text selectable>
        {selected
          ? 'Piece ' +
            selected.id +
            ' • ' +
            selected.properties.lengthM.toFixed(2) +
            ' m • OSM way ' +
            selected.properties.osmWayId +
            (selected.properties.terminalAt
              ? ' • terminal ' + selected.properties.terminalAt
              : '') +
            (confirmed.includes(selected.properties.chunkId)
              ? ' • confirmed locally'
              : sharedIds.includes(selected.properties.chunkId)
                ? ' • shared coverage (last fetched)'
                : ' • remaining')
          : tapMessage}
      </Text>
      <Text selectable style={{ fontSize: 12 }}>
        OFM receives map requests only. No location upload.
      </Text>
    </>
  );
}
