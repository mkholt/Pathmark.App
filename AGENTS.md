# Pathmark engineering guidance

## Shared design

- Read `docs/design/design-guide.md` before changing UI, branding or user-facing copy on any platform.
- Reuse `packages/brand` assets/tokens and maintained icon libraries. Keep map-state meanings distinct from diagnostic colors; update the guide and tokens together for shared changes.

## Shared API contract

- The TypeScript backend exposes tRPC procedures with Zod runtime schemas. Frontend calls/types must be inferred from `apps/api/src/router.ts`; do not add duplicated DTOs or handwritten URL-based clients.
- Import server contracts with `import type` only in browser code. Preserve server-side Google authentication, secure sessions, CSRF/exact-origin checks and map-scoped permissions.
- Run both API/frontend typechecks, API integration tests and browser workflow tests after contract changes. See ADR 0006.

## Expo mobile work

- Read the applicable installed Expo skills before changing mobile architecture/UI. In this environment they are provided by the curated Expo plugin; locate the current installed version rather than assuming a cache hash.
- Use Expo Router file-based routes and native Stack layouts. Keep services, task definitions, hooks and types outside the app route directory. Use aliases in Expo-bound code; pure domain modules used by Node tests may keep explicit relative .ts imports.
- Prefer maintained Expo SDK APIs. Minimize handwritten native runtime code; add it only for a measured requirement the SDK cannot satisfy and document the evidence first.
- Collection while the app screen is closed/phone locked is a strict requirement. Stop is an explicit in-app action, persists locally and unregisters collection without network access. Notification Stop and JavaScript-independent Stop are not requirements.
- Define background tasks at module scope before the Router entry. Never make background collection depend on a mounted React component. Keep the Stop operation in a service callable from the UI.
- SDK native components are unavoidable for MapLibre/Google/background location. Expo Go is not a valid test for native modules it does not include; use a local native/development build or the configured GitHub APK workflow, not unrequested EAS work.
- Preserve existing signing keys unless the user explicitly chooses a separate key; builds must never generate or rotate one automatically; do not put signing material, tokens, account identity, raw traces or coordinates in Git/logs. Location data may exist transiently on-device for processing but not in diagnostic persistence/uploads.
- Use the installed Expo skills' safe-area, Stack-title, selectable diagnostics and dependency-validation conventions. Keep SDK 58 until a separately agreed migration.
- Run pnpm check and Expo dependency checks; use pnpm android:lint for the generated SDK-based Android project. Do not hand-edit generated Android output.

## History and status

- Keep `docs/status.md` current. Preserve persisted identifiers and document any intentional migration.
- Field reliability, supervised-device compatibility, PMTiles, and production signing require their own evidence.
- Use [the snapshot checklist](docs/snapshot-export.md) before exporting source. Do not commit real test routes, field reports, account details, or deployment identifiers.

## Windows native dependency layout

- The workspace uses pnpm nodeLinker: hoisted to keep SDK native object paths short. Do not reintroduce stale app node_modules junctions from the earlier isolated layout.
- Keep SDK dependency versions chosen by expo install/check pinned. Use Expo Doctor before treating the build configuration as validated.

## Product scope and collection policy

- App text is English only; no language selector. Later use a translation library with device/app preferred locales, not a custom selector by default.
- No automatic boot-time tracking or JS-runtime-ID cancellation. Reconcile missing/orphaned SDK registrations when the app is opened; preserve legitimately active walks and require explicit Start after an interruption.

- Keep android.permission.RECEIVE_BOOT_COMPLETED declared: Expo TaskManager persisted JobScheduler work requires it even during an explicitly started walk. Do not block SDK prerequisite permissions to enforce product restart policy; test SDK restoration separately.

- Current basemap default is OpenFreeMap online (ADR 0004). Full offline basemap is optional. Keep visible OFM/OpenMapTiles/OSM attribution and provider disclosure; collection/matching must remain independent of map network availability. The initial native overlay is reviewed bundled GeoJSON, not matched coverage or a passed native-MVT gate.

## Private GPS diagnostics

The Android Debugging menu may offer raw GPS capture to signed-in administrators for a consenting adult’s own test walk only. Require an unchecked per-walk opt-in. Do not offer capture in the ordinary walk flow or use it for children, other participants, or production collection. Record only the allowed location fields and callback order, seal on Stop, and keep recordings device-local and separate from diagnostics. Allow explicit export and deletion; never log or upload raw locations. Normal matching keeps fixes transient and persists confirmed IDs or intervals only.

## Roadway coverage

Coverage represents traversal of relevant roadway alignments, not individual houses, postbox visits, or delivery completion. Paths can be matching context but are never independent coverage targets. Use explicit, versioned, graph-bound associations to map a reviewed adjacent path to only its corresponding roadway interval. Keep physical route evidence separate from coverage relevance. Do not infer coverage from proximity, shortcuts, or crossings; keep regression cases for nearby road sections that were not followed.
