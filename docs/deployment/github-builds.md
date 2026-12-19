# GitHub builds and downloads

**Build server archive** builds the web app and API together. **Build Android APK** builds the
signed standalone mobile app. Run either workflow on its own. Both run manually on GitHub
runners, not EAS, and use the `distribution` environment on the repository's default branch.
Each workflow publishes a GitHub release using `gh` and its built-in `GITHUB_TOKEN`.
PR checks never receive signing secrets or publish installable builds.

## Android identity transition

New builds use `dk.pathmark.app` and `pathmark` deep links. This is a separate installation from the historical app; do not uninstall/clear old private state. Register the new Android package/certificate with Google before live sign-in. [Identity, key choice and secret-name migration](android-identity.md).

## One-time GitHub setup

Set the inputs below in **Settings → Secrets and variables → Actions** or in
**Settings → Environments → distribution**. Use **Variables** for public build settings
and **Secrets** for signing credentials. Neither workflow reads retired names or looks
for public settings under Secrets. Consider requiring approval on the `distribution`
environment if it holds signing credentials.

Configure only the rows for the releases you build. The server build requires one Variable and
no custom Secrets. The Android build requires two Variables and four signing Secrets. They share
`GOOGLE_WEB_CLIENT_ID`.

Once these workflows are on the default branch, you can remove the retired `API_ORIGIN`,
`SITE_ORIGIN`, `OPERATOR_NAME`, `CONTACT_EMAIL` and `OSM_IMPORT_REGION` from GitHub Actions
Variables. The [installer or updater](systemd-service.md) saves `WEB_ORIGIN`, `OPERATOR_NAME`,
`CONTACT_EMAIL` and the required `OSM_IMPORT_REGION` on the host. Set `WEB_ORIGIN` to the exact
HTTPS origin shared by the website and API, with no path or trailing slash. The APK gets its
address from the homepage’s Android setup section or manual entry.

Keep `GOOGLE_WEB_CLIENT_ID` in both builds, not in the QR code. The ID is public, but it determines
which audience the Android app requests in its Google ID token. The API checks that audience.
Keeping it in the build prevents an unverified setup link from changing it. It does not verify the
server address: participants should still confirm the address supplied by their organizer before
signing in. Changing the client ID requires rebuilding both artifacts.

### Required GitHub Variables

| GitHub Variable                      | Build   | Value                                                                                                                                                                                          |
| ------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_WEB_CLIENT_ID`               | Both    | Public Google **Web** OAuth client ID, not the Android client ID or a client secret.                                                                                                           |
| `ANDROID_SIGNING_CERTIFICATE_SHA256` | Android | SHA-256 fingerprint of the chosen public signing certificate: 64 hex digits, with or without colons. Use a trusted record of the intended certificate, not the keystore supplied to the build. |

### Required GitHub Secrets for Android signing

| GitHub Secret                       | Build   | Value                                                                                   |
| ----------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `ANDROID_SIGNING_KEYSTORE_BASE64`   | Android | Single-line Base64 of the existing private keystore file, not the file path.            |
| `ANDROID_SIGNING_KEYSTORE_PASSWORD` | Android | Password for that keystore.                                                             |
| `ANDROID_SIGNING_KEY_ALIAS`         | Android | Alias of the signing key in that keystore.                                              |
| `ANDROID_SIGNING_KEY_PASSWORD`      | Android | Password for the signing key. Set this Secret even if it matches the keystore password. |

### Optional GitHub Variables

| GitHub Variable         | Build   | Default / purpose                                                                                                                                       |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUILD_REVISION`        | Android | Defaults to the full Git commit SHA.                                                                                                                    |
| `APP_VERSION`           | Android | Defaults to the version in `apps/mobile/package.json`; override with a numeric `major.minor.patch`.                                                     |
| `ANDROID_VERSION_CODE`  | Android | Defaults to 12 plus the Android workflow run number. Set an integer from 1 to 2,100,000,000; use a higher code than the installed APK when releasing an update. |
| `ANDROID_ARCHITECTURES` | Android | Defaults to `arm64-v8a`. Accepts a comma-separated list of `arm64-v8a`, `armeabi-v7a`, `x86_64` and `x86`, with no spaces or duplicate entries.         |

The server archive includes the public `GOOGLE_WEB_CLIENT_ID`. It does not contain the site origin,
operator name, contact email or OSM region. The server reads those from
its host configuration on startup and uses the same origin for authentication checks, public
links, the sitemap and Android setup. The package (`dk.pathmark.app`), deep-link scheme (`pathmark`)
and toolchain versions are set in source. OpenFreeMap needs no tile API key.

The Android workflow keeps the former combined workflow file so the default version-code
sequence continues. If you previously used explicit version codes, keep setting
`ANDROID_VERSION_CODE` higher than the APK you are replacing.

### Enter the Android signing values privately

The GitHub workflow reads the signing Secrets above. It does not require a local `.env`,
`signing.json`, keystore path or separate file upload.

If you use the local builder, your private `builds/local-signing/signing.json` (or the
signing configuration you selected) identifies the file, alias and passwords. Do not share
that file. To copy the encoded keystore to your clipboard on Windows without printing it:

```powershell
$signing = Get-Content -LiteralPath .\builds\local-signing\signing.json -Raw | ConvertFrom-Json
[Convert]::ToBase64String([IO.File]::ReadAllBytes($signing.storeFile)) | Set-Clipboard
```

