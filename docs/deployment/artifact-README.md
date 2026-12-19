# Pathmark compiled server

Requires **Node 24 or 26**. No checkout, pnpm, dependency installation or compiler is needed.
The archive sets production mode and the public Google Web OAuth client ID. Set the exact HTTPS
origin, operator name, contact email and the required OSM region on the host. Keep the database and configuration outside
the release directory.

## Linux systemd install

Install `curl`, `osmium-tool` and `flock` before running systemd setup. Verify the download and extract it into a new `/opt/pathmark/releases/RELEASE_ID` directory.
Use the absolute path to your system-wide Node binary (shown here as `/usr/bin/node`):

```sh
cd /opt/pathmark/releases/RELEASE_ID
sudo /usr/bin/node ./release.mjs setup --systemd
sudo systemctl status pathmark.service
curl -fsS http://127.0.0.1:7240/health
```

Setup prompts for the public site settings when it creates the host file. The installer enables `pathmark.service` and `pathmark-osm-snapshot.timer`, uses `/opt/pathmark/current`,
and keeps private settings in `/etc/pathmark/server.env` (root-owned, mode `600`). SQLite
lives at `/var/lib/pathmark/pathmark.sqlite`. The installer fills in missing host settings without
replacing saved values or the database. It will not switch an existing release link or overwrite a
custom unit.
It can adopt the original manual unit that called `apps/api/src/main.mjs`.

Use a trusted HTTPS reverse proxy. Forward all paths unchanged to the loopback listener,
preserve headers, and do not log sensitive request data. Verify public notices, Google sign-in,
map access, sign-out and denied access over HTTPS.

## Other service managers or local smoke checks

As the user running the server, run `node release.mjs setup` and enter the site settings and an
absolute, private SQLite path. For unattended setup, pass `--web-origin`, `--operator-name`,
`--contact-email`, `--osm-import-region` and `--database /absolute/pathmark.sqlite`. Use
`--config /absolute/server.env` if that user cannot write the default private file, and pass
it to `start` too. Run `node release.mjs start` (or `npm start`). Do not use this
mode to start a second instance alongside the systemd service. If migrating from a
release-local `.env`, move the private settings to the host file (mode `600`) and keep
the existing `DATABASE_PATH`.

## Diagnostics

The API writes redacted JSON diagnostics to stderr. See `diagnostics.md` in the archive
for the codes, severities and operator checks included in this release.

## Updates

The updater keeps existing host settings. On the first upgrade, it can copy the old archive’s
origin and OSM region, then asks for missing settings before stopping the service. For a manual
upgrade, run `node release.mjs setup` with the existing `--config` path to fill in missing settings,
including the previous OSM region if configured. The installer leaves the database path and saved
settings unchanged. Use `node release.mjs check-config` to validate the result before restarting.

For the managed systemd service, download `tools/deployment/update-server.sh` from the
repository and follow `docs/deployment/systemd-service.md`. The script is not in this archive.
Run `bash update-server.sh update update-server` to refresh a copy that supports self-update
without deploying a release.
Use `latest` to stage and activate the newest published run-number server release with
both the archive and checksum. Use `stage RELEASE_NUMBER` to extract a specific release
without stopping the service, and `activate RELEASE_NUMBER` to switch to it later. Use
the numeric suffix of its `pathmark-server-<run number>` tag. The updater does not create
or rotate database backups. You do not need to run setup for a routine update; systemd
runs the new release’s launcher.

For a manual update, stop the service and back up SQLite. Extract to a new release directory,
switch `/opt/pathmark/current`, start the service and repeat the smoke checks. Reuse the same
host settings and database. When adopting the old manual unit, run the installer once after
switching the link. Schema changes need a migration and rollback plan. Preserve third-party
licenses in `node_modules`.

Keep one service instance and consistent private backups. Compile tests do not validate live
Google sign-in, field or locked-screen collection, Family Link, or operational signing.
Offline basemap/PMTiles is optional.

## Nightly regional road data

Set `OSM_IMPORT_REGION` in the host file, using the Geofabrik extract path without a leading
slash or `-latest.osm.pbf` suffix. For example, `continent/region` uses
`/var/lib/pathmark/osm-continent__region.osm.pbf`. The API and nightly refresh use the same
region. Install `osmium-tool`, `curl`, and `flock`, then run from the active release directory:

```sh
sudo /usr/bin/node ./release.mjs setup --systemd
```
No coverage settings are needed. The nightly job keeps one current PBF and one road index.
When upgrading from a PBF-only release, build the index from the existing fresh PBF before switching.
See the repository’s `docs/deployment/systemd-service.md` for setup and validation steps.
