export type { PublicSite as Site } from '../../api/src/public-site-config';
export const updated = '12 December 2026';
export const description = 'Private volunteer roadway coverage. Not proof of delivery.';
export type Page = 'home' | 'privacy' | 'terms' | 'not-found';
export function pageForPath(path: string): Page {
  const normal = path.replace(/\/+$/, '') || '/';
  return normal === '/'
    ? 'home'
    : normal === '/privacy'
      ? 'privacy'
      : normal === '/terms'
        ? 'terms'
        : 'not-found';
}
export const titles = {
  home: 'Pathmark — Private volunteer road coverage',
  privacy: 'Privacy policy — Pathmark',
  terms: 'Use and limitations — Pathmark',
  'not-found': 'Page not found — Pathmark',
};
