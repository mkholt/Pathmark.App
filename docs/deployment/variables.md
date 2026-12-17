# Deployment variables

`EXPO_PUBLIC_*` values are public and baked into the APK. The server renders only the public site
settings into its public pages. Never put tokens, signing keys, client secrets or private account
identity in those settings. Restart the API after changing its runtime settings; no rebuild is needed.

For the GitHub Variables and Secrets used at build time, see [GitHub builds](github-builds.md).
The compiled archive fixes `NODE_ENV` to `production` and takes `GOOGLE_CLIENT_ID` from its build.
It reads the site, OSM region and database settings from the host file maintained by setup and updates. On systemd, use the
[root-owned environment file](systemd-service.md). The runtime table also covers direct deployments.

### API runtime — `apps/api/.env` or service environment

| Variable | Deployment requirement | Default / purpose |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables production startup checks and HSTS. |
| `WEB_ORIGIN` | Required in production | Exact HTTPS origin, with no path or trailing slash. Used for browser origin checks, public links, sitemap and Android setup. Local default: `https://localhost:5174`. |
| `OPERATOR_NAME` | Required in production | Confirmed public operator name, on one line. |
| `CONTACT_EMAIL` | Required in production | Confirmed, monitored public privacy email address. |
| `GOOGLE_CLIENT_ID` | Required in production | Public WEB OAuth client ID, also used by native sign-in. No secret. |
| `BOOTSTRAP_ADMIN_SUBJECT` | Set privately to bootstrap the intended admin | Verified Google subject, not email. Optional; without an existing admin, set before that person's verified sign-in. Removing it does not demote an already stored admin. Never commit or print it. |
| `DATABASE_PATH` | Set to an absolute persistent path | Default `pathmark-ts.sqlite`, relative to API working directory. Do not use `:memory:` for deployment. Protect the file and SQLite sidecar files. |
| `HOST` | Usually leave loopback | `127.0.0.1`. In a container, use `0.0.0.0` only with a private/protected listener. |
| `PORT` | Optional | `7240`, integer 1–65535. |
| `WEB_DIST_PATH` | Optional absolute override for source deployments | Defaults to `apps/web/dist/client` relative to the API source, not the shell working directory. |
| `OSM_IMPORT_REGION` | Required host setting for compiled releases | Geofabrik extract path without a leading slash or `-latest.osm.pbf` suffix. The installer saves it and the updater carries it forward. |
| `OSM_IMPORT_SNAPSHOT_PATH` | Optional for direct API launches from source | Absolute path to the local `.osm.pbf`; the API reads its sibling road index. Managed releases set this from the configured region. |
| `OSM_IMPORT_SNAPSHOT_URL` | Optional for direct API launches from source | Public HTTPS URL for source attribution. Managed releases set this from the configured region. |

### Android build — `apps/mobile/.env`

| Variable | Requirement | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Required for connected sign-in | Same WEB client ID as `GOOGLE_CLIENT_ID`; retain the Android package/certificate registration. |
| `EXPO_PUBLIC_BUILD_REVISION` | Optional | Public build identifier; defaults to `unversioned-local`. No identity or secret. |
| `PATHMARK_APP_VERSION` | Optional | Native version name; defaults to the version in `apps/mobile/package.json`. |
| `PATHMARK_ANDROID_VERSION_CODE` | Optional | Positive Android update code; local default `12`. GitHub default: `12 + Android workflow run number`. |
| `PATHMARK_ANDROID_ARCHITECTURES` | GitHub only | Comma-separated ABIs; defaults to `arm64-v8a`. Local builder uses its `-Architectures` argument. |

No tile API key is required for the default OpenFreeMap basemap. Android users confirm the server address from the website’s Android setup section, or enter it manually. Native privacy and terms links follow the saved address. Do not replace the local Android signing key. See `docs/mobile-participant.md` for build/device checks.
