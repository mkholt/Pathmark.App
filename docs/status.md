# Pathmark status and remaining validation

This register separates implemented software from deployment and field acceptance. Passing automated checks does not validate live sign-in, device behavior, road-matching accuracy, or release operations.

## Layout update

- [Layout plan and reference mock](design/layout-plan.md): web opens on Maps, with map detail,
  reporting, and management separated. Setup and coverage review keep road stretches beside the
  map on desktop and stack them on narrow screens. The mobile web header keeps the access badge
  and **Sign out** on the same row as the navigation toggle, using the roadmark alone on the
  narrowest screens.
- The Android home screen is titled **Pathmark** and lists only areas with reviewed maps.
  Area detail keeps the selected area’s name. Map creation, editing, and drafts stay on the web.
  Whole-area walks follow the walker until map interaction; route walks start fitted to their route. The recenter icon starts or resumes follow. It uses a local-only position marker and a display-only road estimate, neither of which
  changes matching or sharing. Stop remains in the common shell and does not require a connection.
  Verify camera centering, GPS road-name accuracy, map gestures, and safe-area Stop on a signed APK.

## Current implementation

- The public homepage explains planning, walking and sharing coverage, with Android setup as
  the main action. Privacy and safe-use details stay on the linked policy pages.
- The public privacy policy now leads with tracking, what is shared, and how to stop. The public
  Use & limitations page focuses on safe use, road coverage and closed-beta limits. Before
  publication, confirm the operator and contact, actual hosting providers, regions and logging,
  and retention and deletion procedures for server records and backups.

- Reviewed map details list contributing walks for the displayed coverage. Walkers see their
  own contributing walks; admins can see other walkers’ contributions. Undone walks do not count
  or appear here. Hiding a walk removes it from the viewer’s list without changing shared coverage.
  Selecting a walk highlights its confirmed roadway sections. Manual coverage still counts toward
  the map total but is not a walk.

- Reviewed web maps support route planning: creators and admins can preview a length-balanced split
  or manually assign and name routes; walkers can view the saved plan. Every required roadway
  section belongs to exactly one route in a saved plan. Plans are stored separately from coverage,
  keyed by map and immutable graph version, and are not carried over to a new graph. Returning to
  an earlier graph restores its plan. Auto split groups nearby sections but does not guarantee a
  continuous walk. On Android, walkers can start a route walk or walk the whole area. Route walks
  fit the selected sections, hide the rest of the coverage overlay, and only count and share
  confirmed sections in the selection captured at Start. Matching still uses the full reviewed
  graph, so nearby roads remain context. The selected route is cached offline and its name and
  section IDs are stored in the existing local walk binding; older rows remain whole-area walks.
  Native route selection, camera behavior and offline Stop still need a device smoke test.

- Compiled server: site origin, operator name, public contact and OSM region are host settings, not
  build inputs. The installer and updater require a valid region and carry forward saved values.
  Routine updates reuse the SQLite database without creating or rotating backups. The updater can
  refresh itself from the trusted GitHub repository without deploying a release.
  Systemd setup enables the nightly refresh timer by default. The server renders public pages, sitemap and Android setup at startup.

- Android: Expo SDK 58, Router native Stack, SDK location/task services, SQLite, explicit Start and offline local Stop.
  Stop can persist the lifecycle barrier without loading a map and reports registration and local save separately.
- Identity: `dk.pathmark.app`, `pathmark` deep links and the maintained Pathmark roadmark launcher/adaptive/themed icons.
- Android setup: the deployed homepage displays a QR code and manual server address. The app confirms
  and saves the address before Google sign-in; APK builds no longer require it. Pending walks are scoped
  to server and account without adopting unbound legacy records. Real Android camera-to-browser-to-app
  handoff, address persistence across restart and live sign-in remain to be verified on a signed build.
- Android sign-in: the standalone Google compatibility test was removed after the normal sign-in
  flow was confirmed by the user. This does not close the broader AUTH-01 release checks.
- Android sign-out warns before ending an active walk. It uses the offline Stop service before
  clearing the account and leaves the user signed in if Stop fails. Pending walks keep their
  original account binding. Verify cancel, offline sign-out and Stop recovery on a signed APK.
- Android sign-in diagnostics: the sign-in screen exposes a copyable, in-memory report of the latest
  interactive attempt, separating Google setup/token acquisition, API transport/verification, and
  local saves. It shows whether the app has an active session, offers **Open Areas** when signed
  in, and reports if a later server rejection or Google account/token failure clears that session.
  It does not include identities, tokens, server addresses or raw errors. Verify the screen,
  navigation, and reported stages on a signed APK under AUTH-01. The app stores the account and
  callable tRPC client in one state object so React does not mistake the client for a state updater.
