# Pathmark layout proposal

This records the design reviewed before implementation. The [clickable mock source](layout-lab/) covers Android and the private web workspace with synthetic data. Public pages and the developer review app are out of scope. See the [status register](../status.md) for implementation and validation.

## Decisions from the first review

- Android is for joining areas, viewing reviewed maps, collecting and sharing. Create maps, edit boundaries and review roadways in the web workspace only. Drafts are visible only on the web. Android lists an area only if it has an assigned reviewed map and the user has access. An unfinished revision does not hide an existing reviewed map, and a reviewed map can appear before it is downloaded.
- The map fills the Android Area and Active walk screens. Active walk starts zoomed in and follows the walker. Map interaction pauses camera follow without pausing the walk or marker; an icon-only recenter button resumes follow. The status beside Stop shows the detected road name, or a clear fallback if there is no usable fix or road match. Location and detected-road display are local UI only and do not mark coverage. There is no separate Collecting chip on the active map. The **Map key** opens only when needed and does not change camera follow. Keep errors and warnings readable and **Stop** fixed outside the map, including offline and when the key is open.

## What makes the current layout hard to follow

| Today                                                                                                                                                                                 | Proposed change                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Android Areas leads with Create, Join and “Account and walk records,” then gives every area card its own Open button. Private recordings have a fixed footer even in the normal flow. | Put the area list first. Make the rows themselves open their areas. Keep only Join on Android; create maps on the web. Put Walks directly on Areas and Account in the Stack header. Put recordings under Debugging, with a device-support path after sign-out.                                                                             |
| An Android area mixes the map, alert preferences, tracking, setup, saved walks and refresh. The active-walk screen and global safety panel both explain collection state.             | Give Area detail one next action based on access and map readiness. Take Start directly into a map-first Active walk view. Keep the map clear of redundant status labels and move the legend into an on-demand map key. Use a shared Stop control that fits both the active screen and a compact bar elsewhere. Move saved walks to Walks. |
| After Stop, local progress, final save, and sharing can appear together with earlier saved walks.                                                                                     | Show a summary for the walk just stopped. Separate collection outcome, final save, and sharing. Keep unfinished sharing in Walks.                                                                                                                                                                                                          |
| The web Overview adds a click before Maps. Each Maps card combines reporting, editing, invitations, export, and deletion.                                                             | Open Maps by default. Give each map a detail view with coverage and one reporting entry point. Move creator/admin actions under Manage map. Keep the Overview mock as an alternative.                                                                                                                                                      |
| The web boundary editor and roadway review are part of the same long setup surface.                                                                                                   | Give setup three stages: Boundary, Required roadways, Review and save. Keep drawing tools and optional imports at the relevant stage; keep the saved draft when moving between stages.                                                                                                                                                     |

Audit anchors: Android `apps/mobile/app/` and `apps/mobile/src/components/collection-safety.tsx`; web `apps/web/pages/app/{index,maps,walks,settings}/+Page.tsx` and `apps/web/src/area-setup.tsx`. These observations are from the source and existing atlas, not field testing.

## View plan

