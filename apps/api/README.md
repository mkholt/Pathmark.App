# Pathmark TypeScript API

Fastify + tRPC + Zod on Node 24. The frontend imports the router **type**, not backend runtime code. There are no generated DTOs or clients to keep in sync.

## Run locally

From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm api:dev
# Second terminal:
pnpm web:dev
```

Open `https://localhost:5174`. Vite terminates local HTTPS and proxies `/api` to Fastify at `http://127.0.0.1:7240`. The browser session stays Secure/HttpOnly; the backend listener is loopback-only by default. Do not expose either development server publicly.

Copy `.env.example` to the ignored `apps/api/.env` to configure local login. Node loads it only through the package's dev/start scripts. Never put credentials or account identities in source, client variables, logs or chat.

| Setting                   | Purpose                                                                 |
| ------------------------- | ----------------------------------------------------------------------- |
| `WEB_ORIGIN`              | Exact HTTPS browser origin; defaults to `https://localhost:5174`        |
| `GOOGLE_CLIENT_ID`        | Same WEB OAuth client ID as mobile `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`   |
| `BOOTSTRAP_ADMIN_SUBJECT` | Intended admin's verified Google subject; never an email or client role |
| `DATABASE_PATH`           | Local SQLite file; defaults to `pathmark-ts.sqlite`                     |
| `PORT`, `HOST`            | Loopback backend listener, default `7240` / `127.0.0.1`                 |
| `WEB_DIST_PATH`           | Optional built `apps/web/dist/client` location                          |

Register the exact web origin `https://localhost:5174` under the existing web OAuth client's **Authorized JavaScript origins**. Use the deployed exact HTTPS origin for deployment. No client secret or OAuth redirect/callback URI is needed. Public branding/privacy/terms and native Android package/certificate registration stay unchanged. Missing public client ID shows an explicit unconfigured sign-in state.

Web login uses Google's provided GIS button, not an OAuth authorization-code exchange. `getWebSignInOptions` issues a host-only, Secure/HttpOnly/SameSite=Strict challenge cookie and a five-minute nonce; GIS embeds that nonce into its ID token. The browser posts the credential through `signInWithGoogle` with the matching CSRF header. Exact Origin, one-use server-held challenge and verified token nonce are required before a session is created. Signature, issuer, lifetime, web audience and verified email remain verified by `google-auth-library`. No Google token is stored in browser storage or the server database. Native bearer requests use the same closed-beta access check after Google verification. See ADR 0008 for the security and browser tradeoffs.

An opaque random browser-session token is hashed in the database, expires after eight hours without sliding renewal, and is revocable at logout. Its CSRF token is returned by `getSession` and kept only in frontend memory. Cookie mutations require exact `Origin` and `X-CSRF-Token`; native bearer mutations must omit Origin. Any invalid Authorization header takes precedence over cookies and cannot fall back to them.

## Shared API contract

`src/router.ts` is the executable contract. Zod input schemas validate untrusted requests; tRPC infers input/output types and client calls directly. Exported `AppRouter` is imported with `import type` in the frontend. Request names, arguments and outputs are checked by TypeScript. Do not copy DTO interfaces or add a parallel URL-based fetch API.

The frontend creates a `createTRPCClient<AppRouter>` with `httpLink`. Queries use `.query()`, writes use `.mutate()`. No batch requests are enabled. The HTTP endpoint is `/api/trpc/<procedure>`; query input follows tRPC serialization, mutation input is JSON. Invitation preview is a mutation so private codes do not enter GET URLs.

Authentication: `getWebSignInOptions`, `signInWithGoogle`, `getSession`, `logout`. Additional graph/coverage procedures are documented in ADR 0007. Other procedures: `listMaps`, `createMap`, `updateMap`, `createInvite`, `revokeInvite`, `previewInvite`, `joinMap`, `listWalks`, `createWalk`, `updateWalk`, `deleteWalk`, `getSettings`, `updateSettings`, `grantBetaAccess`.

Shared types are a build-time guarantee, not a deployment protocol: deploy compatible server and frontend versions together. Breaking changes still need a compatibility/versioning plan for installed mobile clients.

## Permissions and privacy

Two account levels only: admin/non-admin. Creator and walker capabilities belong to each map. Creator access permits map details/invitations; walker access permits adding own walks. Reading/editing/deleting walks requires ownership or admin, not map-creator access. Admin overrides map restrictions and maintains system settings. A server-configured bootstrap subject is promoted after verified login, including an existing account; removing the setting does not demote the stored admin flag.

