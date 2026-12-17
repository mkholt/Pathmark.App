# Local roadway review tool

Inspect a draft OpenStreetMap extract and its candidate roadway sections. This tool does not publish maps or treat candidates as completed coverage. For the production setup flow, use the [map area guide](../../docs/map-areas.md).

```sh
pnpm import:osm-review \
  artifacts/area-review/source.osm \
  artifacts/area-review/source-metadata.json \
  artifacts/area-review/clipped-final \
  'Example Road' \
  artifacts/area-review/boundary.geojson
pnpm review:dev
```

Use a dated public OSM extract with metadata fields `url`, `fetchedAtUtc`, and `sha256`. Pass the exact road name to review and, optionally, a proposed boundary. The tool shows graph and clipping checks; a draft does not confirm public access or field accuracy. Keep real inputs and generated review outputs out of Git.

To inspect the draft as local vector tiles:

```sh
pnpm tiles:build artifacts/area-review/clipped-final/package.json artifacts/area-review/mvt-final
```

The UI reports which renderer is active. A different manually loaded graph uses the GeoJSON fallback; that does not verify the MVT path. Keep OSM attribution visible and distinguish the OpenFreeMap basemap from the local overlay.
