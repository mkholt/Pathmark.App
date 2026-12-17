# Pathmark implementation requirements

## Purpose

Record visited **roadway alignments** for volunteer work. Coverage is not a record of individual houses, independently proven postbox visits or delivery completion. Relevant roadways are targets; footway/path/steps/pedestrian/cycleway geometry is matching context, not an independent target. Explicitly reviewed, graph-bound adjacent-path associations may represent only their corresponding roadway intervals.

## Current architecture

- Android participant app: Expo SDK 58, Expo Router native Stack, SDK location/task services and SQLite.
- API: Node 24, Fastify, tRPC and Zod; the router is the sole executable wire contract.
- Web: one unified public/private Vike/React/Mantine application and a separate local geometry-review tool.
- Matching: immutable versioned public graph, conservative rolling HMM, explicit graph/policy/settings identity and confirmed-ID/interval persistence.
- Shared identity and design: maintained assets/tokens in `packages/brand` and the design guide.

Creators can set up supported small-area boundaries, review OSM roadways and convert them to immutable downloadable graph packets. Map assignments are explicit and all matcher identities must agree before collection starts; production-scale import QA remains separate.

## Collection and privacy

Start is explicit from the visible app. Background/screen-closed/locked collection must remain independent of React mounts, map imagery and network availability. Stop is an explicit in-app action, writes a local barrier and unregisters collection without waiting for the server. Recovery reconciles SDK registrations and never silently restarts an interrupted walk.

Normal matching uses transient fixes and persists confirmed roadway IDs/intervals and bounded non-coordinate diagnostics. Android GPS debugging is available to signed-in administrators for their own consenting adult test walks only, with explicit, unchecked per-walk consent. It is separate from the ordinary area workflow. The recorder preserves the allowed fields and callback order, seals on Stop, and keeps recordings on-device until explicitly exported or deleted. Raw GPS must not enter diagnostic uploads, contributions, telemetry or source control.

The basemap default is OpenFreeMap with visible provider/OSM attribution. Its availability must not control collection, matching or Stop. Full offline basemap support is optional.

## Authentication and access

Google ID tokens are verified server-side. Web sign-in uses GIS with nonce/login-CSRF protection and secure Pathmark sessions. Native bearer requests use the same Google web audience. There are only admin/non-admin account levels and independent map-scoped creator/walker capabilities. Creators cannot read other participants' private walks; admins are the explicit exception.

API inputs are strict runtime schemas inferred by TypeScript clients. Invitations are previewed and redeemed in mutation bodies. No raw-location contribution fields or client-supplied privilege claims are accepted.

## Sharing and state

Closed, finalized local walks enter an original-owner outbox with only identity, times and confirmed required-roadway IDs. They remain Sharing pending until the server receipt is durably saved. Submissions are map/graph/policy scoped and idempotent. Accepted claims are not server proof of GPS traversal. Selection and tentative hypotheses never become confirmed coverage by themselves.

Sign-out clears private account views/caches without silently deleting pending work or stopping collection. A different login cannot list or submit another account's pending local contributions.

## Acceptance and remaining work

Software checks cover contracts, authentication/access, lifecycle, matching, negative/context examples and UI workflows. They do not pass real Google, phone layout/accessibility, locked-screen field reliability, Family Link, PMTiles or production-signing gates.

Production needs reviewed database migrations/storage, account/access lifecycle, contribution withdrawal, audit/retention, deployment/privacy hardening and compatible-client rollout. Use [current status and validation gaps](../docs/status.md), current setup and decision documents, not archived handoffs or a parallel wire schema.

Android identity is `dk.pathmark.app` with `pathmark` deep links and maintained Pathmark launcher assets. This is a new installation namespace; no silent old-package data migration or signing-key rotation is permitted.
