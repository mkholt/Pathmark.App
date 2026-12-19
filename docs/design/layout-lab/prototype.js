import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ArrowLeft,
  Activity,
  ChevronRight,
  CircleHelp,
  Footprints,
  Layers,
  ListChecks,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Plus,
  Settings,
  Shield,
  Upload,
  UserRound,
  WifiOff,
} from 'lucide-react';

const { document, navigator } = globalThis;
const $ = (id) => document.getElementById(id);
const icons = {
  ArrowLeft,
  Activity,
  ChevronRight,
  CircleHelp,
  Footprints,
  Layers,
  ListChecks,
  LocateFixed,
  MapIcon,
  MapPin,
  Plus,
  Settings,
  Shield,
  Upload,
  UserRound,
  WifiOff,
};
const iconCache = new Map();
function icon(name) {
  if (!iconCache.has(name)) {
    iconCache.set(
      name,
      renderToStaticMarkup(createElement(icons[name], { className: 'icon', 'aria-hidden': true })),
    );
  }
  return iconCache.get(name);
}

const screens = {
  areas: [
    'Areas',
    'MapIcon',
    'Your areas come first. Walks and account are separate destinations.',
  ],
  area: ['Area detail', 'MapPin', 'The map fills the screen. Setup and editing stay on the web.'],
  active: [
    'Active walk',
    'Footprints',
    'The active map starts close to your location. The status below shows the detected road. Stop stays visible, even offline.',
  ],
  saved: [
    'Walk summary',
    'ListChecks',
    'Local save and server acknowledgment are separate. Sharing is explicit.',
  ],
  walks: [
    'Walks',
    'ListChecks',
    'Pending coverage is easy to find. Manual walk records stay distinct.',
  ],
  join: [
    'Join an area',
    'Plus',
    'Review an invitation before joining. Create and edit maps on the web.',
  ],
  account: ['Account', 'UserRound', 'Connection, preferences, privacy and support belong here.'],
  connect: [
    'Connect & sign in',
    'Shield',
    'Confirm the organizer’s HTTPS server first. In the app, Google sign-in uses the existing provider control.',
  ],
  debugging: [
    'Debugging',
    'CircleHelp',
    'Keep raw capture out of ordinary walks. Keep existing device-local recordings reachable after sign-out.',
  ],
  'web-maps': ['Maps', 'MapIcon', 'Open a map instead of choosing from every task on every card.'],
  'web-map': [
    'Map detail',
    'Layers',
    'Coverage, reporting and management get distinct places within a map.',
  ],
  'web-report': [
    'Report coverage',
    'Upload',
    'Manual selection and GPX are two ways to report coverage. Both require review before sharing.',
  ],
  'web-manage': [
    'Manage map',
    'Settings',
    'Map settings, invites, exports and deletion are behind map-scoped access.',
  ],
  'web-setup': [
    'Set up map',
    'ListChecks',
    'Do one thing at a time: draw the boundary, review roadways, then save the reviewed map.',
  ],
  'web-walks': [
    'Walk records',
    'Footprints',
    'Manual records are not GPS walks and do not update shared coverage.',
  ],
  'web-account': [
    'Settings / access',
    'UserRound',
    'Account settings stay separate from map access and administrator tools.',
  ],
};
const scenarios = {
  areas: {
    ready: 'Areas available',
    empty: 'No areas',
    offline: 'Saved areas · offline',
    loading: 'Loading',
    expired: 'Session expired',
  },
  area: {
    ready: 'Ready to walk',
    offline: 'Downloaded · offline',
    download: 'Map not downloaded',
    denied: 'Access removed',
    failed: 'Location unavailable',
  },
  active: {
    ready: 'Collecting',
    offline: 'Collecting · offline',
    basemap: 'Basemap unavailable',
    overlap: 'Shared coverage warning',
    interrupted: 'Collection interrupted',
    stopUnknown: 'Stop could not be verified',
    noRoad: 'Location available · No road detected',
    noFix: 'Waiting for location',
  },
  saved: {
    ready: 'Saved · sharing pending',
    offline: 'Saved · offline',
    shared: 'Server acknowledged',
    saveFailed: 'Final save needs retry',
    shareFailed: 'Sharing failed',
  },
  walks: { ready: 'Pending and recorded', empty: 'No walks' },
  debugging: { ready: 'Signed-in administrator', signedOut: 'Signed out' },
  'web-maps': { ready: 'Maps available', empty: 'No maps' },
  'web-map': { ready: 'Creator and Walker', walker: 'Walker only', denied: 'Access removed' },
  'web-account': { ready: 'Non-admin', admin: 'Administrator' },
};
const defaults = { home: 'focused', mapKey: 'collapsed', entry: 'maps', notes: '' };
function restore() {
  try {
    const raw = JSON.parse(globalThis.localStorage.getItem('pathmark-layout-review') || '{}');
    return {
      home: raw.home === 'join' ? 'join' : 'focused',
      mapKey: raw.mapKey === 'open' ? 'open' : 'collapsed',
      entry: raw.entry === 'overview' ? 'overview' : 'maps',
      notes: typeof raw.notes === 'string' ? raw.notes : '',
    };
  } catch {
    return { ...defaults };
  }
}
const choices = restore();
let view = 'areas';
let scenario = 'ready';
let active = false;
let stopUnverified = false;
let offline = false;
let detail = '';
let inspected = false;
let stage = 0;
let joined = false;
let recorded = false;
let sharedWalk = false;
let mode = 'manual';
let reportSelected = false;
let required = { north: true, east: true };
let mapKeyOpen = choices.mapKey === 'open';
let preferencesOpen = false;
const demoName = 'Willow Loop';
const mobile = () => !view.startsWith('web-');

