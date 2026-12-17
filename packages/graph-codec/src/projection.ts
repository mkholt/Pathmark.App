import proj4, { type Converter } from 'proj4';
export function isMetricSrid(value: number): boolean {
  return (
    Number.isInteger(value) &&
    (value === 25832 ||
      value === 25833 ||
      (value >= 32601 && value <= 32660) ||
      (value >= 32701 && value <= 32760))
  );
}
export function metricDefinition(srid: number): string {
  if (!isMetricSrid(srid)) throw new Error('Unsupported metric CRS.');
  if (srid === 25832 || srid === 25833)
    return `+proj=utm +zone=${srid - 25800} +ellps=GRS80 +units=m +no_defs`;
  return `+proj=utm +zone=${srid % 100} ${srid >= 32701 ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
}
const projections = new Map<number, Converter>();
export function metricProjection(srid: number) {
  let projection = projections.get(srid);
  if (!projection) {
    projection = proj4('EPSG:4326', metricDefinition(srid));
    projections.set(srid, projection);
  }
  return projection;
}
export function areaMetricSrid(lon: number, lat: number): number {
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -80 ||
    lat > 84
  )
    throw new Error('Area is outside supported UTM latitude limits.');
  if (lon >= 6 && lon <= 16 && lat >= 54 && lat <= 58) return 25832;
  const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  return (lat >= 0 ? 32600 : 32700) + zone;
}