Paste into the named GitHub Secret and clear the clipboard. Enter the store password and
alias privately, and set the key password in its own Secret. Take the expected certificate
fingerprint from your existing verified APK's `build-info.json` or
`apk-verification.json`. The independent fingerprint lets the workflow reject a substituted
key even if its password and alias are valid. Keep a secure backup of the key; don't commit
the keystore or signing configuration. The workflow refuses missing or mismatched credentials,
never generates a key, and never signs release builds with the Android debug key. The key
is staged privately in the runner temporary directory only during signing and removed in
`finally`; the release includes only the APK, its checksum and build metadata.

Register a Google Android OAuth client for package `dk.pathmark.app` and the chosen
certificate (Google may ask for SHA-1, distinct from the SHA-256 verification setting).
Your Web client's Authorized JavaScript origins must include the deployed exact HTTPS
origin. These Google registrations are needed for live sign-in; no Google client secret
or console credentials are needed in Actions.

## Build and download

1. In **Actions**, select **Build server archive** or **Build Android APK**. The workflows
   must already be on the repository's default branch.
2. Select **Run workflow**, choose the default branch, then start the run. Each workflow uses
   only its own build settings. To build both, start both workflows separately.
3. After the run succeeds, open the repository’s **Releases** page and download the files directly:
   - `pathmark-server-<run number>`: `pathmark-server.tar.gz` and `pathmark-server-SHA256SUMS.txt`.
   - `pathmark-android-<run number>`: `pathmark-release.apk`, `SHA256SUMS.txt` and `build-info.json`.

Older server releases keep the run ID in their tags. New release tags and titles use the
number from their own workflow. Release notes still record the run ID. Keep the server
workflow run number in the server release notes so the updater can identify the release.

Releases follow the repository’s visibility and do not expire on the old 14-day Actions artifact
schedule. Use the private distribution repository for builds that should not be public. Publishing
is not a deployment. Android releases do not replace the repository’s **Latest** badge; look for
the newest Android release on **Releases**. To publish another build after a successful release,
start a new run rather than rerunning the same one, which uses the same tag.

Each workflow runs checks specific to its release. The server workflow checks the
API and web app, runs API and browser tests, and verifies the web publication output and
compiled server archive. The Android workflow checks the mobile app and launcher assets,
runs Expo dependency checks and Doctor, lints and compiles the generated release project,
and verifies the signing certificate, embedded JS bundle, package, version, ABIs and
permissions. The separate **Repository checks** workflow still runs `pnpm check` across the
workspace. These checks do **not** prove live Google sign-in, physical installation,
locked-screen collection, Family Link, PMTiles or production signing.

## Server: extract and start, no source checkout

Already running Pathmark with the managed systemd service? Use the
[repository update script](systemd-service.md#update-an-existing-managed-release).

The server archive is produced on Linux and includes compiled API JavaScript, the
matching unified web build, locked production dependencies (including licenses), and deployment tools.
It needs **Node 24 or 26** on the host—not pnpm, Git or a compiler.
The workflow smoke-tests the same extracted archive on both Node versions.
Its tar format preserves relative dependency links. Treat it as a Linux server artifact;
local Windows builds use local junctions and are not the distributed archive.

```sh
# Download the archive and checksum into the same directory, then verify:
sha256sum -c pathmark-server-SHA256SUMS.txt
# Use a NEW release directory, never one containing an existing release.
sudo mkdir -p /opt/pathmark/releases
sudo mkdir /opt/pathmark/releases/RELEASE_ID
sudo tar --no-same-owner --no-same-permissions -xzf pathmark-server.tar.gz -C /opt/pathmark/releases/RELEASE_ID
cd /opt/pathmark/releases/RELEASE_ID
```

On Linux with systemd, follow the [systemd service guide](systemd-service.md). If Apache runs
on the same host, follow the [Apache reverse proxy guide](apache-reverse-proxy.md).
The archive sets production mode and the public Google Web OAuth client ID. The host file holds
the site settings, persistent database path and private settings outside the release.
For another service manager, run `node release.mjs setup` as the service user, then
`node release.mjs start` as that same user. Use `--config /absolute/server.env` if the user
cannot write the default private file, and pass the same option to `start`.
When migrating from a release-local `.env`, move the private settings to the host file
(mode `600`) and keep the existing `DATABASE_PATH`. The launcher ignores legacy copies
of the bundled public settings. See the archive’s `README.md` for updates.

## Phone: install the APK

Download `pathmark-release.apk`, transfer it to the phone, and open it.
Allow installation from that trusted source when Android asks. With USB debugging enabled,
you can instead use `adb install -r pathmark-release.apk`. The release embeds its JavaScript
and does not require Metro, Expo Go or a development machine. Use trusted, reachable HTTPS
for sign-in; normal collection/matching remain independent of basemap network availability.

An update requires the same signing key, package and a suitable version code. Do **not**
uninstall merely to bypass a signing mismatch: that can delete private local walk state.
Fix the key/code configuration instead. Validate installation, Google login and explicit
Start/Stop/locked-screen behavior on the target phone separately.

## Local packaging commands

`pnpm server:build` builds the unified web app and packages `builds/server`. Export
`GOOGLE_WEB_CLIENT_ID` before running it. It refuses an existing output directory to prevent mixed releases. Move/remove only that generated output
before rebuilding. `pnpm server:test` exercises production startup, pages, unauthenticated
denial, 404 handling with a temporary disposable database. For local
Android continue using `pnpm android:build`; your selected signing key is preserved; missing signing configuration fails closed. A separate key can only be created through the explicit `pnpm android:key:create` command.
