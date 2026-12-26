# Pathmark design guide

Shared reference for the unified public/private web app and mobile app. Public routes and the private `/app` workspace ship together on one HTTPS origin.

Updated: 2 December 2026. **Use for new designs; not a claim that every screen already follows it.**

## Source of truth

| Reference                                                  | Purpose                                                                             |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| This guide                                                 | Visual, interaction and wording rules                                               |
| `packages/brand/roadmark.svg`                              | Existing Pathmark logo                                                              |
| `packages/brand/index.ts`                                  | Brand colors and Mantine green scale                                                |
| `packages/brand/tokens.ts`                                 | Framework-independent semantic and layout tokens                                    |
| `packages/brand/palette.css`                               | Generated web adapter; run `pnpm brand:css`                                         |
| [Current mobile/web screen atlas](screen-atlas.md)         | Synthetic web screenshots and source-mapped native schematics; not field acceptance |
| [Access model](../decisions/0005-administration-access.md) | Admin/non-admin and map-scoped permissions                                          |
| Root `AGENTS.md`                                           | Tracking, privacy and platform constraints                                          |

When changing shared design, update this guide and its tokens together. Product safety and privacy rules take precedence over visual consistency.

## Identity

**Name:** Pathmark. Use this spelling across platforms and Google branding.

**Logo:** the existing white road on a dark-green rounded square. Reuse the asset; do not substitute a map pin or draw a new mark. Keep its proportions, allow at least 8 units of clear space and use a 36–40 unit header size. Pair it with the Pathmark wordmark where space permits. Never use it as a status indicator.

**Android launcher:** package `dk.pathmark.app`, deep-link scheme `pathmark`. Launcher/adaptive/themed PNGs in `packages/brand/app-icons` are generated from the unchanged `roadmark.svg` with `pnpm brand:icons`; `pnpm check` detects drift. The adaptive glyph has transparent safe-area padding over the shared ink background; the monochrome glyph supplies alpha for Android theming. Configure these and the shared-ink theme through Expo, never by hand-editing generated Android resources.

**Character:** quiet, practical, outdoors-oriented. Pale backgrounds, dark-green actions, readable maps and short labels. No decorative gradients, marketing panels inside task screens or illustrations that resemble real walk results.

### Palette

| Token           | Color     | Use                                                   |
| --------------- | --------- | ----------------------------------------------------- |
| `ink`           | `#183d2a` | Wordmark, headings, primary action background         |
| `text`          | `#24372b` | Body text                                             |
| `green`         | `#2f7654` | Brand accent; own confirmed roadway sections          |
| `background`    | `#f8faf7` | Page background                                       |
| `muted`         | `#58665c` | Secondary text                                        |
| `surface`       | `#ffffff` | Cards and dialogs                                     |
| `surfaceSubtle` | `#e8eee4` | Quiet grouped content                                 |
| `border`        | `#dce3d9` | Decorative separators; not the only input boundary    |
| `amber`         | `#d18b36` | Remaining roadway sections, focus and warning accents |
| `danger`        | `#9b2828` | Destructive actions and errors                        |
| `selection`     | `#2457c5` | Selected map geometry                                 |
| `coveredOther`  | `#687567` | Other covered roadway sections                        |

Use white text on dark-green primary actions. Use dark text on pale surfaces. Amber is an accent, not small text on white. Give controls a visible boundary; the pale decorative border alone is insufficient. Keep labels/icons alongside status colors.

Light mode is the current baseline. Dark mobile screens in the atlas are exploratory: do not invert colors automatically or call a dark theme complete before map, contrast and state testing.

## Type and spacing

Use the platform system font. No downloaded fonts are required. Use the same hierarchy, not an identical font file, on every platform.

| Role              | Default size | Weight    | Line height |
| ----------------- | ------------ | --------- | ----------- |
| Page title        | 28           | 600       | 1.2         |
| Section title     | 20           | 600       | 1.3         |
| Body / form label | 16           | 400 / 600 | 1.5         |
| Secondary detail  | 14           | 400       | 1.5         |
| Caption           | 12           | 400       | 1.5         |

Sizes are CSS px on web, logical units for native layout and scalable text units for native type. Support device text scaling and browser zoom. Captions must not contain the only instruction, error or safety warning. Larger public-site hero titles are allowed; task screens do not need them.

