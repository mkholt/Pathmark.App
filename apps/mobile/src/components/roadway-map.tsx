import { Action, IconButton, Notice } from '@/components/ui';
import { productPiecePaint } from '@/maps/product-paint';
import { routeRoadways } from '@/maps/route-roadways';
import { graphContextLines } from '@/maps/context-lines';
import type { MapPacket } from '@pathmark/maps';
import { styles, tokens } from '@/theme';
import type { LocalProgress } from '@/matching/local-progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Camera,
  Map,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import { queryPressedRoadPiece, ROADWAY_PIECES_LAYER_ID } from '@/maps/road-piece-press';
import { mapGestureKeepsPageLocked } from '@/maps/map-gesture';
import { formatRoadDistance, roadSegment, segmentCoverage } from '@/maps/road-segment';
export function RoadwayMap({
  progress,
  saved = false,
  onInteractionChange,
  sharedIds = [],
  height = 420,
  packet,
  position,
  fill = false,
  followLocation = false,
  showLiveMatch = false,
  routeChunkIds,
}: {
  progress?:
    | (Pick<LocalProgress, 'graphFingerprint' | 'confirmedChunkIds'> &
        Partial<Pick<LocalProgress, 'tentativeChunkIds'>>)
    | null;
  saved?: boolean;
  sharedIds?: readonly number[];
  height?: number;
  packet: MapPacket | null;
  position?: [number, number];
  fill?: boolean;
  followLocation?: boolean;
  showLiveMatch?: boolean;
  routeChunkIds?: readonly number[];
  onInteractionChange?: (active: boolean) => void;
}) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const centered = useRef(false);
  const followEnabled = useRef(!routeChunkIds);
  const [following, setFollowing] = useState(!routeChunkIds);
  const [showKey, setShowKey] = useState(false);
  const tapRevision = useRef(0);
  const [online, setOnline] = useState(true),
    [loaded, setLoaded] = useState(false),
    [mapError, setMapError] = useState(''),
    [selection, setSelection] = useState<{ graph: string; id: number | null }>({
      graph: '',
      id: null,
    }),
    [tapMessage, setTapMessage] = useState('');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') onInteractionChange?.(false);
    });
    return () => {
      listener.remove();
      onInteractionChange?.(false);
    };
  }, [onInteractionChange]);
  const base = packet?.overlay;
  const overlay = useMemo(() => {
    if (!base || !routeChunkIds) return base;
    const scoped = routeRoadways(base, routeChunkIds);
    return scoped ? { ...base, ...scoped } : undefined;
  }, [base, routeChunkIds]);
  const graph = overlay?.graphFingerprint;
  useEffect(
    () => () => {
      tapRevision.current++;
    },
    [graph, online],
  );
  useEffect(() => {
    if (
      !followLocation ||
      !following ||
      !followEnabled.current ||
      !loaded ||
      !position ||
      !camera.current
    )
      return;
    camera.current.jumpTo({ center: position, ...(centered.current ? {} : { zoom: 17 }) });
    centered.current = true;
  }, [followLocation, following, loaded, position]);
  function pauseFollowing() {
    if (!followLocation || !followEnabled.current) return;
    followEnabled.current = false;
    setFollowing(false);
  }
  function resumeFollowing() {
    followEnabled.current = true;
    centered.current = false;
    setFollowing(true);
  }
  const context = useMemo(
    () => (packet && !routeChunkIds ? graphContextLines(packet.matcher.graph) : null),
    [packet, routeChunkIds],
  );
  const selectedId = selection.graph === overlay?.graphFingerprint ? selection.id : null;
  const setSelectedId = (id: number | null) =>
    setSelection({ graph: overlay?.graphFingerprint ?? '', id });
  const compatible = progress?.graphFingerprint === overlay?.graphFingerprint;
  const confirmed = compatible ? (progress?.confirmedChunkIds ?? []) : [];
  const tentative = showLiveMatch && compatible ? (progress?.tentativeChunkIds ?? []) : [];
  const selected = useMemo(
    () =>
      overlay && selectedId !== null
        ? roadSegment(
            overlay.pieces.features.map((feature) => feature.properties),
            selectedId,
          )
        : null,
    [overlay, selectedId],
  );
  const overlayCredit = BASEMAP_ATTRIBUTION[2];
  const coverage = selected ? segmentCoverage(selected.pieces, confirmed, sharedIds) : '';
  function dismissSelection() {
    tapRevision.current++;
    setSelectedId(null);
    setTapMessage('');
  }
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
      setTapMessage('');
    } catch {
      if (revision !== tapRevision.current) return;
      setSelectedId(null);
      setTapMessage('Could not inspect this roadway. Try tapping it again.');
    }
  }
  function changeMode(value: boolean) {
    tapRevision.current++;
    onInteractionChange?.(false);
    centered.current = false;
    setOnline(value);
    setLoaded(false);
    setMapError('');
  }
  if (!overlay) return <Text selectable>Map unavailable.</Text>;
  return (
    <>
      <View
        style={{
          ...(fill ? { flex: 1, minHeight: 165 } : { height }),
          borderRadius: 8,
          borderCurve: 'continuous',
          overflow: 'hidden',
        }}
      >
        <View
          style={{ flex: 1 }}
          collapsable={false}
          onTouchStart={() => onInteractionChange?.(true)}
          onTouchEnd={(event) =>
            onInteractionChange?.(mapGestureKeepsPageLocked(event.nativeEvent.touches.length))
          }
          onTouchCancel={(event) =>
            onInteractionChange?.(mapGestureKeepsPageLocked(event.nativeEvent.touches.length))
          }
          onStartShouldSetResponderCapture={() => {
            onInteractionChange?.(true);
            // Observe the touch without stealing MapLibre's gesture responder. Its Android
            // region events also flag developer animations as user interaction.
            pauseFollowing();
            return false;
          }}
        >
          <Map
            ref={map}
            androidView="texture"
            attribution={online}
            attributionPosition={{ bottom: 8, left: 8 }}
            key={
              (overlay?.graphFingerprint ?? 'none') +
              ':' +
              (online ? 'openfreemap' : 'overlay-only')
            }
            style={{ flex: 1 }}
            dragPan={true}
            touchZoom={true}
            mapStyle={online ? OPENFREEMAP_STYLE : BLANK_MAP_STYLE}
            onTouchStart={pauseFollowing}
            onLongPress={pauseFollowing}
            onPress={({ nativeEvent: { point, lngLat } }) => {
              pauseFollowing();
              void inspectAt(point, lngLat);
            }}
            onDidFinishLoadingMap={() => setLoaded(true)}
            onDidFailLoadingMap={() => {
              tapRevision.current++;
              onInteractionChange?.(false);
              if (online) centered.current = false;
              setOnline(false);
              setLoaded(false);
              setMapError(
                online
                  ? 'Basemap unavailable. Walk coverage is still shown.'
                  : 'The road map could not be displayed.',
              );
            }}
            onDidFinishLoadingStyle={() => setLoaded(true)}
          >
            <Camera
              ref={camera}
              initialViewState={
                overlay
                  ? {
                      bounds: overlay.bounds,
                      padding: { top: 30, bottom: 30, left: 30, right: 30 },
                    }
                  : { center: [0, 0], zoom: 1 }
              }
            />
            {overlay && (
              <>
                {context && (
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
                )}
                {!routeChunkIds && (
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
                )}
                <GeoJSONSource id="pathmark-reviewed-pieces" data={overlay.pieces}>
                  {/* Keep native layer order stable. Zero is not a reviewed piece ID. */}
                  <Layer
                    id="pathmark-selection-halo"
                    type="line"
                    filter={['==', ['get', 'edgeId'], selected?.edgeId ?? 0]}
                    paint={{ 'line-color': tokens.map.selection, 'line-width': 14 }}
                  />
                  <Layer
                    id="pathmark-road-casing"
                    type="line"
                    paint={{ 'line-color': tokens.map.casing, 'line-width': 10 }}
                  />
                  <Layer
                    id="pathmark-live-match"
                    type="line"
                    filter={['in', ['get', 'chunkId'], ['literal', tentative]]}
                    paint={{
                      'line-color': tokens.map.liveMatch,
                      'line-width': 8,
                      'line-dasharray': [1, 1],
                    }}
                  />
                  <Layer
                    id={ROADWAY_PIECES_LAYER_ID}
                    type="line"
                    paint={productPiecePaint(confirmed, sharedIds)}
                  />
                </GeoJSONSource>
              </>
            )}
            {position && (
              <GeoJSONSource
                id="pathmark-current-location"
                data={{
                  type: 'Feature',
                  properties: {},
                  geometry: { type: 'Point', coordinates: position },
                }}
              >
                <Layer
                  id="pathmark-current-location-marker"
                  type="circle"
                  paint={{
                    'circle-radius': 7,
                    'circle-color': tokens.color.primary,
                    'circle-stroke-color': tokens.map.casing,
                    'circle-stroke-width': 3,
                  }}
                />
              </GeoJSONSource>
            )}
          </Map>
        </View>
        <View style={{ position: 'absolute', top: tokens.space.sm, left: tokens.space.sm }}>
          <IconButton label="Open map key" icon="key" onPress={() => setShowKey(true)} />
        </View>
        {followLocation && !following && (
          <View style={{ position: 'absolute', right: tokens.space.sm, bottom: tokens.space.sm }}>
            <IconButton
              label="Recenter and follow your location"
              icon="locate"
              onPress={resumeFollowing}
            />
          </View>
        )}
        {selected && (
          <View
            style={{
              position: 'absolute',
              bottom: tokens.target.native + tokens.space.sm,
              left: tokens.space.sm,
              right: tokens.space.sm,
              maxHeight: '55%',
              backgroundColor: tokens.color.surface,
              borderRadius: tokens.radius.card,
              flexDirection: 'row',
              alignItems: 'flex-start',
              padding: tokens.space.sm,
              gap: tokens.space.sm,
            }}
          >
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: tokens.space.xs }}>
              <Text selectable accessibilityRole="header" style={styles.heading}>
                {selected.name}
              </Text>
              <Text selectable accessibilityLiveRegion="polite" style={styles.text}>
                {formatRoadDistance(selected.lengthM)} ·{' '}
                {saved && coverage === 'Not yet covered' ? 'Not covered on this walk' : coverage}
              </Text>
            </ScrollView>
            <IconButton label="Close road details" icon="close" onPress={dismissSelection} />
          </View>
        )}
      </View>
      <Modal
        visible={showKey}
        animationType="fade"
        transparent
        onRequestClose={() => setShowKey(false)}
      >
        <SafeAreaView
          style={{
            flex: 1,
            justifyContent: 'center',
            padding: tokens.space.lg,
            backgroundColor: '#0008',
          }}
        >
          <View
            accessibilityViewIsModal
            style={[
              styles.card,
              { width: '100%', maxWidth: 450, maxHeight: '95%', alignSelf: 'center' },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: tokens.space.sm }}>
              <Text accessibilityRole="header" style={[styles.heading, { flex: 1 }]}>
                Map key
              </Text>
              <IconButton label="Close map key" icon="close" onPress={() => setShowKey(false)} />
            </View>
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              contentContainerStyle={{ gap: tokens.space.sm }}
            >
              <KeyItem color={tokens.map.remaining}>
                {saved ? 'Not covered on this walk' : 'Roads still to cover'}
              </KeyItem>
              {!saved && (
                <KeyItem color={tokens.map.coveredOther}>Shared coverage at last check</KeyItem>
              )}
              {progress && <KeyItem color={tokens.map.currentWalk}>Covered on this walk</KeyItem>}
              {showLiveMatch && (
                <KeyItem color={tokens.map.liveMatch} dashed>
                  Live match · not confirmed
                </KeyItem>
              )}
              {!routeChunkIds && (
                <KeyItem color={tokens.map.context} dashed>
                  Other roads and paths (not counted)
                </KeyItem>
              )}
              <KeyItem color={tokens.map.selection}>Selected road segment</KeyItem>
              {followLocation && (
                <KeyItem color={tokens.color.primary} dot>
                  Your location
                </KeyItem>
              )}
              <Text selectable style={styles.detail}>
                {online
                  ? 'Basemap by OpenFreeMap. GPS fixes aren’t sent to OpenFreeMap.'
                  : 'OpenFreeMap basemap is unavailable. The saved road map is shown instead.'}
              </Text>
              {!online && overlay.source.license === 'ODbL-1.0' && (
                <Text
                  accessibilityRole="link"
                  style={[
                    styles.text,
                    { textDecorationLine: 'underline', paddingVertical: tokens.space.sm },
                  ]}
                  onPress={() =>
                    void Linking.openURL(overlayCredit.url).catch(() =>
                      setMapError('Could not open map credits.'),
                    )
                  }
                >
                  {overlayCredit.label}
                </Text>
              )}
              {!online && (
                <Action
                  secondary
                  icon="refresh"
                  title="Retry basemap"
                  onPress={() => {
                    changeMode(true);
                    setShowKey(false);
                  }}
                />
              )}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>
      <Notice>{mapError || tapMessage || (!loaded && online ? 'Loading map…' : undefined)}</Notice>
      {progress && !compatible && <Notice>Walk coverage is unavailable for this map.</Notice>}
    </>
  );
}

function KeyItem({
  color,
  children,
  dashed,
  dot,
}: {
  color: string;
  children: string;
  dashed?: boolean;
  dot?: boolean;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: tokens.space.md }}>
      <View
        style={{
          width: 24,
          flexDirection: 'row',
          gap: 3,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        {dot ? (
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
        ) : dashed ? (
          [0, 1, 2].map((dash) => (
            <View key={dash} style={{ width: 6, height: 3, backgroundColor: color }} />
          ))
        ) : (
          <View style={{ width: 24, height: 4, backgroundColor: color }} />
        )}
      </View>
      <Text style={[styles.text, { flex: 1 }]}>{children}</Text>
    </View>
  );
}
