import { dirname, posix } from 'node:path';
import { servicePaths } from './systemd-units.ts';

export function readOsmImportRegion(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 160 ||
    !/^[a-z0-9]+(?:[-_/][a-z0-9]+)*$/.test(value)
  )
    throw new Error(
      'OSM_IMPORT_REGION must be a Geofabrik extract path such as continent/region, without the -latest.osm.pbf suffix.',
    );
  return value;
}

export function regionalSnapshotSettings(region: string) {
  return {
    url: `https://download.geofabrik.de/${region}-latest.osm.pbf`,
    // The validated region cannot contain a double underscore, so distinct slugs stay distinct.
    path: posix.join(dirname(servicePaths.database), `osm-${region.replaceAll('/', '__')}.osm.pbf`),
  };
}
