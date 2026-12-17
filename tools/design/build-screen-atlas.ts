import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { brand } from '../../packages/brand/index.ts';
import { designTokens as tokens } from '../../packages/brand/tokens.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = resolve(root, 'artifacts/design');
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const logo =
  'data:image/svg+xml;base64,' +
  Buffer.from(await readFile(resolve(root, 'packages/brand/roadmark.svg'))).toString('base64');
const web = [
  [
    'web-home',
    'Presentation',
    '/',
    'Public · current interface, synthetic operator/contact values',
  ],
  [
    'web-privacy',
    'Privacy',
    '/privacy/',
    'Public notice · first viewport, readable without JavaScript',
  ],
  ['web-terms', 'Use and limitations', '/terms/', 'Public notice · first viewport'],
  ['web-not-found', 'Not found', '/missing-atlas-page', 'Public 404 · not the homepage'],
  [
    'web-sign-in',
    'Sign in',
    '/app',
    'Signed out · synthetic provider button, not live GIS acceptance',
  ],
  ['web-overview', 'Overview', '/app', 'Member · synthetic account and counts'],
  ['web-maps', 'Maps', '/app/maps', 'Creator and Walker capabilities on different synthetic maps'],
  ['web-create-map', 'Create map', '/app/maps', 'Map editor dialog · optional graph selection'],
  ['web-edit-map', 'Edit details', '/app/maps', 'Creator editor dialog'],
  [
    'web-area-setup',
    'Set up roadway area',
    '/app/maps',
    'Creator dialog · online basemap blocked; boundary input available',
  ],
  ['web-invite', 'Invite walker', '/app/maps', 'Creator dialog · no real invitation generated'],
  ['web-join', 'Join map', '/app/maps', 'Invitation review dialog · no private code entered'],
  [
    'web-walks',
    'Walk records',
    '/app/walks',
    'Manual records only · synthetic walk, not GPS coverage',
  ],
  ['web-settings', 'System settings', '/app/settings', 'Admin-only controls · synthetic session'],
  ['web-settings-denied', 'Settings denied', '/app/settings', 'Member cannot open admin settings'],
  ['web-unavailable', 'API unavailable', '/app', 'Safe failure and retry · no private view'],
  [
    'web-narrow-nav',
    'Narrow navigation',
    '/app/maps',
    '390 × 844 viewport · expanded workspace navigation',
  ],
];
// Source-mapped schematics, not captured Android UI or claims that fictional state is real.
const mobile = [
  {
    title: 'Sign in',
    route: '/',
    source: 'src/components/ui.tsx',
    state: 'Signed out',
    lines: ['Use your Pathmark Google account.'],
    actions: ['Google sign-in · provider control', 'Privacy', 'Private recordings'],
  },
  {
    title: 'Areas',
    route: '/',
    source: 'app/index.tsx',
    state: 'Connected · synthetic example',
    lines: ['Community roads', 'Creator · Walker'],
    actions: ['Create area', 'Join an area', 'Account and walk records', 'Open area'],
  },
  {
    title: 'Create area',
    route: '/create-area',
    source: 'app/create-area.tsx',
    state: 'New area',
    lines: [
      'Area name (required)',
      'Create an area and join it as its walker. Next, draw its boundary and review its roadways.',
    ],
    actions: ['Create area', 'Set up boundary'],
  },
  {
    title: 'Join an area',
    route: '/join',
    source: 'app/join.tsx',
    state: 'Review before redemption',
    lines: [
      'Invitation code (required)',
      'Enter the complete 64-character invitation code.',
      'Community roads · synthetic invitation preview',
    ],
    actions: ['Review invitation', 'Join as walker'],
  },
  {
    title: 'Set up area',
    route: '/setup-area',
    source: 'app/setup-area.tsx',
    state: 'Creator · review before conversion',
    map: true,
    lines: ['Boundary / roadway review', 'Context paths are not coverage targets.'],
    actions: ['Load OSM roads', 'Convert and save geometry'],
  },
  {
    title: 'Area',
    route: '/areas/[id]',
    source: 'app/areas/[id].tsx',
    state: 'Cached graph · explicit Start',
    map: true,
    lines: ['Community roads · synthetic area', 'Reviewed roadway geometry'],
    actions: ['Start walk', 'Share saved walks'],
  },
  {
    title: 'Walk',
    route: '/walk',
    source: 'app/walk.tsx',
    state: 'Active · Stop remains available',
    map: true,
    lines: ['Confirmed locally · synthetic state'],
    actions: ['Stop'],
  },
  {
    title: 'Walk saved',
    route: '/walk',
    source: 'app/walk.tsx',
    state: 'Stopped · awaiting server receipt',
    map: true,
    lines: ['Saved on this device', 'Sharing pending'],
    actions: ['Share saved walks', 'Areas'],
  },
  {
    title: 'Sharing acknowledged',
    route: '/walk',
    source: 'src/components/saved-walks.tsx',
    state: 'Only after stored server receipt',
    lines: ['Shared coverage updated', 'Saved walk · synthetic example'],
    actions: ['Areas'],
  },
  {
    title: 'Offline area',
    route: '/areas/[id]',
    source: 'app/areas/[id].tsx',
    state: 'Offline · saved access/coverage may change',
    map: true,
    lines: [
      'Showing saved area information',
      'Map network unavailable does not block collection or Stop.',
    ],
    actions: ['Reconnect', 'Start walk'],
  },
  {
    title: 'Interrupted / save recovery',
    route: '/walk',
    source: 'app/walk.tsx',
    state: 'No silent restart',
    lines: [
      'Confirmed progress retained',
      'Collection and final-save status are separate.',
      'Retry final save if needed. New collection needs explicit Start.',
    ],
    actions: ['Retry final save', 'Areas'],
  },
  {
    title: 'Walk records',
    route: '/walks',
    source: 'app/walks.tsx',
    state: 'Manual records · private ownership',
    lines: ['Weekend walk · synthetic metadata', 'Not GPS coverage'],
    actions: ['Refresh records', 'Rename', 'Delete record'],
  },
  {
    title: 'Account',
    route: '/account',
    source: 'app/account.tsx',
    state: 'Member · synthetic account',
    lines: [
      'Synthetic tester · Member',
      'Sign-out does not Stop collection or discard pending local work.',
    ],
    actions: ['Walk records', 'Sign out / retry provider sign-out', 'Debugging', 'Privacy'],
  },
  {
    title: 'Debugging',
    route: '/debugging',
    source: 'app/debugging.tsx',
    state: 'Administrator · synthetic account',
    lines: [
      'Choose a reviewed area for your own adult test walk.',
      'Confirm each recording before Start.',
    ],
    actions: ['Record a GPS trace', 'Private recordings', 'Google compatibility'],
  },
  {
    title: 'Private recordings',
    route: '/private-recordings',
    source: 'app/private-recordings.tsx',
    state: 'After Stop · private controls',
    lines: [
      'Private recording · synthetic state',
      'Explicit export contains sensitive location data. No automatic upload.',
    ],
    actions: ['Export GPS', 'Delete GPS'],
  },
  {
    title: 'Google compatibility',
    route: '/google-test',
    source: 'app/google-test.tsx',
    state: 'Diagnostics · no account identity/token content',
    lines: ['Public client / SDK configuration', 'Classified outcome only'],
    actions: ['Run diagnostic Google sign-in', 'Copy diagnostic report'],
  },
  {
    title: 'Not found',
    route: 'unknown route',
    source: 'app/+not-found.tsx',
    state: 'Native route fallback',
    lines: ['Screen not found.'],
    actions: ['Areas'],
  },
];
// Catch missing/renamed routes before writing a misleading atlas.
for (const screen of mobile) {
  const source = resolve(root, 'apps/mobile', screen.source);
  try {
    await readFile(source);
  } catch {
    throw new Error('Atlas source missing: ' + screen.source);
  }
}
const routeFiles = (await readdir(resolve(root, 'apps/mobile/app'))).filter(
  (name) => name.endsWith('.tsx') && name !== '_layout.tsx',
);
for (const name of routeFiles)
  if (!mobile.some((screen) => screen.source === 'app/' + name))
    throw new Error('Atlas missing native route ' + name);