| Platform / view                 | Job and default action                                                | States or branches to preserve                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android · Connect and sign in   | Confirm the exact HTTPS server, then use Google sign-in               | Connecting, expired session, selectable redacted diagnostics, signed-out device support; do not hide local Stop behind sign-in                                                                                                        |
| Android · Areas                 | Select an area. When empty, Join an area                              | Loading, empty, error/retry, stale cached list; only areas with assigned reviewed maps                                                                                                                                                |
| Android · Join an area          | Review an invitation, then Join as walker                             | Invalid, expired and already-used invitation outcomes                                                                                                                                                                                 |
| Android · Area detail           | Start walk when a reviewed map is downloaded and access allows        | Download, stale saved coverage, access denied, creator joining as walker, precise-location recovery; phone alert settings in a disclosure, retaining per-walk and device defaults                                                     |
| Android · Active walk           | See the map and confirmed local progress; Stop immediately            | Offline and basemap failure independent of collection; shared-coverage warning, starting/stopping, unknown Stop with retry, interruption with explicit new Start; Stop remains available outside the active screen and after sign-out |
| Android · Walk summary          | Confirm what stopped and saved; explicitly Share coverage             | Retry final save separately; never claim local save on failure or sharing before receipt; preserve pending payload on offline or failed share                                                                                         |
| Android · Walks                 | Reopen a pending or shared local walk; view manual records separately | Empty, signed-out restrictions and original server/account ownership; no automatic submission                                                                                                                                         |
| Android · Account and Debugging | Find connection settings, sign-out, privacy and support               | Admin-only raw capture, unchecked opt-in for each consenting adult test walk; sealed recordings stay device-local and remain reachable from signed-out device support for explicit export/deletion                                    |
| Web · Maps                      | Open a specific map; Create map is the one filled list action         | Loading, empty, denied, Join by invitation; no per-card toolbars                                                                                                                                                                      |
| Web · Map detail                | Inspect roadway coverage or Report coverage                           | Map-scoped access; no report action for unauthorized users or drafts; section list remains readable without relying on map colors                                                                                                     |
| Web · Report coverage           | Choose manual roadway selection or local GPX, review, then share      | Empty/no matches, failed reports, explicit review, separate removal of manual entries; no raw GPX upload                                                                                                                              |
| Web · Manage map                | Set up map, edit details, invite a walker, export or delete           | Creator/admin only, destructive confirmation names the map and consequences; private walk records survive map deletion                                                                                                                |
| Web · Setup                     | Boundary → Required roadways → Review and save                        | Keep exclusions, saved drafts, road filtering/group selection, review of access and fresh import after geometry edits; web keeps file imports, drawing undo and outline-only fallback                                                 |
| Web · Walk records and Settings | Manage manual records; keep account/admin access separate             | No GPS or shared coverage from manual records. Non-admin/admin is the only global distinction; Creator and Walker remain map-specific                                                                                                 |

Use the existing map semantics, branding and tokens. The mock map is a diagram, not a basemap; implementation must keep visible OpenFreeMap/OpenMapTiles/OpenStreetMap attribution when using the online basemap. Coverage means visited roadway alignments, not delivery completion.

## What to decide before implementation

1. **Phone home:** start with the area list and a quiet Join action, or keep a visible Join button for frequent onboarding?
2. **Android map key:** start collapsed (recommended) or open by default? Neither option moves Start or Stop.
3. **Web landing:** go directly to Maps, or keep Overview as a separate stop?

On desktop, show the map on the left and the road stretches on the right during selection and review. Stack the road stretches below the map on narrow screens. Manual coverage also shows a map during selection and review; GPX shows the matched roadways at review, after processing.

The mock has switches for these choices and a screen-scenario picker for edge cases. Notes and choices can be copied or downloaded as text. The prototype simulates the navigation and layout, not editing geometry, verifying access, using accounts or handling GPS/files. Its view menu can open screens directly for review, regardless of what an actual account could access.

## Implementation order after review

1. **Android shell and walk flow:** reorganize views around the existing tracking and sharing services. Remove Android map creation and editing entry points and exclude draft-only areas from lists and direct entry without deleting drafts or changing identifiers. Verify that Back, account/session changes, offline mode and large text do not hide or duplicate Stop. Keep native Stack titles, safe areas and SDK 58.
2. **Private web workspace:** split the Maps list, map detail, reporting, and management. Reuse existing tRPC contracts and map-scoped permissions. Keep existing GPS/GPX privacy and manual record behavior.
3. **Setup and secondary flows:** stage the boundary and roadway review on the web, then refine onboarding, account/support, empty and recovery states. Test all relocated actions before removing the old entry points.
4. **Validation:** run repository checks and browser workflows; check signed native builds for safe areas, large text, permissions and active-walk recovery. Layout review does not satisfy the existing locked-screen or field gates.

## Build the mock locally

```sh
pnpm install --frozen-lockfile
node docs/design/layout-lab/build.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory artifacts/design/layout-lab
```

Open the static site on port 4173. The build copies existing brand assets and bundles the workspace’s Lucide icons. It does not use a backend or live map tiles.