function button(label, action, variant = '', glyph = '', disabled = false) {
  return `<button type="button" class="${variant === 'quiet' ? 'quiet' : `button ${variant}`}" data-act="${action}" ${disabled ? 'disabled' : ''}>${glyph ? icon(glyph) : ''}${label}</button>`;
}
function row(title, sub, action, glyph = '') {
  return `<button type="button" class="row" data-act="${action}">${glyph ? icon(glyph) : ''}<span class="row-copy"><strong>${title}</strong>${sub ? `<span class="small">${sub}</span>` : ''}</span>${icon('ChevronRight')}</button>`;
}
function status(text, kind = '') {
  return `<div class="status ${kind}" role="status">${text}</div>`;
}
function badge(text) {
  return `<span class="chip">${text}</span>`;
}
function rows(...items) {
  return `<div class="rows">${items.join('')}</div>`;
}
function field(label, placeholder = '') {
  return `<label class="form">${label}<input type="text" placeholder="${placeholder}" autocomplete="off" /></label>`;
}
function check(text) {
  return `<label class="check"><input id="confirm" type="checkbox" />${text}</label>`;
}
function stats(first, firstLabel, second, secondLabel) {
  return `<div class="card stats"><div class="stat"><strong>${first}</strong><span class="small">${firstLabel}</span></div><div class="stat"><strong>${second}</strong><span class="small">${secondLabel}</span></div></div>`;
}

const paths = {
  west: 'M76 42 L83 96 Q88 132 114 162 L131 193',
  north: 'M83 96 Q149 92 209 69 L273 54',
  east: 'M209 69 Q216 113 258 131 L300 154',
  south: 'M114 162 Q169 145 203 147 L258 131',
  spur: 'M203 147 L214 193',
};
const road = (name, category) => `<path class="${category}" d="${paths[name]}"/>`;
function diagram({
  current = false,
  setup = false,
  overlay = false,
  interactive = true,
  full = false,
  locationView = '',
  requiredPreview = false,
  reportPreview = false,
} = {}) {
  const keys = [
    ['remaining', setup ? 'Required roadways' : 'Remaining'],
    ...(reportPreview ? [['selection', 'Selected for report · Not shared']] : []),
    ...(setup ? [] : [['coveredOther', 'Shared coverage']]),
    ...(current ? [['currentWalk', 'This walk · confirmed locally']] : []),
    ['context', 'Context · not a target'],
  ];
  const legend = `<div class="legend">${keys.map(([token, label]) => `<span><i class="${token === 'context' ? 'dashed' : ''}" style="--key:var(--map-${token})"></i>${label}</span>`).join('')}</div>`;
  const inspection = interactive
    ? button(inspected ? 'Hide Willow Lane details' : 'Inspect Willow Lane', 'inspect', 'quiet') +
      (inspected ? '<p class="small">Willow Lane · Selected · Remaining roadway</p>' : '')
    : '';
  return `<div class="map${full ? ` map-full${overlay ? ' map-overlay-only' : ''}` : ''}">
    <svg class="diagram" viewBox="${locationView || (full ? '0 -145 355 510' : '0 0 355 220')}" ${full ? 'preserveAspectRatio="xMidYMid slice"' : ''} role="img" aria-label="Synthetic roadway map of Willow Loop${locationView ? ' centered on your current location' : ''}">
      <rect y="-145" width="355" height="510" fill="${overlay ? '#f8faf7' : '#e7eee1'}"/>
      ${
        overlay
          ? ''
          : `<path d="M0 -145 H155 Q123 -78 92 1 Q64 42 0 22Z M269 -145 H355 V108 Q317 70 271 0 Q243 -63 269 -145Z M0 154 Q46 143 73 220 L103 365 H0Z" fill="#d3e3cc"/>
      <path d="M326 -145 Q321 -111 347 -72 Q353 -42 332 -4 Q294 78 335 135 T324 224 Q315 250 333 306 L347 365" fill="none" stroke="#ccdee2" stroke-width="22"/>
      <path d="M0 91 Q48 128 107 122 T257 95 M0 -119 Q48 -111 110 -124 T267 -99 L355 -70 M25 -145 L5 -68 L65 63 L31 144 M181 -145 L186 -72 L165 83 L233 365 M0 175 L127 204 L274 186 L355 212" fill="none" stroke="#f8faf7" stroke-width="5"/>`
      }
      <path class="map-edge" d="M62 28 L272 32 L319 145 L270 200 L141 205 L66 152 Z"/>
      <g class="roads">
        <path class="context" d="M90 112 Q134 119 177 101 T248 87"/>
        ${Object.keys(paths)
          .map((name) => road(name, 'casing'))
          .join('')}
        ${(inspected && interactive) || reportPreview ? road('north', 'selected') : ''}
        ${road('west', current ? 'current' : setup ? (requiredPreview ? 'context' : 'remaining') : 'shared')}
        ${road('north', requiredPreview && !required.north ? 'context' : 'remaining')}${road('east', requiredPreview && !required.east ? 'context' : 'remaining')}
        ${road('south', setup ? (requiredPreview ? 'context' : 'remaining') : 'shared')}${road('spur', requiredPreview ? 'context' : 'remaining')}
      </g>
      <text class="map-label" x="${locationView ? 108 : 115}" y="${locationView ? 70 : 79}">Willow Lane</text>
      <text class="map-label" x="233" y="108">Mill Road</text>
      <text class="map-label" x="137" y="177">Orchard Way</text>
      <text class="map-label" x="17" y="203">N ↑</text>
    </svg>
    ${
      full
        ? `
    ${locationView ? `<span class="location-marker" role="img" aria-label="Your location">${icon('LocateFixed')}</span>` : ''}
    <span class="map-credit">Synthetic map</span>
    <details class="map-key" ${mapKeyOpen ? 'open' : ''}>
      <summary>${icon('Layers')}Map key</summary>
      <div class="map-key-panel">${legend}${inspection}</div>
    </details>`
        : `<div class="map-footer">${legend}<p class="small">Synthetic diagram · No live basemap</p>${inspection}</div>`
    }
    </div>`;
}