const schematic =
  '<div class="schematic-map"><svg viewBox="0 0 300 160" role="img" aria-label="Non-geographic map schematic"><rect width="300" height="160" fill="#e8eee4"/><path d="M20 40H200V140M70 140V85H280" fill="none" stroke="white" stroke-width="14"/><path d="M20 40H200" fill="none" stroke="' +
  tokens.map.remaining +
  '" stroke-width="6"/><path d="M200 40V140" fill="none" stroke="' +
  tokens.map.currentWalk +
  '" stroke-width="6"/><path d="M70 140V85H280" fill="none" stroke="' +
  tokens.map.coveredOther +
  '" stroke-width="6"/><path d="M25 125L270 20" fill="none" stroke="' +
  tokens.map.coveredOther +
  '" stroke-width="3" stroke-dasharray="6 5"/></svg><small>Schematic · not a basemap or GPS result</small></div>';
const webCards = await Promise.all(
  web.map(async ([id, title, route, state]) => {
    const image =
      'data:image/png;base64,' +
      (await readFile(resolve(out, 'screens', id + '.png'))).toString('base64');
    return (
      '<article data-web-screen id="' +
      id +
      '"><h3>' +
      escape(title) +
      '</h3><code>' +
      escape(route) +
      '</code><p>' +
      escape(state) +
      '</p><a href="' +
      image +
      '" target="_blank" rel="noreferrer" aria-label="Expand ' +
      escape(title) +
      ' screenshot"><img src="' +
      image +
      '" alt="' +
      escape(title) +
      ' synthetic browser screenshot" loading="eager"></a></article>'
    );
  }),
);
const mobileCards = mobile.map(
  (screen, index) =>
    '<article data-mobile-screen id="mobile-' +
    (index + 1) +
    '"><h3>' +
    escape(screen.title) +
    '</h3><code>' +
    escape(screen.route) +
    '</code><p>' +
    escape(screen.state) +
    '</p><div class="phone"><div class="native-header"><img src="' +
    logo +
    '" alt=""><span>' +
    escape(screen.title) +
    '</span></div>' +
    (screen.map ? schematic : '') +
    '<div class="native-content">' +
    screen.lines.map((line) => '<p>' + escape(line) + '</p>').join('') +
    screen.actions
      .map(
        (action) =>
          '<div class="mock-action' +
          (action === 'Stop' ? ' stop' : '') +
          '">' +
          escape(action) +
          '</div>',
      )
      .join('') +
    '</div></div><small>Source: apps/mobile/' +
    escape(screen.source) +
    '</small></article>',
);
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:; base-uri &#39;none&#39;; form-action &#39;none&#39;"><title>Pathmark · Mobile and web screen atlas</title><style>' +
  'body{margin:0;background:' +
  brand.background +
  ';color:' +
  brand.text +
  ';font:16px/1.5 system-ui,sans-serif}main{max-width:1440px;margin:auto;padding:24px}header{display:flex;align-items:center;gap:16px}header img{width:40px;height:40px}h1{font-size:28px;margin:0}h2{font-size:24px;margin-top:40px}h3{font-size:20px;margin:0 0 8px}a{color:' +
  brand.ink +
  '}a:focus-visible{outline:3px solid ' +
  brand.amber +
  ';outline-offset:4px}nav{display:flex;gap:24px;flex-wrap:wrap}nav a{min-height:44px;display:flex;align-items:center}.notice{padding:16px;background:' +
  tokens.color.surfaceSubtle +
  ';border-radius:12px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}.mobile-grid{grid-template-columns:repeat(3,minmax(0,1fr))}article{background:white;border:1px solid ' +
  tokens.color.border +
  ';padding:16px;border-radius:12px;min-width:0}code,small{overflow-wrap:anywhere}article>p{color:' +
  brand.muted +
  ';margin:8px 0 16px}article>a{display:block}article>a>img{width:100%;height:auto;display:block;border:1px solid ' +
  tokens.color.border +
  ';box-sizing:border-box}.phone{background:' +
  brand.background +
  ';border:2px solid ' +
  brand.ink +
  ';border-radius:16px;overflow:hidden;margin:12px auto;max-width:360px}.native-header{display:flex;gap:12px;align-items:center;background:' +
  brand.ink +
  ';color:white;padding:16px}.native-header img{width:36px;height:36px}.native-content{padding:16px}.native-content p{margin:0 0 16px}.mock-action{padding:12px;margin-top:12px;border:1px solid ' +
  brand.ink +
  ';border-radius:8px;color:' +
  brand.ink +
  ';min-height:24px;line-height:24px}.stop{background:' +
  brand.ink +
  ';color:white;font-weight:600}.schematic-map svg{width:100%;display:block}.schematic-map small{display:block;padding:8px;color:' +
  brand.muted +
  '}small{font-size:12px;color:' +
  brand.muted +
  '}li{margin:8px 0} @media(max-width:1000px){.mobile-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:620px){main{padding:16px}.grid{grid-template-columns:minmax(0,1fr)}h1{font-size:24px}header{align-items:flex-start}}@media print{article{break-inside:avoid}.grid{display:block}article{margin:16px 0}nav{display:none}}' +
  '</style></head><body><main><header><img src="' +
  logo +
  '" alt="Pathmark"><h1>Mobile and web screen atlas</h1></header><p>Implemented routes and synthetic states</p><nav aria-label="Atlas navigation"><a href="#web">Web interface</a><a href="#mobile">Mobile app</a><a href="#states">State / acceptance notes</a></nav><div class="notice"><strong>Not a live environment or field result.</strong> Web panels are screenshots of the real built interface with synthetic tRPC/provider responses. Mobile panels are source-mapped schematics—not Android screenshots. All names, records and progress are fictional. Nothing here signs in, collects, shares or deletes data. Public screenshots use synthetic operator/contact values instead of configured deployment details.</div><h2 id="web">Web · one deployment</h2><p>Public: / → /privacy/ or /terms/ → /app. Workspace: Overview → Maps → set up / invite / join; Walk records; admin System settings. Images show one viewport; open a screenshot to inspect at full resolution. No legacy private-web routes are retained.</p><section class="grid" aria-label="Web screen atlas">' +
  webCards.join('') +
  '</section><h2 id="mobile">Android participant app</h2><p>Sign in → Areas → Create/Join → Area review → explicit Start → Walk → Stop → local save → acknowledged sharing. Account and debugging remain separate from routine participation. Native Stack / safe-area chrome is represented, not device-verified.</p><section class="grid mobile-grid" aria-label="Mobile screen atlas">' +
  mobileCards.join('') +
  '</section><h2 id="states">State and acceptance notes</h2><ul><li>Participant map target: solid amber Remaining; solid green This walk; solid gray Shared coverage; dashed gray Context · not a target. Blue selection must preserve coverage state. The schematic has no real geographic geometry; it is not a full OpenFreeMap basemap.</li><li>Actual maps retain OpenFreeMap / OpenMapTiles / OpenStreetMap attribution and provider disclosure.</li><li>Saved locally and Sharing pending do not mean server acceptance. Stop is independent of map/API network access. Interrupted collection never silently restarts.</li><li>Web snapshots cover public pages, sign-in, member/admin access, forms, unavailable API and narrow navigation. Browser fixtures do not establish live Google/FedCM acceptance.</li><li>Native loading, empty, rejected sharing/access, permission denial, failed Stop/final save, confirmation warnings and enlarged-text layout require device review. These schematics do not close field, Family Link, locked-screen, PMTiles or production-signing gates.</li><li>No account identity, private invitation, token, signing material, raw trace or recording export was read. Only public source/brand assets and synthetic screenshots are embedded.</li></ul></main></body></html>';
await writeFile(resolve(out, 'pathmark-app-atlas.html'), html);
console.log('Wrote the offline mobile/web screen atlas.');
