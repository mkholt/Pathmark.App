# Pathmark

Maintained roadway-alignment coverage application for volunteer walking. Coverage is not individual houses,
postbox visits or delivery completion. See [implementation requirements](spec/Pathmark-implementation-specification.md),
[shared design](docs/design/design-guide.md) and **[current status / remaining validations](docs/status.md)**.

## Current architecture

- Android participant app: Expo SDK 58, native Stack, offline-capable collection/Stop, rolling HMM and original-owner outbox.
- Android identity: `dk.pathmark.app`, `pathmark` deep links and maintained Pathmark launcher/adaptive/themed icons.
- Node 24/Fastify/tRPC/Zod API: server-verified Google/GIS identity, secure sessions and map-scoped capabilities.
- One unified public/private Vike/React/Mantine web app; separate local map-review tool.
- Immutable reviewed graph packets and explicit adjacent-path roadway relevance; normal diagnostics/sharing contain no raw GPS.

Creators can review supported small-area OSM boundaries/roadways. [Area setup](docs/map-areas.md). The server currently uses
single-instance SQLite; operational lifecycle/storage/retention questions are recorded in the validation register.

## Run and check

Use Node 24 and the pinned pnpm version:

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm api:dev
# Another terminal:
pnpm web:dev
```

See [API setup](apps/api/README.md), [web workspace](apps/web/README.md) and [mobile setup](docs/mobile-participant.md).
Phones require reachable trusted HTTPS and a native build, not Expo Go.
See the [repository tools index](tools/README.md) for import, replay, build and maintenance commands.

```powershell
pnpm web:build
pnpm web:test
pnpm android:build
```

Native source/config is in `apps/mobile`; regenerate Android with Expo, never hand-edit generated output. Normal
builds never generate or rotate keys. Follow [Android identity/signing](docs/deployment/android-identity.md) before
changing a key or installing the new package over expectations from historical builds.

## Downloadable builds and deployment

Run **Build server archive** for the web app and API (runs on Node 24 or 26), or **Build Android APK** for
the signed standalone mobile app. Run either workflow manually, then download its files from GitHub Releases.
See the [GitHub Variables and Secrets tables](docs/deployment/github-builds.md#one-time-github-setup)
for required and optional build inputs. Private server settings are configured on the host, not in the build.
[Deployment guide](docs/deployment/README.md).

## Evidence, privacy and history

`pnpm check` covers lint/format, icon derivation, typechecks and synthetic/domain/API tests. Browser, native, real-provider,
field and operations checks have distinct meanings; only recorded evidence closes a row in [status](docs/status.md).
An offline basemap is optional; collection and matching do not depend on it. See the [snapshot export checklist](docs/snapshot-export.md) to publish the source without private history.

Signing material, private env files, SQLite state, real GPS traces and generated binaries stay ignored. On Android, signed-in administrators can use [GPS debugging](docs/mobile-participant.md#private-gps-debugging) for their own consenting adult test walks. Recordings remain device-local unless explicitly exported. Preserve original-owner isolation,
SDK task/Stop safety, graph identities and shared inferred tRPC contracts. `pnpm brand:css` and `pnpm brand:icons` derive
brand adapters/assets from the maintained shared source.
