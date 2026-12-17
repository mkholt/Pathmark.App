import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { OPENFREEMAP_STYLE, BLANK_MAP_STYLE, BASEMAP_ATTRIBUTION } from '@pathmark/map-config';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Map as MapInstance, MapMouseEvent, GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { ReviewPackage } from '../../../tools/import/osm-review.ts';
import { boundaryError, boundaryFeature } from './boundary';
import type { Coordinate } from './boundary';
maplibregl.setWorkerUrl(mapWorkerUrl);
function download(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
function decode(value: unknown): ReviewPackage {
  if (!value || typeof value !== 'object') throw new Error('Not a review package');
  const p = value as ReviewPackage;
  if (
    p.schemaVersion !== 1 ||
    p.status !== 'draft-not-published' ||
    p.source?.kind !== 'osm' ||
    !Array.isArray(p.roads?.features) ||
    !Array.isArray(p.chunks?.features) ||
    p.chunks.features.length > 100000
  )
    throw new Error('Invalid/oversized review package');
  if (p.metricSrid !== 25832 || p.boundaryReview !== 'pending')
    throw new Error('This review tool requires a draft metric-CRS package');
  if (!Number.isFinite(p.qa?.requiredLengthM) || !Number.isSafeInteger(p.qa?.requiredChunkCount))
    throw new Error('Invalid review totals');
  if (
    p.roads.features.some(
      (f) =>
        !f.properties ||
        !Number.isFinite(f.properties.includedLengthM) ||
        !Number.isFinite(f.properties.excludedLengthM),
    )
  )
    throw new Error('Regenerate this older review package to include road clipping totals.');
  if (p.boundary !== null) {
    const ring = p.boundary?.geometry?.coordinates?.[0];
    if (
      p.boundary?.geometry?.type !== 'Polygon' ||
      p.boundary.geometry.coordinates.length !== 1 ||
      !Array.isArray(ring) ||
      ring.length < 4 ||
      ring.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
    )
      throw new Error('Invalid imported boundary.');
    if (
      JSON.stringify(ring[0]) !== JSON.stringify(ring[ring.length - 1]) ||
      boundaryError(ring.slice(0, -1)) !== null
    )
      throw new Error('Invalid imported boundary ring.');
  }
  const ids = new Set<number>();
  for (const f of p.chunks.features) {
    if (
      !Number.isSafeInteger(f.id) ||
      f.id < 1 ||
      ids.has(f.id) ||
      f.id !== f.properties?.chunkId ||
      f.geometry?.type !== 'LineString' ||
      !Array.isArray(f.geometry.coordinates) ||
      f.geometry.coordinates.length < 2
    )
      throw new Error('Invalid chunk geometry/ID');
    ids.add(f.id);
    if (
      f.geometry.coordinates.some(
        (q) =>
          q.length !== 2 ||
          !q.every(Number.isFinite) ||
          q[0] < 6 ||
          q[0] > 16 ||
          q[1] < 54 ||
          q[1] > 58,
      )
    )
      throw new Error('Invalid review coordinates');
  }
  return p;
}
interface TileJson {
  graphFingerprint: string;
  minzoom: number;
  maxzoom: number;
  tiles: string[];
  bounds: [number, number, number, number];
}
export function App() {
  const [data, setData] = useState<ReviewPackage | null>(null),
    [error, setError] = useState(''),
    [vertices, setVertices] = useState<Coordinate[]>([]),
    [drawing, setDrawing] = useState(false),
    [chunk, setChunk] = useState<number | null>(null),
    [showContext, setShowContext] = useState(true),
    [loaded, setLoaded] = useState(false);
  const [tiles, setTiles] = useState<TileJson | null>(null);
  const [tileError, setTileError] = useState('');
  const [tileReady, setTileReady] = useState(false);
  const [onlineBasemap, setOnlineBasemap] = useState(true);
  const [basemapWarning, setBasemapWarning] = useState('');
  const vectorMode = Boolean(tiles && data && tiles.graphFingerprint === data.graphFingerprint);
  useEffect(() => {
    const abort = new AbortController();
    void fetch('/__tiles/tilejson.json', { signal: abort.signal })
      .then((r) => {
        if (!r.ok)
          throw Error('Local vector tiles are unavailable; generate them before reviewing.');
        return r.json() as Promise<TileJson>;
      })
      .then(setTiles)
      .catch((e) => {
        if (!abort.signal.aborted)
          setTileError(e instanceof Error ? e.message : 'Tile manifest unavailable');
      });
    return () => abort.abort();
  }, []);
  const container = useRef<HTMLDivElement>(null),
    map = useRef<MapInstance | null>(null),
    drawingRef = useRef(false);
  useEffect(() => {
    drawingRef.current = drawing;
  }, [drawing]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/__review/package.json', { signal: controller.signal })
      .then((r) => {
        if (!r.ok)
          throw Error('Generate the OSM review package, or load one with the file button.');
        return r.json() as Promise<unknown>;
      })
      .then((value) => {
        const draft = decode(value);
        setData(draft);
        setVertices(draft.boundary?.geometry.coordinates[0].slice(0, -1) ?? []);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Package load failed');
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!container.current || !data) return;
    const instance = new maplibregl.Map({
      container: container.current,
      center: [0, 0],
      zoom: 1,
      style: onlineBasemap ? OPENFREEMAP_STYLE : BLANK_MAP_STYLE,
      attributionControl: false,
    });
    map.current = instance;
    instance.addControl(new maplibregl.NavigationControl(), 'top-right');
    instance.addControl(
      new maplibregl.AttributionControl({
        compact: false,
        customAttribution: BASEMAP_ATTRIBUTION.map(
          (a) => '<a href="' + a.url + '" target="_blank" rel="noopener">' + a.label + '</a>',
        ).join(' | '),
      }),
      'bottom-right',
    );
    instance.on('error', () =>
      setBasemapWarning(
        'Map source loading reported an error. Basemap tiles may be unavailable; switch to overlay only. Inspect the local tile-loaded status separately.',
      ),
    );
    instance.on('load', () => {
      if (vectorMode && tiles) {
        instance.addSource('roads', {
          type: 'vector',
          tiles: tiles.tiles,
          minzoom: tiles.minzoom,
          maxzoom: tiles.maxzoom,
          bounds: tiles.bounds,
        });
      } else instance.addSource('roads', { type: 'geojson', data: data.roads });
      instance.addLayer({
        id: 'context',
        type: 'line',
        source: 'roads',
        ...(vectorMode ? { 'source-layer': 'roads' } : {}),
        filter: ['==', ['get', 'selected'], false],
        paint: { 'line-color': '#a1aca0', 'line-width': 3 },
      });
      instance.addLayer({
        id: 'selected-roads',
        type: 'line',
        source: 'roads',
        ...(vectorMode ? { 'source-layer': 'roads' } : {}),
        filter: ['==', ['get', 'selected'], true],
        paint: { 'line-color': '#fff', 'line-width': 11 },
      });
      if (vectorMode && tiles)
        instance.addSource('chunks', {
          type: 'vector',
          tiles: tiles.tiles,
          minzoom: tiles.minzoom,
          maxzoom: tiles.maxzoom,
          bounds: tiles.bounds,
        });
      else instance.addSource('chunks', { type: 'geojson', data: data.chunks });
      instance.addLayer({
        id: 'pieces',
        type: 'line',
        source: 'chunks',
        ...(vectorMode ? { 'source-layer': 'chunks' } : {}),
        filter: ['==', ['get', 'required'], true],
        paint: {
          'line-color': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            '#2457c5',
            [
              'all',
              ['has', 'terminalAt'],
              ['!=', ['get', 'terminalAt'], ''],
              ['!=', ['get', 'terminalAt'], null],
            ],
            '#bd701f',
            '#236647',
          ],
          'line-width': 5,
        },
      });
      const dots = data.chunks.features
        .filter((f) => f.properties.required)
        .map((f) => ({
          type: 'Feature' as const,
          id: f.id,
          properties: { chunkId: f.id },
          geometry: { type: 'Point' as const, coordinates: f.geometry.coordinates[0] },
        }));
      if (vectorMode && tiles)
        instance.addSource('piece-starts', {
          type: 'vector',
          tiles: tiles.tiles,
          minzoom: tiles.minzoom,
          maxzoom: tiles.maxzoom,
          bounds: tiles.bounds,
        });
      else
        instance.addSource('piece-starts', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: dots },
        });
      instance.addLayer({
        id: 'piece-starts',
        type: 'circle',
        source: 'piece-starts',
        ...(vectorMode ? { 'source-layer': 'starts' } : {}),
        paint: {
          'circle-radius': 2,
          'circle-color': '#fff',
          'circle-stroke-color': '#236647',
          'circle-stroke-width': 1,
        },
      });
      instance.addSource('boundary', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      instance.addLayer({
        id: 'boundary-fill',
        type: 'fill',
        source: 'boundary',
        paint: { 'fill-color': '#4571ba', 'fill-opacity': 0.09 },
      });
      instance.addLayer({
        id: 'boundary-line',
        type: 'line',
        source: 'boundary',
        paint: { 'line-color': '#2457c5', 'line-width': 2, 'line-dasharray': [3, 2] },
      });
      const points = data.chunks.features
        .filter((f) => f.properties.required)
        .flatMap((f) => f.geometry.coordinates);
      if (points.length) {
        const bounds = new maplibregl.LngLatBounds();
        for (const p of points) bounds.extend([p[0], p[1]]);
        instance.fitBounds(bounds, { padding: 65, duration: 0 });
      }
      setLoaded(true);
    });
    instance.on('idle', () => {
      if (vectorMode && instance.getSource('chunks'))
        setTileReady(instance.querySourceFeatures('chunks', { sourceLayer: 'chunks' }).length > 0);
    });
    instance.on('click', (event: MapMouseEvent) => {
      if (drawingRef.current) {
        setVertices((current) => [...current, [event.lngLat.lng, event.lngLat.lat]]);
        return;
      }
      if (!instance.getLayer('pieces')) return;
      const found = instance.queryRenderedFeatures(event.point, { layers: ['pieces'] })[0];
      setChunk(found && typeof found.id === 'number' ? found.id : null);
    });
    return () => {
      setLoaded(false);
      setTileReady(false);
      instance.remove();
      map.current = null;
    };
  }, [data, tiles, vectorMode, onlineBasemap]);
  useEffect(() => {
    if (!loaded || !map.current) return;
    map.current.setLayoutProperty('context', 'visibility', showContext ? 'visible' : 'none');
  }, [showContext, loaded]);
  useEffect(() => {
    if (!loaded || !map.current || !data) return;
    for (const f of data.chunks.features)
      if (f.properties.required)
        map.current.setFeatureState(
          { source: 'chunks', ...(vectorMode ? { sourceLayer: 'chunks' } : {}), id: f.id },
          { selected: f.id === chunk },
        );
  }, [chunk, data, loaded, vectorMode]);
  useEffect(() => {
    if (!loaded || !map.current) return;
    const source = map.current.getSource('boundary') as GeoJSONSource;
    void source
      .setData({
        type: 'FeatureCollection',
        features: vertices.length >= 3 ? [boundaryFeature(vertices)] : [],
      })
      .catch(() => setError('Boundary preview failed to update.'));
  }, [vertices, loaded]);
  const boundaryEdited =
    JSON.stringify(vertices) !==
    JSON.stringify(data?.boundary?.geometry.coordinates[0].slice(0, -1) ?? []);
  const boundaryIssue = boundaryError(vertices),
    selected = chunk ? data?.chunks.features.find((f) => f.id === chunk) : null;
  async function file(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget.files?.[0];
    if (!input) return;
    try {
      if (input.size > 20_000_000) throw Error('Review package is too large');
      const draft = decode(JSON.parse(await input.text()));
      setData(draft);
      setVertices(draft.boundary?.geometry.coordinates[0].slice(0, -1) ?? []);
      setError('');
      setChunk(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Package invalid');
    }
  }
  return (
    <div className="review">
      <header>
        <strong>Pathmark / Map review</strong>
        <span>Local draft · Not a published coverage area</span>
      </header>
      <aside>
        <h1>Roadway geometry review</h1>
        <p>
          <strong>Basemap:</strong>{' '}
          {onlineBasemap ? 'OpenFreeMap online' : 'Overlay only (no basemap requests)'}
        </p>
        <button
          onClick={() => {
            setOnlineBasemap(!onlineBasemap);
            setBasemapWarning('');
          }}
        >
          {onlineBasemap ? 'Use overlay only' : 'Retry OpenFreeMap'}
        </button>
        {basemapWarning && (
          <p role="status" className="warning">
            {basemapWarning}
          </p>
        )}
        <p>
          Inspect the real OSM road selection on a larger screen. Green pieces are candidates—not
          completed roads. Orange pieces are terminal candidates.
        </p>
        <label className="file">
          Load review package
          <input
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              void file(event);
            }}
          />
        </label>
        <p>
          <strong>Display source:</strong>{' '}
          {vectorMode ? 'Local MVT vector tiles (not GeoJSON)' : 'GeoJSON review fallback'} ·{' '}
          {vectorMode && tileReady ? 'tile features loaded' : 'awaiting tile features'}
        </p>
        {tileError && (
          <p role="alert" className="warning">
            {tileError}
          </p>
        )}
        {tiles && data && !vectorMode && (
          <p className="warning">
            Tile package fingerprint differs from this review data. Generate matching tiles; do not
            treat fallback as a tile test.
          </p>
        )}
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
        {data && (
          <>
            <dl>
              <dt>Named ways</dt>
              <dd>{data.selectedOsmWayIds.length}</dd>
              <dt>Candidate pieces</dt>
              <dd>{data.qa.requiredChunkCount}</dd>
              <dt>Candidate length</dt>
              <dd>{(data.qa.requiredLengthM / 1000).toFixed(2)} km</dd>
              {data.clipping && (
                <>
                  <dt>Excluded named length</dt>
                  <dd>{data.clipping.excludedCandidateLengthM.toFixed(2)} m</dd>
                  <dt>Partly included ways</dt>
                  <dd>{data.clipping.partlyIncludedOsmWayIds.length}</dd>
                  <dt>Boundary cut nodes</dt>
                  <dd>{data.clipping.crossingNodeCount}</dd>
                </>
              )}
              <dt>Metric CRS</dt>
              <dd>EPSG:25832</dd>
            </dl>
            <label>
              <input
                type="checkbox"
                checked={showContext}
                onChange={(e) => setShowContext(e.target.checked)}
              />{' '}
              Show context roads (never coverage)
            </label>
            <h2>Draft boundary</h2>
            <button disabled={!loaded} onClick={() => setDrawing(!drawing)}>
              {drawing ? 'Finish adding vertices' : 'Draw boundary: click vertices'}
            </button>
            <button
              disabled={!vertices.length}
              onClick={() => setVertices((current) => current.slice(0, -1))}
            >
              Undo vertex
            </button>
            <button disabled={!vertices.length} onClick={() => setVertices([])}>
              Clear boundary
            </button>
            <p>
              {vertices.length} vertices. {boundaryIssue ?? 'Simple polygon validation passed.'}
            </p>
            <button
              disabled={boundaryIssue !== null}
              onClick={() => download('pathmark-boundary-draft.geojson', boundaryFeature(vertices))}
            >
              Export boundary draft
            </button>
            <p className="warning">
              {data.clipping && !boundaryEdited
                ? 'The displayed pieces were recalculated against this imported boundary. Boundary and road access are still drafts; nothing is published.'
                : 'Boundary edits are not yet applied to the displayed pieces. Export this draft and regenerate the import to recalculate. Nothing is published.'}
            </p>
            <h2>Road/access review</h2>
            <ul className="roads">
              {data.roads.features
                .filter((r) => r.properties.selected)
                .map((r) => (
                  <li key={r.id}>
                    <a
                      href={'https://www.openstreetmap.org/way/' + r.id}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Way {r.id}
                    </a>
                    <span>
                      {r.properties.highway} · {r.properties.includedLengthM.toFixed(1)} m inside /{' '}
                      {r.properties.excludedLengthM.toFixed(1)} m outside
                      {r.properties.warning ? ' · REVIEW ACCESS' : ''}
                    </span>
                  </li>
                ))}
            </ul>
            <h2>Inspect a piece</h2>
            <p>
              {selected
                ? 'ID ' +
                  selected.id +
                  ' · ' +
                  selected.properties.lengthM.toFixed(2) +
                  ' m · way ' +
                  selected.properties.osmWayId +
                  ' · ' +
                  (selected.properties.terminalAt
                    ? 'terminal ' + selected.properties.terminalAt
                    : 'ordinary')
                : 'Click a candidate piece on the map.'}
            </p>
            <h2>Provenance & warnings</h2>
            <p>
              Fetched {new Date(data.source.retrievedAt).toLocaleString()}. © OpenStreetMap
              contributors, ODbL. Exact source and SHA-256 retained in the package.
            </p>
            <ul>
              {data.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </>
        )}
      </aside>
      <main>
        <div ref={container} className="map" />
        <div className="map-note">
          OpenFreeMap online basemap with local Pathmark road overlay. Overlay-only fallback
          available. Click pieces to inspect IDs; no completed coverage is shown.
        </div>
      </main>
    </div>
  );
}
