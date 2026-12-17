export const OPENFREEMAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const BASEMAP_ATTRIBUTION = [
  { label: 'OpenFreeMap', url: 'https://openfreemap.org/' },
  { label: '© OpenMapTiles', url: 'https://openmaptiles.org/' },
  { label: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
] as const;
export const BLANK_MAP_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [
    {
      id: 'pathmark-background',
      type: 'background' as const,
      paint: { 'background-color': '#edf1e8' },
    },
  ],
};