- Android private recordings: the Areas footer and the recordings screen account for the bottom
  system bar. Verify access with gesture and three-button navigation under UX-01.
- Android area and walk review: area cards use cached, normalized boundary silhouettes in the list
  response, with no per-card tile or map-bundle requests. Opening an area saves its preview for offline
  use. **Check for map and coverage updates** rechecks access and shared coverage and downloads a map
  only if the area’s current version is not cached. The account screen shows the signed-in email.
- Android roadway inspection: taps query visible reviewed geometry and highlight its graph edge, not
  the whole OSM way. The map popover shows road name, length, and coverage; the map key opens in a
  native modal. Online attribution stays in the map; the local fallback keeps its source credit in
  the key. Verify rendering, taps, Android Back, TalkBack and large text on a signed APK under UX-01.
  December 19, 2026: Android bundle export passed; native lint and device checks were not completed
  in this Linux workspace, which lacks the Android toolchain.
- Matching: conservative rolling HMM on immutable graph/policy/settings identities; confirmed roadway
  intervals/IDs only are saved. Active Android walks show the volatile live match as a dashed halo
  before its sections qualify for confirmed coverage. Analysis cadence and the confirmation lag are unchanged.
  The whole-area road label allows a small sidewalk offset, distinguishes an unnamed road from an
  uncertain result, and does not change what is matched or credited. Verify the halo, lag and labels on a signed APK.
- Sharing: finalized walks on the device open for review before an explicit upload. They use the
  original graph and confirmed IDs only, and can be discarded while pending, even offline, by the
  original account on the original server. Discard removes the saved outbox entry, not already
  uploaded coverage, the tracking lifecycle, or separately opted-in private GPS recordings. Server
  receipts remain durable; there is no raw GPS endpoint. No persisted identifiers have changed.
  Web and Android uploaded history can hide or unhide a receipt per signed-in account without changing
  coverage. The owner with current walker access or an admin can undo a receipt’s contribution after
  confirmation; overlaps with other walks or manual coverage stay covered. Undo retains the receipt and
  prevents identical upload retries from restoring coverage. Authorized re-add restores the original
  version-bound contribution. The confirmation says whether it counts on the current map, and web
  uploaded history shows the walk’s map version ID. Permanently deleting an undone walk removes the
  receipt and visibility state; only account-scoped digests remain to block stale uploads and let Android identify explicit
  remote deletions. The app removes its local saved copy after deletion or on the next online saved
  detail check. Separate private recordings are unaffected. Android uploaded history requires a
  connection; pending walks still appear offline. No existing records or identifiers are migrated.
  Android bundle export passed on December 23, 2026. Native lint and signed-APK checks of
  management actions remain outstanding.
  Verify review and discard offline, then successful and rejected uploads on a signed APK under SHARE-01.
- Web GPX reporting: Maps can match timestamped GPX tracks in the browser and share confirmed roadway IDs
  after explicit review. Files and raw coordinates are not sent to the backend. This does not establish field accuracy.
- Manual coverage: walkers and admins can search by road name and select required roadway sections in the browser Maps workspace. Road search uses names saved with the reviewed map. Maps without saved road names still support map and section-list selection.
  Manual entries contribute to shared coverage for the selected map version and can be removed separately from GPS receipts.
- Web map management: map creators and admins can export shared covered section IDs, lengths and roadway geometry as JSON,
  grouped by graph version, without GPS recordings or contributor details. Deleting a map removes all its
  shared coverage, drafts, version assignments, invitations and access. It does not delete private walk
  records; a hidden map label is retained until the last such record is removed. Immutable graph packages remain in the store.
- Repeat coverage: active area walks warn about fully marked areas or confirmed overlap with shared
  roadway sections saved at Start. One on-device Android alert per walk is on by default; walkers can
  mute it for one walk or for all walks on this device. Native delivery, including while locked,
  remains to be verified under COL-01.
- The Android Debugging menu lets signed-in administrators opt into raw recording for their own
  consenting adult test walks. The opt-in notice focuses on recording your own walk and keeping
  raw GPS on the device. The ordinary area screen does not offer capture. Sealed recordings can
  be exported or deleted.
- Backend/web: Node 24/Fastify/tRPC/Zod, Google verification/GIS login-CSRF, admin-granted closed-beta sign-in, map-scoped access and one unified web build. The compiled server and systemd installer support Node 24 and 26; workspace builds still use Node 24.
- Area setup on web supports exclusions inside the outer boundary. Validation limits total vertices,
  not the number of exclusions. Excluded roadway spans may remain matching context, not coverage targets. Web
  GeoJSON import also accepts inner rings. Earlier map versions are unchanged; use the updated app to open a new
  map with exclusions. The web editor shows drawing modes and the active outline above the map,
  reveals point actions on selection, and supports undo for in-session boundary edits. After import, the web
  review groups eligible stretches by road name and filters the list by name. Groups start collapsed and can
  be toggled as a whole or expanded to review individual stretches. “Set up area” opens and focuses the saved
  draft, or the reviewed boundary when no current draft exists. Boundary fill and exclusion outlines load
  without waiting for basemap tiles or icons and remain visible in outline-only mode. Changes to reviewed
  geometry require a fresh road import and review.
