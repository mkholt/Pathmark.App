# ADR 0007 — Native participant flow and confirmed-only sharing

Date: 29 November 2026. Status: implemented; native/field acceptance is tracked in [current status](../status.md).

## Decision

Use the Draft 03 mobile screen atlas as the participant navigation/reference: Areas → invitation review or create → area map → explicit Start → active walk → local save → sharing. Account, manual records and personal test-recording diagnostics are separate native Stack routes. There is no permanent tab bar.

The mobile client uses the actual `apps/api/src/router.ts` through type-only imports and the standard tRPC HTTP link. Google native SDK credentials remain SDK-owned; each request carries a Google ID token verified by the backend. No account token is written to application storage, URLs, reports or telemetry. Browser sessions retain their Secure/HttpOnly cookie, exact-origin and CSRF checks. Browser-origin bearer reads and writes are rejected. A bearer logout cannot revoke a separate cookie session.

## Reviewed graph registry

Creators set up supported small-area boundaries, review roadways and publish immutable graph/overlay/policy packets. Mobile validates and caches those packets offline and binds the selected version to each walk. Prior versions remain available for queued sharing while access remains valid. See `docs/map-areas.md` for provider limits and setup.

## Local collection and save

The existing module-scope Expo task, rolling matcher, durable Stop barrier, graph IDs and adjacent-path relevance policy are preserved. Area/account bindings are stored separately from normal matching diagnostics. Routine area collection cannot enable raw GPS recording. The standalone test walk is not shipped. The Android Debugging menu allows a signed-in administrator to opt into raw recording for their own consenting adult test walk. Recordings can be exported or deleted after Stop and are never part of sharing.

The root layout reconciles SDK registration on open. It preserves a legitimately running walk and never starts an interrupted one automatically. A persistent action strip keeps Stop available across routes, even without login/network/map imagery. Stop unregisters locally without waiting for tRPC. Final-tail failure is not presented as a completed final save.

A finalized, sealed checkpoint becomes an immutable local sharing payload containing only map/graph/policy/settings identity, local walk ID, start/stop times and confirmed required roadway IDs. Tentative IDs, raw fixes, coordinates, account/provider tokens and context-only road geometry are not sharing fields. Starting another walk cannot overwrite a mapped walk awaiting outbox persistence/finalization.

## Server acknowledgment

`submitCoverage` validates strict Zod inputs, current map-scoped walker/admin access, registry assignment, all identity fingerprints and known required IDs. Unknown/context IDs, duplicates and extra fields are rejected. `(account, local walk ID)` is the idempotency key. Identical retries return the original receipt; changed data is rejected. The union is isolated by map and graph fingerprint. Shared maps do not reveal another participant's private walk history; admins retain their explicit exception.

The client says “Sharing pending” until the server receipt is durably stored. A failure saving the receipt can safely retry the same payload. Sharing is an explicit action on the saved-walk screen, not a background raw-GPS upload. Local Stop never depends on sharing.

`setCoverageWalkHidden` saves a per-viewer preference and does not change the map.
`listCoverageWalks` reports visibility and undo state to the viewer. The receipt owner with current
walker access or an admin may call `undoCoverageWalk`. Coverage unions exclude undone
receipts but retain overlaps from any other valid source. The receipt and idempotency key are retained,
so retrying the original upload cannot restore withdrawn coverage. `restoreCoverageWalk` explicitly
re-adds the original contribution while that graph version is still assigned and the caller has
walker access or is an admin. Walk history reports the original map version ID and whether the
current roadway graph would include the restored contribution, even if its version ID differs.
`deleteUndoneCoverageWalk` deletes the receipt and visibility state
only while coverage is undone. It retains only account-scoped digests of the submission key and
receipt ID, to block stale retries and let the owner’s app recognize deletion. These SQLite tables
are additive; existing receipt and graph IDs are unchanged. Android clears its local walk copy on
successful deletion or when its saved detail next checks an explicitly deleted receipt online.
Separate private GPS recordings are unaffected.

This is an accepted-claim coverage ledger, not server proof of GPS traversal, postbox visits or delivery completion. PostgreSQL/PostGIS, production migrations/audits, broader account-level withdrawal/lifecycle, abuse review and retention policy remain separate production work.

## Offline and account boundaries

A separate device SQLite database caches previously fetched area access/coverage and a last server-verified profile. Offline restoration requires the native SDK's same saved account; no token is persisted by the app. Offline pages label last-checked access/coverage. Explicit server authentication/access failures must not fall back to an offline cache. Every network operation remains server-authorized.

Explicit Android sign-out warns that it will stop any active walk. After confirmation, the app
uses the same offline Stop service as the walk screen before clearing the account. If Stop cannot
be confirmed or saved, the app leaves the account signed in and offers recovery. Once Stop succeeds,
sign-out clears the profile, area caches and private API views and attempts Google cleanup
independently. Pending walks retain their original account binding. Private test recordings are
sealed on Stop, stay on the device, and can be explicitly exported or deleted.

## Design and validation

Framework-independent colors, map meanings, typography, spacing, radii and touch targets live in `packages/brand`. Native styles consume the tokens directly; web CSS is generated by `pnpm brand:css` and checked for drift. Product maps use the atlas meanings, with dashed context and a blue selection halo that preserves the underlying coverage color. The separate diagnostic map retains its original reviewed/confirmed/tentative colors in an explicitly named token namespace.

Use `pnpm check`, API integration and browser workflow tests, Expo dependency checks/Doctor, Android CNG lint and a native bundle/build for software verification. These are not evidence of locked-phone field behavior, Family Link, PMTiles, real Google login or production signing acceptance.
