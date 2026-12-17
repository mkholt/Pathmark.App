# ADR 0004 — OpenFreeMap online default basemap

Date: 19 October 2026. Status: **accepted and implemented**; device/provider failure behavior is
tracked in [current validation status](../status.md).

Use OpenFreeMap's public Liberty style as the default online basemap for the web review and Android app.
Full offline basemap archives/PMTiles are optional; Protomaps extraction/self-hosting is not a default requirement.

Keep hosted imagery, reviewed road-display geometry and immutable local metric matching/contribution state
independent. The provider receives connection/tile-area requests, not Google identity or raw walking fixes.
Basemap failure must never Stop a walk or gate collection/matching. Reviewed GeoJSON is not native-MVT acceptance
or shared/matched coverage by itself.

Keep visible OpenFreeMap/OpenMapTiles/OpenStreetMap attribution and Android SDK attribution enabled. No API key,
provider account, bulk prefetch or archive download is introduced. Provider access/age/participation and uptime
must be reviewed for the actual deployment; passing a style-load callback does not verify every tile or phone
failure mode. Overlay-only/blank-style fallback may suppress network imagery without affecting collection.

Graph delivery uses reviewed immutable area packets. These are not offline-package/PMTiles or physical-device acceptance claims.
