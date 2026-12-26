export type { PublicSite as Site } from '../../api/src/public-site-config';
export const updated = '26 December 2026';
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
  home: 'Pathmark — Plan volunteer walks',
  privacy: 'Privacy policy — Pathmark',
  terms: 'Use and limitations — Pathmark',
  'not-found': 'Page not found — Pathmark',
};
export const descriptions = {
  home: 'Plan volunteer walks and see which roads the group has covered on a shared map.',
  privacy: 'How Pathmark uses location and account data, what gets shared, and your choices.',
  terms: 'Using Pathmark for volunteer walks, joining the beta, and what road coverage means.',
  'not-found': 'This Pathmark page could not be found.',
};