function phone(title, body, { back, head = '', foot = '', map = false } = {}) {
  let activeFooter = '';
  if (active && view !== 'active') {
    activeFooter = `<div class="phone-foot"><div class="walk-controls"><button type="button" class="quiet" data-act="go:active" aria-label="${stopUnverified ? 'Check collection' : 'Collecting'} · Open active walk">${icon('Activity')}${stopUnverified ? 'Check collection' : 'Collecting'}</button>${button('Stop', 'stop', 'danger')}</div></div>`;
  }
  return `<div class="phone"><header class="phone-head">${back ? `<button type="button" class="quiet" data-act="go:${back}" aria-label="Back">${icon('ArrowLeft')}</button>` : ''}<h3 tabindex="-1" id="view-title">${title}</h3>${head}</header><div class="phone-body${map ? ' phone-map-body' : ''}">${body}</div>${foot && !activeFooter ? `<div class="phone-foot">${foot}</div>` : activeFooter}</div>`;
}
function mobileView() {
  switch (view) {
    case 'areas': {
      const empty = scenario === 'empty';
      const stale = offline || scenario === 'offline';
      const content =
        scenario === 'expired'
          ? status('Your session expired. Sign in again to see your areas.', 'warn') +
            button('Sign in', 'go:connect')
          : scenario === 'loading'
            ? status('Loading areas…')
            : `
        ${stale ? status('Offline · Showing saved areas. Shared coverage and access may have changed.', 'warn') : ''}
        ${choices.home === 'join' && (!empty || joined) ? button('Join an area', 'go:join', '', 'Plus') : ''}
        ${
          empty && !joined
            ? `<div class="card"><h3 class="subheading">No areas yet</h3><p>Ask your organizer for an invitation code.</p>${button('Join an area', 'go:join')}</div>`
            : `
        <p class="eyebrow">YOUR AREAS</p>${rows(
          row(demoName, 'Walker · Map downloaded', 'go:area', 'MapPin'),
        )}`
        }
        ${choices.home === 'focused' && (!empty || joined) ? button('Join an area', 'go:join', 'quiet', 'Plus') : ''}
        ${rows(row('Walks', recorded ? '1 saved walk' : 'Saved walks and walk records', 'go:walks', 'Footprints'))}`;
      return phone('Areas', content, {
        head: `<button type="button" class="quiet" data-act="go:account" aria-label="Account">${icon('UserRound')}</button>`,
      });
    }
    case 'area': {
      const blocked = scenario === 'denied';
      const needsDownload = scenario === 'download';
      const stale = offline || scenario === 'offline';
      const showMap = !blocked && !needsDownload;
      const body = blocked
        ? status('You no longer have access to this area. Ask its creator for access.', 'error')
        : needsDownload
          ? status(
              stale
                ? 'Offline · Connect to download the reviewed map before starting.'
                : 'Download the reviewed map before starting.',
            )
          : `
        ${stale ? status('Offline · Shared coverage last checked 2 hours ago.', 'warn') : ''}
        ${scenario === 'failed' ? status('Walk could not start. Enable precise location and device location, then retry.', 'error') : ''}
        ${diagram({ overlay: stale, full: true })}
        <div class="area-map-details"><p class="small">14 shared · 10 remaining roadway sections</p><details class="walk-preferences" ${preferencesOpen ? 'open' : ''}><summary>Walk preferences</summary><p class="small">Phone alert for shared coverage. In-app warnings always appear.</p><label class="check"><input type="checkbox" checked /> Phone alert on this device</label></details></div>`;
      return phone(demoName, body, {
        back: 'areas',
        map: showMap,
        foot: blocked
          ? button('Back to areas', 'go:areas')
          : needsDownload
            ? button('Download map', 'download-map', '', '', stale)
            : button('Start walk', 'start', '', 'Footprints'),
      });
    }
    case 'active': {
      if (scenario === 'interrupted') {
        return phone(
          'Walk interrupted',
          status(
            'Collection has not restarted. Review the previous walk and use Start walk to begin again.',
            'warn',
          ),
          { back: 'areas', foot: button('Back to area', 'go:area') },
        );
      }
      const located = scenario !== 'noFix' && scenario !== 'stopUnknown';
      const roadStatus = !located
        ? scenario === 'noFix'
          ? 'Waiting for location'
          : 'Current road unavailable'
        : scenario === 'noRoad'
          ? 'No road detected'
          : 'Willow Lane';
      return phone(
        demoName,
        `
        ${scenario === 'stopUnknown' ? status('Collection state could not be verified. Use Stop again.', 'error') : ''}
        ${scenario === 'overlap' ? `<div class="map-warning">${status('Already covered · This walk confirmed a section that was in shared coverage at Start.', 'warn')}${button('Dismiss warning', 'dismiss-warning', 'quiet')}</div>` : ''}
        ${scenario === 'basemap' ? status('Basemap unavailable. Collection and matching continue with the downloaded map.', 'warn') : ''}
        ${diagram({ current: true, overlay: offline || scenario === 'basemap', full: true, locationView: located ? (scenario === 'noRoad' ? '66 -18 188 274' : '66 -54 188 274') : '' })}
      `,
        {
          back: 'areas',
          map: true,
          foot: `<div class="walk-controls"><div><p class="road-status" role="status"><strong>${roadStatus}</strong></p><p class="small">420 m confirmed locally<br />Not shared · 8 min${offline ? ' · Offline' : ''}</p></div>${button('Stop', 'stop', 'danger')}</div>`,
        },
      );
    }
    case 'saved': {
      const failed = scenario === 'saveFailed';
      const shared = scenario === 'shared';
      const stale = offline || scenario === 'offline';
      return phone(
        'Walk summary',
        `
        ${status(failed ? 'Collection stopped. Final save needs a retry.' : 'Saved on this device', failed ? 'error' : '')}
        <h3 class="subheading">${demoName}</h3>${stats('420 m', 'Confirmed roadway', '8 min', 'Walk time')}
        ${failed ? '' : `<div class="card"><h3 class="subheading">${shared ? 'Shared coverage updated' : 'Sharing pending'}</h3><p class="small">${shared ? 'Server receipt saved.' : 'Share confirmed road sections with this map. Raw locations are not shared.'}</p></div>`}
        ${!shared && !failed && stale ? status('Offline · Share when connected. Your walk stays saved here.', 'warn') + button('Simulate reconnect', 'reconnect', 'quiet') : ''}
        ${scenario === 'shareFailed' ? status('Sharing failed. The walk is still saved on this device. Try again.', 'error') : ''}
      `,
        {
          back: 'areas',
          foot: `${failed ? button('Retry final save', 'retry-save') : shared ? '' : button('Share coverage', 'share', '', 'Upload', stale)}${button(shared ? 'Done' : 'View walks', shared ? 'go:areas' : 'go:walks', 'quiet')}`,
        },
      );
    }
    case 'walks':
      return phone(
        'Walks',
        scenario === 'empty'
          ? status('No walks yet. Open an area to start a walk.')
          : `<p class="eyebrow">ON THIS DEVICE</p>${rows(row(demoName, (sharedWalk ? 'Shared' : 'Sharing pending') + ' · 420 m confirmed', 'go:saved', 'Footprints'))}<p class="eyebrow">WALK RECORDS</p><div class="card"><strong>Orchard notes</strong><p class="small">Manual walk record · No GPS or shared coverage</p></div>`,
        { back: 'areas' },
      );
    case 'join': {
      const joining = detail === 'review-invite';
      return phone(
        joining ? 'Review invitation' : 'Join an area',
        joining
          ? '<div class="card"><strong>Willow Loop</strong><p class="small">Invitation grants access as Walker for this area.</p></div>'
          : field('Invitation code', 'Example only'),
        {
          back: 'areas',
          foot: button(
            joining ? 'Join as walker' : 'Review invitation',
            joining ? 'join-area' : 'detail:review-invite',
          ),
        },
      );
    }
    case 'account':
      return phone(
        'Account',
        `${rows(row('Server and sign-in', 'Connection and support', 'go:connect', 'Shield'), row('Debugging', 'Administrator tools and private recordings', 'go:debugging', 'CircleHelp'))}<div class="card"><h3 class="subheading">About this app</h3><p class="small">Privacy · Use and limitations</p></div>`,
        { back: 'areas' },
      );
    case 'connect':
      return phone(
        stage ? 'Sign in to Pathmark' : 'Connect to Pathmark',
        (stage
          ? `${status('Server address confirmed in this prototype.')}<p>Continue with the Google sign-in control in the installed app.</p><details><summary>Sign-in diagnostics</summary><p class="small">A selectable report shows the failed step without account details or tokens.</p></details>`
          : `<p>Use the exact HTTPS address from your organizer.</p>${field('Server address', 'https://example.invalid')}`) +
          button('Device support', 'signed-out-support', 'quiet'),
        {
          back: 'areas',
          foot: button(
            stage ? 'Simulate signed-in view' : 'Use this server',
            stage ? 'go:areas' : 'advance',
          ),
        },
      );
    case 'debugging': {
      if (detail === 'recordings')
        return phone(
          'Private recordings',
          `<div class="card"><h3 class="subheading">Device-local recordings</h3><p>Stop before export or deletion. Exports contain raw locations; keep them private.</p><p class="small">No real recordings in this prototype.</p></div>`,
          { back: scenario === 'signedOut' ? 'connect' : 'debugging' },
        );
      if (detail === 'test')
        return phone(
          'Test walk',
          `${status('For your own consenting adult test walk only. Raw GPS stays on this device unless you explicitly export it. Never enable this for children or anyone else.', 'warn')}${check('Test recording for this walk')}`,
          { back: 'debugging', foot: button('Start test walk', 'start', '', '', true) },
        );
      return phone(
        scenario === 'signedOut' ? 'Device support' : 'Debugging',
        rows(
          ...(scenario === 'signedOut'
            ? []
            : [
                row(
                  'Record a GPS trace',
                  'Own consenting adult test walk only',
                  'detail:test',
                  'MapPin',
                ),
              ]),
          row(
            'Private recordings',
            'Export or delete sealed recordings on this device',
            'detail:recordings',
            'Shield',
          ),
        ),
        { back: scenario === 'signedOut' ? 'connect' : 'account' },
      );
    }
  }
}

