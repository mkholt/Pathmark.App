import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readPublicSite } from '../apps/api/src/public-site-config.ts';
import { renderPublicPages } from '../apps/api/src/public-pages.ts';

const site = readPublicSite(process.env);
const directory = fileURLToPath(new URL('../apps/web/dist/client/', import.meta.url));
const { pages } = await renderPublicPages(directory, site);
for (const [path, heading] of [
  ['/', 'Plan walks and see what’s left'],
  ['/privacy/', 'Pathmark privacy policy'],
  ['/terms/', 'Use &amp; limitations'],
]) {
  const html = pages.get(path) ?? '';
  assert.ok(html.includes(`<h1>${heading}`), path + ' missing rendered heading');
  assert.ok(html.includes('mailto:'), path + ' missing contact');
  assert.ok(!html.includes('class="draft-banner"'), path + ' still a draft');
  assert.ok(
    html.includes(`rel="canonical" href="${site.origin}${path}"`),
    path + ' missing canonical URL',
  );
}
const privacy = pages.get('/privacy/') ?? '';
for (const section of [
  'Location and walks',
  'Who can see your data',
  'Google sign-in',
  'How long data is kept',
  'Your choices and contact',
])
  assert.ok(privacy.includes(`<h2>${section}</h2>`), 'Missing privacy section: ' + section);
console.log(
  'Public site configuration passed. Confirm operator and hosting details before publication.',
);
