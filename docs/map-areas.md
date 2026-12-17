# Map area setup

## Set up a map

Sign in and create a map/area. Creator or admin access is required to change its geometry; walker access alone is not enough.

- **Web workspace:** Maps → Set up area. The editor map stays within the snapshot extent. Choose **Draw rectangle** and place two opposite corners, draw individual points, or paste a GeoJSON Polygon or Polygon Feature. Select an existing point to move it, insert a point after it, or remove it. You can also drag points on the map. An optional OSM XML file can be supplied instead of network retrieval.
- **Mobile:** Create area → Set up area, or open an existing area → Set up roadway area. Pan/zoom or enter a map centre, then tap boundary vertices. Pause drawing to navigate, and use Undo/Clear to correct the ring.
- Choose **Load OSM roads**. The backend extracts roads from its local regional OpenStreetMap snapshot for covered areas. The boundary is not sent to the data provider.
- Review the roadway list and access. Only selected, eligible roadway interiors become required coverage; footways, paths, steps, pedestrian/cycleway geometry and unselected roadways are matching context. Context connectivity or a shared name does not make a path required.
- Confirm the review and choose **Convert and save geometry**. The backend builds the existing metric graph and 15 m chunk format, plus reviewed overlay and graph/policy/settings fingerprints. New generic maps have direct-roadway relevance only; adjacent-path associations are not inferred by proximity.

## Limits and versions

The editor supports an outer polygon and optional exclusion rings within its vertex, extent, and area limits. Supported latitudes are −80 to 84 degrees. Map packets record their metric CRS. The graph limit is 5,000 edges, 10,000 chunks and 5,000 required sections. Use smaller areas when a dense extract exceeds the limit.

OSM source imports are capped and timed out, and concurrent imports are bounded. Operators enable the nightly regional snapshot. No live fallback is used. OSM/ODbL attribution and OpenFreeMap/OpenMapTiles/OSM basemap disclosure remain visible. No production PBF/turn-restriction/topology-quality gate is implied by this XML conversion.

Every saved map packet is immutable. Re-importing creates a new version; earlier versions and their IDs remain available. Current coverage is separated by graph fingerprint rather than reassigned to different geometry. Queued walks can still share their original version while the participant retains map access. Stale drafts cannot overwrite a newer assignment.

## Mobile offline use

Open an area online once to download and validate its packet. Graph, overlay and policy are cached on-device independently of the basemap. Start binds the selected packet durably before SDK collection, and active walks keep that version across closed-screen/background execution and process recreation.

Changing maps requires a stopped walk with finalization/outbox persistence complete. Stop never waits for map download or server sharing, and cancels pending explicit Starts without imposing runtime-ID cancellation on a legitimately active walk. Map selection/road review never changes collected coverage.