function webTitle(title, description, action = '') {
  return `<header class="web-title"><div><h3 tabindex="-1" id="view-title">${title}</h3><p class="small">${description}</p></div>${action}</header>`;
}
function mapAndPanel(map, title, content) {
  return `<div class="map-and-panel">${map}<section class="road-panel"><h4>${title}</h4>${content}</section></div>`;
}
function setupBody() {
  if (stage === 3)
    return `${status('Reviewed map saved in the prototype.')}${button('Back to map', 'go:web-map', 'secondary')}`;
  const steps = ['Boundary', 'Required roadways', 'Review and save'];
  const mapPreview = diagram({ setup: true, interactive: false, requiredPreview: true });
  const roadwaySelection = `${field('Filter by road name', 'Willow Lane')}<div class="card"><label class="check"><input type="checkbox" data-required="north" ${required.north ? 'checked' : ''} /> Willow Lane · 3 stretches</label><label class="check"><input type="checkbox" data-required="east" ${required.east ? 'checked' : ''} /> Mill Road · 4 stretches</label></div>${button('Review selection', 'advance', '', '', !required.north && !required.east)}`;
  const selectedRoads = `<ul class="selected-roads">${required.north ? '<li>Willow Lane · 3 stretches</li>' : ''}${required.east ? '<li>Mill Road · 4 stretches</li>' : ''}</ul>`;
  const finalReview = `${selectedRoads}${status('Changes to reviewed geometry require a fresh import and review.')}${check('I reviewed the boundary, roadway selection and access.')}${button('Save reviewed map', 'advance', '', '', true)}`;
  const contents = [
    `<p>Draw the outer boundary and any exclusions, or use a boundary file on web.</p>${diagram({ setup: true, interactive: false })}${button('Load roadways', 'advance')}`,
    `<p>Choose required roadway sections. Dashed paths are context, not targets.</p>${mapAndPanel(mapPreview, 'Road stretches', roadwaySelection)}`,
    mapAndPanel(mapPreview, 'Selected road stretches', finalReview),
  ];
  return `<div class="steps">${steps.map((step, i) => (i === stage ? `<b aria-current="step">${i + 1}. ${step}</b>` : `<span>${i + 1}. ${step}</span>`)).join(' · ')}</div>${contents[stage]}${stage ? button('Previous step', 'previous', 'quiet') : ''}`;
}
function webBody() {
  switch (view) {
    case 'web-maps': {
      if (detail === 'overview')
        return (
          webTitle(
            'Overview',
            'Go to maps or open your private manual walk records.',
            button('Open maps', 'go:web-maps', '', 'MapIcon'),
          ) + stats('2', 'Maps', '1', 'Manual walk record')
        );
      if (detail === 'create' || detail === 'join' || detail === 'review-invite') {
        const creating = detail === 'create';
        const reviewing = detail === 'review-invite';
        return (
          button('Back to maps', 'go:web-maps', 'quiet', 'ArrowLeft') +
          webTitle(
            creating ? 'Create map' : reviewing ? 'Review invitation' : 'Join a map',
            creating ? 'New maps start as drafts.' : 'Invitations grant access to a specific map.',
          ) +
          (creating
            ? field('Map name')
            : reviewing
              ? status('Willow Loop · Walker access')
              : field('Invitation code')) +
          button(
            creating ? 'Create draft map' : reviewing ? 'Join as walker' : 'Review invitation',
            creating ? 'go:web-setup' : reviewing ? 'go:web-map' : 'detail:review-invite',
          )
        );
      }
      const empty = scenario === 'empty';
      return (
        webTitle(
          'Maps',
          'Open a map to see its coverage and available actions.',
          button('Create map', 'detail:create', '', 'Plus'),
        ) +
        button('Join a map', 'detail:join', 'quiet') +
        (empty
          ? status('No maps yet. Create a map or use an invitation code to join.')
          : rows(
              row(demoName, 'Reviewed map · Creator and Walker', 'go:web-map', 'MapPin'),
              row('Orchard District', 'Draft · Creator', 'go:web-setup', 'Layers'),
            ))
      );
    }
    case 'web-map':
      if (scenario === 'denied')
        return webTitle(
          'Map unavailable',
          'Your access to this map was removed.',
          button('Back to maps', 'go:web-maps'),
        );
      return `${button('Maps', 'go:web-maps', 'quiet', 'ArrowLeft')}${webTitle(demoName, 'Reviewed roadway map', button('Report coverage', 'go:web-report', '', 'Upload'))}
      <div class="actions">${scenario === 'walker' ? badge('Walker') : badge('Creator') + badge('Walker') + button('Manage map', 'go:web-manage', 'quiet', 'Settings')}</div>
      ${stats('14 of 24', 'Shared roadway sections', '10', 'Remaining sections')}${diagram()}`;
    case 'web-report': {
      const tabs = `<div class="actions">${button('Select roadways', 'report:manual', mode === 'manual' ? '' : 'secondary')}${button('Use GPX', 'report:gpx', mode === 'gpx' ? '' : 'secondary')}</div>`;
      return (
        button('Map details', 'go:web-map', 'quiet', 'ArrowLeft') +
        webTitle('Report coverage', `${demoName} · Confirmed roadway sections only`) +
        (stage === 2
          ? status('Shared coverage updated in the prototype.') +
            button('Return to map', 'go:web-map')
          : stage === 1
            ? mapAndPanel(
                diagram({ interactive: false, reportPreview: true }),
                mode === 'gpx' ? 'Matched road stretches' : 'Selected road stretches',
                '<p class="small">Willow Lane · 3 stretches</p>' +
                  stats('3', 'Roadway sections selected', '420 m', 'Roadway length') +
                  status(
                    mode === 'gpx'
                      ? 'Matched sections only. The GPX file itself is not sent.'
                      : 'These roadway sections will update the map’s shared coverage.',
                  ) +
                  button('Share coverage', 'advance') +
                  button('Back to selection', 'previous', 'quiet'),
              )
            : tabs +
              (mode === 'manual'
                ? mapAndPanel(
                    diagram({ interactive: false, reportPreview: reportSelected }),
                    'Road stretches',
                    `${field('Find a road', 'Willow Lane')}<label class="check"><input id="report-selection" type="checkbox" ${reportSelected ? 'checked' : ''} />Select Willow Lane · 3 sections</label>${button('Review selection', 'advance', 'secondary', '', !reportSelected)}`,
                  )
                : `${status('Files are processed in the browser. This mock does not open or upload a file.')}${button('Review sample GPX matches', 'advance', 'secondary')}`))
      );
    }
    case 'web-manage': {
      const options = {
        details: [field('Map name', demoName), 'Save changes'],
        invite: [
          '<p>Give this code only to someone who should join as a walker.</p>',
          'Create sample invitation',
        ],
        export: [
          '<p>Exports include shared roadway geometry and section IDs grouped by map version, not GPS recordings or contributor details.</p>',
          'Simulate export',
        ],
        delete: [
          '<p>This permanently removes Willow Loop’s coverage, invitations and access. Private walk records are not deleted.</p>',
          'Delete map',
        ],
      };
      const selected = options[detail];
      return (
        button('Map details', 'go:web-map', 'quiet', 'ArrowLeft') +
        webTitle('Manage map', demoName) +
        (selected
          ? `<div class="card">${selected[0]}${stage ? status('Mock action completed. No live map was changed.') : `<div class="actions">${button('Cancel', 'go:web-manage', 'secondary')}${button(selected[1], 'advance', detail === 'delete' ? 'danger' : '')}</div>`}</div>`
          : rows(
              row(
                'Set up map',
                'Boundary, exclusions and required roadways',
                'go:web-setup',
                'Layers',
              ),
              row('Edit map details', 'Name and description', 'detail:details'),
              row('Invite a walker', 'Grant access to this map', 'detail:invite'),
              row('Export coverage', 'JSON · Shared roadway geometry', 'detail:export'),
              row('Delete map', 'Permanently remove the map and its coverage', 'detail:delete'),
            ))
      );
    }
    case 'web-setup':
      return (
        button('Manage map', 'go:web-manage', 'quiet', 'ArrowLeft') +
        webTitle('Set up map', 'Prepare and review required roadway alignments.') +
        setupBody()
      );
    case 'web-walks':
      return (
        webTitle(
          'Walk records',
          'Private manual records. They do not collect GPS or update coverage.',
          button('Add walk record', 'detail:new-record', '', 'Plus'),
        ) +
        (detail === 'new-record'
          ? `<div class="card">${field('Walk name')}${button('Save record', 'detail:record-saved')}</div>`
          : '') +
        (detail === 'record-saved' ? status('Manual walk record saved in the prototype.') : '') +
        '<div class="card"><strong>Orchard notes</strong><p class="small">Manual record · Visible to you and administrators</p></div>'
      );
    case 'web-account':
      return (
        webTitle(
          'Settings',
          scenario === 'admin' ? 'Account · Administrator' : 'Account · Non-admin',
        ) +
        '<div class="card"><strong>Sign-in and privacy</strong><p class="small">Account details, sign-out and public notices.</p></div>' +
        (scenario === 'admin'
          ? '<div class="card"><strong>Beta access</strong><p class="small">Review or grant account access. Creator and Walker access still belong to individual maps.</p></div>'
          : '')
      );
  }
}
function webView() {
  const mapsSection = !['web-account', 'web-walks'].includes(view);
  const link = (label, action, selected, glyph) =>
    `<button class="screen-link" data-act="${action}" ${selected ? 'aria-current="page"' : ''}>${icon(glyph)}${label}</button>`;
  const nav = [
    ...(choices.entry === 'overview'
      ? [link('Overview', 'overview', detail === 'overview', 'ListChecks')]
      : []),
    link('Maps', 'go:web-maps', mapsSection && detail !== 'overview', 'MapIcon'),
    link('Walk records', 'go:web-walks', view === 'web-walks', 'Footprints'),
    link('Settings', 'go:web-account', view === 'web-account', 'Settings'),
  ].join('');
  return `<div class="web"><header class="web-header"><div class="identity"><img src="./roadmark.svg" width="36" height="36" alt="" /><strong>Pathmark</strong></div><small class="small">Private workspace · Mock</small></header><div class="web-grid"><nav class="web-nav" aria-label="Mock workspace">${nav}</nav><div class="web-body">${webBody()}</div></div></div>`;
}

