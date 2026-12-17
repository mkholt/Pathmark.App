import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PublicSite } from './public-site-config.ts';

export type PublicPages = {
  pages: ReadonlyMap<string, string>;
  notFound: string;
  sitemap: string;
};

export async function renderPublicPages(dist: string, site: PublicSite): Promise<PublicPages> {
  const { renderPublicSite } = (await import(
    pathToFileURL(join(dist, 'pathmark-public.cjs')).href
  )) as {
    renderPublicSite: (site: PublicSite) => PublicPages;
  };
  return renderPublicSite(site);
}