Spacing scale: **4, 8, 12, 16, 24, 32, 48**. Default screen inset: 16 on narrow layouts, 24 on wider ones. Typical card padding: 16–24. Control radius: 8; card radius: 12. Use elevation only when it clarifies layering.

## Controls and layout

- One main task action per screen or dialog. A collection page may expose both Create and Join, with only one primary style.
- Google sign-in uses the official GIS-rendered button, with its provider styling; do not recolor or draw a substitute Google button/logo. Other actions use shared Pathmark tokens.
- Primary: dark-green filled button. Secondary: outlined or quiet library button. Destructive: danger color, with a specific verb.
- Use a consistent icon library. Web uses Lucide with Mantine. Mobile should use the equivalent maintained native library or platform icons after dependency review. Do not add hand-drawn icons; the existing logo is a brand asset, not a UI icon.
- Icons are usually 18–24 units. Icon-only actions need accessible names; important actions also need visible labels.
- Keep labels above fields. Mark required inputs, show validation beside the field and preserve input after an error.
- Disable duplicate submissions while saving. Show success only after the operation succeeds. Do not dismiss an editor on failure.
- Confirm irreversible deletion with the item name and consequence. **Stop collection immediately without a confirmation.**
- Area setup distinguishes a draft boundary/required-roadway selection from visited coverage. Require explicit boundary/road/access review before conversion; context paths are not independent targets.
- Show loading, empty, error, unavailable-access and expired-session states. Empty states say what to do next; they do not invent sample private data.
- Collapse card grids to one column on narrow screens. Avoid horizontal scrolling for forms; let labels and names wrap.

### Platform adaptation

| Platform    | Navigation and composition                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public web  | Public homepage, privacy and terms; existing logo and palette. Keep Google branding links accessible without login.                                                       |
| Private web | Vike pages; Mantine controls; sidebar on desktop, collapsible navigation on narrow screens. API permissions remain authoritative.                                         |
| Mobile      | Expo Router native Stack, safe areas and native back behavior. One primary action; no permanent tab bar in the participant flow. Keep Stop visible during an active walk. |

Reuse tokens and meaning across platforms, not DOM components or web navigation on mobile. Read installed Expo skills before changing mobile UI. This guide does not authorize native dependency or architecture changes.

## Map language

Maps describe **roadway alignments visited**, not houses, postboxes, deliveries or participant locations. Context footpaths are not independent coverage targets. Reviewed adjacent paths represent only their graph-bound associated roadway intervals.

### Product map target

| Meaning                           | Appearance            | Required label                                               |
| --------------------------------- | --------------------- | ------------------------------------------------------------ |
| Remaining roadway                 | Amber, solid          | Remaining                                                    |
| Confirmed sections from this walk | Green, solid          | This walk · confirmed locally, unless acknowledged by server |
| Other covered roadway             | Gray, solid           | Shared coverage, with sync status                            |
| Context path                      | Gray, dashed          | Context · not a target                                       |
| Live match (Android)              | Purple, dashed halo    | Live match · not confirmed                                  |
| Selected road segment             | Blue emphasis or halo | Selected; preserve its coverage state in the detail          |

In area setup, draw exclusions as unfilled holes with dashed blue outlines. Preview only eligible roadway spans in amber; excluded spans may appear as context.

Use a contrasting road casing/halo and a text legend. Selection changes inspection, never coverage. Color is not enough: provide road lists, counts or section details. Do not show tentative matches as confirmed coverage.


On the web route planner, highlight the selected route in blue and show other roadway sections in neutral muted text color. Use a text legend and show route names and section assignments in the list. Route assignment does not indicate coverage.

In an Android route walk, fit the map to the selected route before following the location. Show only its coverage sections, using the usual coverage colors and labels. Keep the map key, basemap attribution and Stop available. On active walks, a dashed live-match halo previews the rolling match without changing the underlying coverage color, counts or sharing. The whole-area walk’s “Near …” label is a separate estimate from the latest usable location and reviewed road geometry, not evidence of traversal.