function persist() {
  try {
    globalThis.localStorage.setItem('pathmark-layout-review', JSON.stringify(choices));
  } catch {
    /* The preview also works without storage. */
  }
}
function render(focus = '') {
  $('stage-platform').textContent = mobile() ? 'ANDROID MOCK' : 'WEB WORKSPACE MOCK';
  $('stage-title').textContent = screens[view][0];
  $('caption').textContent = screens[view][2];
  $('screens').innerHTML = ['Android', 'Private web']
    .map(
      (platform, index) =>
        `<div class="screen-group"><div class="group-label">${platform}</div>${Object.entries(
          screens,
        )
          .filter(([id]) => id.startsWith('web-') === Boolean(index))
          .map(
            ([id, [label, glyph]]) =>
              `<button type="button" class="screen-link" data-act="pick:${id}" ${id === view ? 'aria-current="page"' : ''}>${icon(glyph)}${label}</button>`,
          )
          .join('')}</div>`,
    )
    .join('');
  $('scenario').replaceChildren(
    ...Object.entries(scenarios[view] ?? { ready: 'Default' }).map(([key, label]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = label;
      return option;
    }),
  );
  $('scenario').value = scenario;
  $('scenario').disabled = $('scenario').options.length < 2;
  $('mock').innerHTML = mobile() ? mobileView() : webView();
  if (focus === 'title') $('view-title')?.focus({ preventScroll: true });
  else if (focus) document.querySelector(`[data-act="${focus}"]`)?.focus({ preventScroll: true });
}
function navigate(next, picking = false) {
  const enteringWeb = mobile() && next === 'web-maps';
  view = next;
  if (next === 'web-setup') required = { north: true, east: true };
  if (next === 'web-report') reportSelected = false;
  scenario = 'ready';
  detail = enteringWeb && choices.entry === 'overview' ? 'overview' : '';
  stage = 0;
  inspected = false;
  mapKeyOpen = choices.mapKey === 'open';
  preferencesOpen = false;
  if (next === 'active') {
    active = true;
    if (stopUnverified) scenario = 'stopUnknown';
  }
  if (picking && next === 'saved') {
    active = false;
    recorded = true;
  }
  if (next === 'saved' && sharedWalk) scenario = 'shared';
}
function act(action) {
  const [verb, id] = action.split(':');
  switch (verb) {
    case 'go':
      navigate(id);
      break;
    case 'pick':
      navigate(id, true);
      return render(action);
    case 'detail':
      detail = id;
      stage = 0;
      break;
    case 'overview':
      navigate('web-maps');
      detail = 'overview';
      break;
    case 'signed-out-support':
      navigate('debugging');
      scenario = 'signedOut';
      break;
    case 'download-map':
    case 'dismiss-warning':
    case 'retry-save':
      scenario = 'ready';
      break;
    case 'join-area':
      joined = true;
      navigate('area');
      break;
    case 'start':
      navigate('active');
      break;
    case 'stop':
      stopUnverified = false;
      active = false;
      recorded = true;
      navigate('saved');
      break;
    case 'share':
      sharedWalk = true;
      scenario = 'shared';
      break;
    case 'reconnect':
      offline = false;
      scenario = 'ready';
      break;
    case 'inspect':
      mapKeyOpen = Boolean($('mock').querySelector('.map-key[open]'));
      preferencesOpen = Boolean($('mock').querySelector('.walk-preferences[open]'));
      inspected = !inspected;
      return render(action);
    case 'advance':
      stage += 1;
      break;
    case 'previous':
      stage -= 1;
      break;
    case 'report':
      mode = id;
      return render(action);
  }
  render('title');
}