- API stderr has redacted JSON events for area import, publication and unexpected HTTP failures,
  plus one-minute counts of routine publication, coverage, sign-in and rate-limit rejections.
  A server-only registry controls diagnostic codes and generates the operator reference. Automatic
  road imports query a local spatial index for an operator-selected region with a 48-hour freshness limit. The optional
  managed nightly job streams the snapshot through a disk-backed node lookup and indexes highway
  geometry before publishing it. No live road-data endpoint is used. The full index build
  and import on the target host still need a smoke test and timing measurements.
- Builds: local native builds or GitHub Releases for the server archive and signed APK; no EAS dependency.
  Both workflows remain manual and use their own run numbers in release tags and titles.
  The updater uses only run-number releases, selects `latest` by publication time and verifies
  the checksum before staging.
  The server archive carries public production settings and provides one-time host setup for the
  database path. Private runtime settings stay off artifacts.

The single-instance SQLite server is the current implementation, not an unimplemented placeholder. Moving to
PostgreSQL/PostGIS or another multi-instance store requires a separately scoped decision and migration plan.
A native spike explored collection and Stop behavior; the maintained app uses Expo SDK services and a TypeScript Stop service instead. See the [architecture decisions](decisions/) for rationale.

## Verification

- The **Expo dependency monitor** checks the default branch daily (scheduled for 08:23 UTC) and
  can also be run manually from Actions. It runs the same online dependency check as the APK build
  without building or signing an APK. A failure shows either the versions Expo wants or an error
  reaching its metadata; the job does not update dependencies. For failure alerts on scheduled runs,
  enable failed-run notifications in GitHub Actions on the account that creates the workflow or
  last changed its cron schedule.

- December 23, 2026: The GitHub APK build stopped before Gradle because `expo install --check`
  expected six newer SDK 58 patch versions. The mobile app pins those versions and the lockfile
  is updated. A frozen install, `pnpm check`, the offline Expo dependency check, Android prebuild,
  and Android bundle export passed. Online Expo validation and two Expo Doctor checks could not
  complete because their metadata endpoints returned unusable responses. The Windows Gradle wrapper
  could not run in this Linux workspace; native lint and signed assembly remain unverified.

- December 19, 2026: The roadway tap change passed `pnpm check`, the offline Expo dependency
  check, and Android bundle export. Android lint was blocked by the local toolchain. The reported
  crash has not been reproduced here and still needs a signed APK retest.

- December 19, 2026: Reproduced the sign-in handoff bug with the real callable tRPC client and
  React state. The fix, session-loss reporting, and the private recordings inset changes passed
  `pnpm check`, the offline Expo dependency check, and Android bundle export. The handoff, fresh
  navigation, and system-bar layout still need a signed APK check. Native lint could not run
  without Java in this environment.

- December 18, 2026: Sign-in diagnostics passed `pnpm check`, the offline Expo dependency
  check, Android prebuild, and Android bundle export. Online Expo metadata checks did not complete;
  generated Android lint needs a Java/Android toolchain. The report still needs a signed APK test.

- December 17, 2026: The GitHub Android artifact job stopped at `expo install --check`, before Gradle.
  The mobile app now pins the four SDK 58 patch versions requested by that check. A frozen install,
  `pnpm check`, the offline Expo dependency check, Android prebuild, and Android bundle export passed
  locally. Online Expo validation, Gradle lint, and signed assembly still need a hosted run.

Run `pnpm check` for lint, formatting, domain and API tests, and typechecks. Run `pnpm web:test` for browser workflows. Expo dependency checks, Expo Doctor, generated Android lint, and signed assembly cover build health. Record clean release and physical-device results separately. In particular, good agreement between rolling and offline matching on one recording does not establish field accuracy.

## Remaining questions and validations

