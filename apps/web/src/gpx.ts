export const MAX_GPX_BYTES = 5 * 1024 * 1024;
const MAX_POINTS = 30_000;
const MAX_SEGMENTS = 128;
const coordinate = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
export interface TrackPoint {
  longitude: number;
  latitude: number;
  time: number;
}

export function parseGpx(xml: string, now = Date.now()): TrackPoint[][] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Choose a GPX track without a DTD.');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  const ns = root?.namespaceURI;
  if (
    root?.localName !== 'gpx' ||
    (ns !== null &&
      ns !== 'http://www.topografix.com/GPX/1/1' &&
      ns !== 'http://www.topografix.com/GPX/1/0') ||
    document.getElementsByTagNameNS('*', 'parsererror').length
  )
    throw new Error('This is not a valid GPX file. Choose a GPX track and try again.');
  const children = (parent: Element, name: string) =>
    Array.from(parent.children).filter(
      (child) => child.localName === name && child.namespaceURI === ns,
    );
  const segments: TrackPoint[][] = [];
  let count = 0;
  for (const track of children(root, 'trk')) {
    for (const segment of children(track, 'trkseg')) {
      const points: TrackPoint[] = [];
      for (const point of children(segment, 'trkpt')) {
        if (++count > MAX_POINTS)
          throw new Error('This track has more than 30,000 points. Choose a shorter track.');
        const lat = point.getAttribute('lat')?.trim() ?? '';
        const lon = point.getAttribute('lon')?.trim() ?? '';
        const times = children(point, 'time');
        const value = times[0]?.textContent?.trim() ?? '';
        const latitude = Number(lat),
          longitude = Number(lon);
        const time = timestamp.test(value) ? Date.parse(value) : NaN;
        if (
          !coordinate.test(lat) ||
          !coordinate.test(lon) ||
          Math.abs(latitude) > 90 ||
          Math.abs(longitude) > 180
        )
          throw new Error('The track contains invalid coordinates. Export the track again.');
        if (
          times.length !== 1 ||
          !Number.isFinite(time) ||
          time < 0 ||
          time > now + 60_000 ||
          time <= (points.at(-1)?.time ?? -1)
        )
          throw new Error(
            'Track points need increasing timestamps with a time zone and cannot be in the future.',
          );
        points.push({ latitude, longitude, time });
      }
      if (points.length) {
        if (segments.length >= MAX_SEGMENTS)
          throw new Error('This file has more than 128 track segments. Choose a shorter track.');
        segments.push(points);
      }
    }
  }
  if (!segments.some((points) => points.length > 1))
    throw new Error(
      'Choose a recorded GPX track with timestamped points, not a route or waypoint file.',
    );
  return segments;
}