for (const name of ['home', 'mapKey', 'entry', 'notes']) {
  $(name).value = choices[name];
  $(name).addEventListener(name === 'notes' ? 'input' : 'change', () => {
    choices[name] = $(name).value;
    persist();
    if (name === 'entry') {
      navigate('web-maps');
      detail = choices.entry === 'overview' ? 'overview' : '';
    }
    if (name === 'home' && view !== 'areas') navigate('areas');
    if (name === 'mapKey') {
      if (!['area', 'active'].includes(view)) navigate('area');
      mapKeyOpen = choices.mapKey === 'open';
    }
    if (name !== 'notes') render();
  });
}
$('scenario').addEventListener('change', () => {
  scenario = $('scenario').value;
  offline = scenario === 'offline';
  mapKeyOpen = choices.mapKey === 'open';
  preferencesOpen = false;
  detail = '';
  stage = 0;
  if (view === 'active') {
    active = scenario !== 'interrupted';
    stopUnverified = scenario === 'stopUnknown';
  }
  render();
});
$('reset').addEventListener('click', () => {
  active = offline = joined = recorded = sharedWalk = stopUnverified = false;
  mode = 'manual';
  navigate('areas');
  render('title');
});
document.addEventListener('change', (event) => {
  const road = event.target.dataset.required;
  if (road === 'north' || road === 'east') {
    required[road] = event.target.checked;
    render();
    $('mock').querySelector(`[data-required="${road}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (event.target.id === 'report-selection') {
    reportSelected = event.target.checked;
    render();
    $('report-selection')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.id !== 'confirm') return;
  const buttonToEnable = $('mock').querySelector('button:disabled');
  if (buttonToEnable) buttonToEnable.disabled = !event.target.checked;
});
document.addEventListener('click', (event) => {
  const action = event.target.closest('[data-act]');
  if (action) act(action.dataset.act);
});
function reviewText() {
  const label = (id) => $(id).selectedOptions[0].textContent;
  return `Pathmark layout review\nPhone · Areas header: ${label('home')}\nPhone · Map key: ${label('mapKey')}\nWeb · Landing view: ${label('entry')}\nLast screen: ${screens[view][0]} (${mobile() ? 'Android' : 'Web'}) · ${label('scenario')}\n\nNotes:\n${choices.notes.trim() || '(none)'}`;
}
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(reviewText());
    $('feedback').textContent = 'Review copied. Paste it into this conversation to share it.';
  } catch {
    $('feedback').textContent = 'Clipboard unavailable. Use Download to save your review.';
  }
});
$('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([reviewText()], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'pathmark-layout-review.txt';
  a.click();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('feedback').textContent = 'Review downloaded. It has not been sent.';
});
// Open on the active-walk mock for layout review.
navigate('active');
render();