Unauthorized private IDs return the same NOT_FOUND result as missing IDs. Inputs are strict schemas, and unknown fields are rejected. Full request and body logging is disabled; errors do not expose stack, SQL, provider messages, identities or tokens. Responses retain no-store, CSP and nosniff. API referrers remain disabled; HTML sends only the origin cross-origin for GIS registration. CSP permits only documented Google GIS paths, and COOP permits the SDK popup flow. Rate limiting bounds requests per credential hash/IP; review proxy logging, TLS and distributed limits before deployment.

SQLite is a **local first-schema store**, not a replacement for the planned PostgreSQL/PostGIS production design. Node's built-in SQLite API is still marked experimental by this runtime. Stored data includes account/map/access metadata, hashed login challenges/invites/sessions, manual record metadata and the ADR 0007 confirmed-ID receipt ledger. No raw GPS schema or coordinate-upload endpoint exists.

The local database defaults to `pathmark-ts.sqlite`. Production migrations, backup/restore, multi-instance storage, account/access administration, audit and deployment hardening remain open.

See [the concise deployment guide](../../docs/deployment/README.md) and [complete variable reference](../../docs/deployment/variables.md). Public and private web pages now come from the same `apps/web/dist/client` build; the workspace starts at `/app`.

## Operator logs

The API writes redacted JSON events to stderr. It does not enable Fastify access logs or collect browser/mobile telemetry.

See the [generated diagnostics reference](diagnostics.md) for every registered code, severity, delivery mode and operator check. To add or change a code, edit `src/diagnostic-registry.ts` and run `pnpm diagnostics:docs`. `pnpm check` rejects a stale reference. Keep existing identifiers stable for journal queries and alerts. The registry is release configuration, not a live runtime toggle.

- `api_request_failed`: one event for a 5xx response that is not already reported as a publication failure. Includes the registered tRPC procedure or route template, HTTP status, elapsed time and a server-generated `requestId`. The ID is not returned to clients.
- `area_publish_failed`: one event for an unexpected graph conversion or save failure, with `conversion_failed` or `save_failed`. A publication save failure is not duplicated as `api_request_failed`.
- `operation_counts`: nonempty counts for each process, emitted about once a minute and flushed on graceful shutdown. Keys beginning `coverage_` identify version, graph, policy, settings, or section mismatches, and retries with changed data. `area_publish_` counts invalid selections and stale drafts. `auth_` distinguishes origin, CSRF, challenge, verification, nonce and beta-access rejections; `http_rate_limited` counts HTTP limiter rejections. These are counts of outcomes, not unique people or proof of a provider outage. Unflushed counts can be lost on a crash.
- `area_import_failed`: source fetch, draft build or draft save. See [Area conversion](#area-conversion).

The events omit raw URLs, query strings, request and response bodies, IP addresses, credentials, invite codes, account/map/walk IDs, coordinates, and raw exception text. Client responses are unchanged.

## Checks

```powershell
pnpm check
pnpm web:build
pnpm api:test
pnpm --filter @pathmark/web test:ui
```

API tests use temporary/in-memory synthetic data and Fastify injection. Provider identity is injected only at an internal test boundary; there is no HTTP fake-login route. Browser tests use typed tRPC responses plus the real signed-out Fastify-served build. No live Google sign-in or deployment is claimed.

## Area conversion

Creator/admin-only `importMapArea` and `publishMapArea` create reviewed immutable graph packages. `getMapDraft` exposes the road review without the raw XML; authorized `getMapBundle` delivers the versioned graph/overlay/policy. Prior versions remain shareable by authorized walkers; generic area policies do not invent adjacent-path associations. Automatic imports use only a local, fresh regional snapshot without an operator-defined bounding box.

To debug a failed area import, search the API process's stderr for `area_import_failed` near the retry time. Each JSON line includes a server-only `importId`, the failing stage (`fetch_source`, `build_draft` or `save_draft`), a reason code, the source type and elapsed time. Depending on the failure, it also includes source size or road counts. The log does not include map or account IDs, coordinates, XML or exception text. Boundary-validation errors are returned directly and do not produce this event. A missing, stale or unreadable snapshot returns a safe 503. A boundary outside the snapshot’s declared extent returns 422. Neither failure alters a saved draft or contacts a live data source.

Enable the [nightly regional snapshot](../../docs/deployment/systemd-service.md#nightly-regional-road-data) on the host. After setup, creators select **Load OSM roads** to extract the roads server-side. The review shows the snapshot’s OSM data date.