| ID       | Scope / current state                                                                                                            | Evidence required to close it                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AND-01   | New package, task/storage and launcher identity: source configured; physical install not yet verified.                           | Install the signed `dk.pathmark.app` APK; verify version/certificate, launcher appearance under round/square/themed masks, deep links, all requested permissions and no old custom runtime. Do not uninstall/clear the historical app merely to make installation work.                                                                                                                               |
| AUTH-01  | Live Google sign-in on native/web, including the new Android package registration, remains unverified here.                      | Register `dk.pathmark.app` + the selected signing certificate and exact web origin, exercise sign-in/logout/rejected/expired tokens on deployed HTTPS and target phones. Browser provider stubs are not live Google evidence. Retest the GIS popup change in Edge and Firefox on deployed HTTPS.                                                                                                      |
| COL-01   | Screen-closed/locked collection, SDK restoration, OEM/process-loss and battery behavior need current-package device evidence.    | Independent phone-locked/offline tests; verify callbacks and battery cost, explicit in-app Stop/provider unregistration, frozen post-Stop counts, final-tail complete/lost/abstained/retry states, and explicit Start after interruption. SDK registration is not proof of service liveness.                                                                                                          |
| MATCH-01 | Roadway accuracy/useful recall and finite-lag confidence remain model-relative.                                                  | Held-out adult raw-phone recordings with independent visited/unvisited ground truth; stationary jitter, parallel road/path, adjacent-path positives, transverse crossings, junction/terminal and sampling-gap negatives. Quantify false markings and missing traversal, including sparse/correlated cadence and full-walk-versus-rolling discrepancies. Never tune solely to maximize covered counts. |
| SHARE-01 | Field offline/outbox/original-owner and revoked-access behavior needs end-to-end phone/server confirmation.                      | Disconnect/restart/re-login, final-save failure, original-owner isolation, explicit retries, idempotent receipts and denied/revoked map access; ensure Stop never waits for sharing.                                                                                                                                                                                                                  |
| RAW-01   | Private debug capture, export, and deletion need device verification.                                     | Verify unchecked per-walk consent, locked-screen callback capture, Stop sealing, private JSONL export/read-back, interrupted-write recovery, and deletion. Only the consenting adult tester’s own walk is in scope.                                                        |
| SUP-01   | Family Link / supervised-device compatibility remains unvalidated.                                                               | Parent-approved identity/permissions and locked-screen/Stop checks on the intended supervised devices. Adult raw-recording consent does not authorize child capture.                                                                                                                                                                                                                                  |
| OPS-01   | Hosted GitHub release publishing, installation and service operations remain unverified here.                                         | Run protected distribution with configured variables/secrets; download/checksum/extract/install; real HTTPS proxy, backup/restore and restart/persistence tests. Validate upgrade compatibility before rollback across schema changes.                                                                                                                                                                |
| SEC-01   | Signing lifecycle and operational secrets need an owner/recovery procedure.                                                      | Choose preserved versus separately created key, secure backup/restore, least-privilege GitHub environment, verify certificate, record current-package distribution and revocation/incident plan. Keep signing material and credential logs out of source exports. |
| DATA-01  | Closed-beta grants are implemented; broader account lifecycle (including revocation UI), withdrawal, audit/retention and storage migration remain open. | Agree who may enroll/create maps and the supported retention/deletion/admin requirements, implement/test migrations and withdrawal/backup policies, privacy/operational review. Do not infer these from prototype SQL tests.                                                                                                                                                                          |
| UX-01    | Real-device layout/accessibility and operator/legal notices need review.                                                         | Target-device font scaling, TalkBack/contrast/navigation, clear Stop/final-save status, actual public operator/contact/retention/provider notices and live Google branding review.                                                                                                                                                                                                                    |

## Optional / not required by current scope

- Explicit branded splash-image options in `expo-splash-screen` 58.0.15 currently emit `android:windowSplashScreenBehavior` (API 33) into unqualified `values/styles.xml`, failing NewApi lint at minSdk 24. The build reproduced this before APK assembly. The app uses the SDK default splash path, with the Pathmark launcher/adaptive/themed icons and shared-ink theme intact. Revisit when a compatible SDK config fix exists; do not raise minSdk, hand-edit generated output or suppress lint merely for the optional splash customization.

- Full offline basemap / PMTiles and a native-MVT delivery pipeline are optional enhancements, not blockers for
  collection/matching. OpenFreeMap online is the selected default with attribution; the reviewed GeoJSON overlay
  is not proof of native-MVT acceptance.
- No notification action Stop, JavaScript-independent Stop, automatic boot-time Start or runtime-ID cancellation.
  Do not remove RECEIVE_BOOT_COMPLETED: it is an Expo persisted-job prerequisite, not product auto-start permission.
- No houses/mailbox/delivery-completion tracking. Only explicitly reviewed graph-bound adjacent-path intervals may
  represent their corresponding roadway alignment; nearby paths do not mark every road.
- No store submission, iOS implementation, automatic telemetry or EAS build requirement has been introduced.

## How to maintain status

Record date, source revision, package/version/certificate, test method and outcome without raw coordinates, tokens or
account identity. Link bounded evidence and mark the specific row, not a generic milestone. Keep unresolved/failed
observations visible. Keep detailed field records and build identifiers private. Update this document with the non-identifying outcome and remaining validation gaps.
