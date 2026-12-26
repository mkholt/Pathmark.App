import { renderToStaticMarkup } from 'react-dom/server';
import roadMark from '@pathmark/brand/roadmark.svg?url';
import { App } from './app';
import { descriptions, titles, type Page, type Site } from './site';
import './public.css';

const paths = { '/': 'home', '/privacy/': 'privacy', '/terms/': 'terms' } as const;
function html(page: Page, site: Site, path?: string) {
  return (
    '<!doctype html>' +
    renderToStaticMarkup(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{titles[page]}</title>
          <meta name="description" content={descriptions[page]} />
          {path && <link rel="canonical" href={site.origin + path} />}
          <link rel="stylesheet" href="/assets/pathmark-public.css" />
        </head>
        <body>
          <App page={page} site={site} roadMark={roadMark} />
        </body>
      </html>,
    )
  );
}

export function renderPublicSite(site: Site) {
  const entries = Object.entries(paths);
  const xmlOrigin = site.origin
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return {
    pages: new Map(entries.map(([path, page]) => [path, html(page, site, path)])),
    notFound: html('not-found', site),
    sitemap:
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      entries.map(([path]) => `<url><loc>${xmlOrigin}${path}</loc></url>`).join('') +
      '</urlset>\n',
  };
}