On mobile, a tap highlights the reviewed road segment and opens a dismissible map popover with its name, length and coverage. Use a labeled icon button for the map key and keep attribution in the map, with credit in the key when only the saved geometry is shown. Area cards may use a boundary silhouette without a basemap; it does not show coverage and should not use map-status colors.

OpenFreeMap is the online basemap default. Keep OpenFreeMap, OpenMapTiles and OpenStreetMap attribution and provider disclosure visible. Basemap failure must not block collection, matching or Stop. Label synthetic maps and previews; never present them as real results.

## State and access wording

| State                                 | Copy rule                                                         |
| ------------------------------------- | ----------------------------------------------------------------- |
| Local save succeeded                  | “Saved on this device”                                            |
| Awaiting server acknowledgment        | “Not yet uploaded” or “Sharing pending”; never “Shared”                                 |
| Server accepted coverage              | “Uploaded” or “Shared coverage updated”                                         |
| Network unavailable                   | “Offline”; name the affected action, not a blanket app failure    |
| Collection stopped, final save failed | “Collection stopped. Final save needs a retry.”                   |
| Stop outcome unknown                  | Do not say “Stopped”; show the actual failure and recovery action |
| Missing or interrupted collection     | Require explicit Start; do not silently restart                   |
| Manual web walk record                | “Walk record”; not GPS tracking or shared coverage                |

Only two account levels exist: **admin** and **non-admin**. Creator and Walker badges describe access to the particular map. A person can be both. Do not add a global role switch or imply that map creation upgrades the account. Map creators do not gain access to another person's private walk records; admins are the explicit exception.

## Copy

Use short English. Put the action or consequence first. Prefer “Create map”, “Join as walker”, “Save changes”, “Start walk” and “Stop”. Keep product terms stable.

- Remove repeated explanations of roles and privacy from routine screens. Put help at the relevant action or in a linked notice.
- Keep warnings before deletion, private export or consent. Brevity must not remove a condition or consequence.
- Error: what failed, what remains safe and the next action. No raw provider errors, tokens, identities or coordinates in diagnostics.
- Use “Test recording for this walk” for the unchecked checkbox in the signed-in administrator’s Debugging flow, not the ordinary area screen. Before the checkbox, say to record only your own test walk and that raw GPS stays on the device. Use “Private recordings” for export and deletion after Stop. Never upload recordings automatically.
- No language selector in the current application. Later translations use device/app preferred locales and preserve obligations and warnings.

## Accessibility and review

Design targets: normal text contrast at least 4.5:1; large text and meaningful non-text controls at least 3:1. Verify actual rendered combinations, not palette values in isolation. Target at least 44×44 CSS px for web touch actions and 48×48 logical units for mobile actions; smaller icons can sit inside larger targets.

Before accepting a screen:

- [ ] Existing logo, shared tokens and library icons used.
- [ ] Main action, current state and next step are clear without explanatory paragraphs.
- [ ] Keyboard focus, accessible names, dialog focus/return, screen-reader labels and errors work.
- [ ] Narrow phone, wide desktop, enlarged text and reduced motion checked; no clipped warnings or hidden Stop.
- [ ] States remain understandable without color; map legend matches actual evidence.
- [ ] Loading, empty, failure, offline, access denial and session expiry checked where applicable.
- [ ] Private data clears on sign-out; public notices remain accessible.
- [ ] No real traces, credentials or participant identity in screenshots or committed fixtures.
- [ ] Copy does not claim phone sync, publication, delivery completion or a passed field gate without evidence.

## Adoption status

Public web, private web and the mobile participant screens consume `packages/brand`. Web CSS variables are generated and drift-tested; the private web theme and native adapter consume layout/type tokens. New native actions use 48-unit targets. Not every legacy/public-site layout has been normalized. Participant maps explicitly use product meanings. The atlas remains a mock snapshot. This adoption is not a claim of complete visual/accessibility or field acceptance. See ADR 0007 and `docs/mobile-participant.md` for the implemented flow and its validation limits.

Explicit branded splash-image configuration is deferred: expo-splash-screen 58.0.15 emits an unqualified API-33 style item under minSdk 24 and fails Android lint. Keep the SDK default splash path; do not raise minSdk or suppress lint for this optional cosmetic feature. See the status register for the follow-up.
