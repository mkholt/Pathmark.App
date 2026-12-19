# Run Pathmark as a systemd service

Use the compiled server’s installer on a Linux systemd host. It installs `pathmark.service`,
starts it at boot, and configures it to restart after failures. Apache still handles HTTPS;
Pathmark defaults to `127.0.0.1:7240`. Setup also installs `pathmark-osm-snapshot.service`
and enables `pathmark-osm-snapshot.timer`. The installer does not configure Apache.

## First install

Install `curl`, `osmium` (`osmium-tool` on Debian-family systems), and `flock` (`util-linux`).
Setup checks the same `PATH` as the refresh service and exits before changing the host if any are missing.
Install Node 24 or 26 system-wide and check `/usr/bin/node --version`. If your system-wide
Node binary is elsewhere, use its absolute path in the commands below. Do not use a Node
binary from a home directory. Rerunning setup keeps the Node executable already configured
in an existing managed unit.

Verify the [downloaded archive](github-builds.md#server-extract-and-start-no-source-checkout),
then extract it into a new release directory under `/opt/pathmark/releases`. Use a directory
readable by the service user but not writable by it. Replace `RELEASE_ID` with your directory
name:

```sh
cd /opt/pathmark/releases/RELEASE_ID
sudo /usr/bin/node ./release.mjs setup --systemd
sudo systemctl status pathmark.service
curl -fsS http://127.0.0.1:7240/health
```

The installer creates the unprivileged `pathmark` account if needed and points
`/opt/pathmark/current` at the extracted release if no link exists. It creates a private,
root-owned `/etc/pathmark/server.env` if missing. For an existing file, it adds missing site
settings without replacing saved values.
The unit uses `EnvironmentFile=` to load it and `StateDirectory=pathmark` for the database
at `/var/lib/pathmark/pathmark.sqlite`. Setup prompts for the exact public HTTPS origin,
operator name, monitored contact email and required Geofabrik region. The archive supplies the
Google Web OAuth client ID.
To change the site settings, edit `server.env` with `sudoedit` and restart Pathmark. No rebuild is
needed. If the origin changes, also update the reverse proxy and Google’s Authorized JavaScript
origins. Installed Android apps must reconnect to the new address.

The health check should return `{"status":"ok"}`. If startup fails, inspect
`sudo journalctl -u pathmark.service -n 50 --no-pager`. Then follow the
[Apache reverse proxy guide](apache-reverse-proxy.md) and test the public HTTPS URL and
Google sign-in.

## Update an existing managed release

You do **not** need to run `release.mjs setup --systemd` on each update. systemd runs the new
release’s `release.mjs start --systemd` when it starts the service. Run setup for the first
install or one-time adoption of the old unit. If your existing installation never enabled
the snapshot timer, install the prerequisites above and run `setup --systemd` once from the
active release after updating.

On the first update from an archive with build-time settings, the updater copies the previous
origin and Geofabrik region when available, then asks for missing settings before stopping the
service. It saves the result to `/etc/pathmark/server.env` without changing existing values or the
SQLite path. Later updates reuse that file without prompting. If a migration is interrupted, the release stays
staged; run `activate RELEASE_NUMBER` to retry. For unattended migration, provide any
missing values as `PATHMARK_WEB_ORIGIN`, `PATHMARK_OPERATOR_NAME`, `PATHMARK_CONTACT_EMAIL` and, if
missing, `PATHMARK_OSM_IMPORT_REGION` in the updater’s environment. The updater stops before
service downtime if the region is missing or invalid.

For a manual upgrade, run the staged archive’s `release.mjs setup --config /etc/pathmark/server.env`
to fill in missing settings, including the previous region. You can validate the file before
switching with `sudo /usr/bin/node /path/to/release.mjs check-config`.

For an existing installation using the managed launcher and standard paths, download the
[update script from the repository](../../tools/deployment/update-server.sh). It is deliberately
not in the server artifact. On the Linux host, run these commands as an operator with `sudo`
access and an authenticated `gh` CLI that can read the repository and its releases.
Actions read access is no longer needed.
The updater also uses `curl` and `flock` (`util-linux`).

```sh
export PATHMARK_GITHUB_REPOSITORY=your-owner/your-private-build-repository
gh api --hostname github.com -H 'Accept: application/vnd.github.raw+json' \
  "repos/$PATHMARK_GITHUB_REPOSITORY/contents/tools/deployment/update-server.sh" > update-server.sh.new &&
  mv -T -- update-server.sh.new update-server.sh
# Review the downloaded script before running it.
bash update-server.sh latest
```

Once your copy supports self-update, refresh it from the trusted repository’s default branch:

```sh
bash update-server.sh update update-server
```

This command replaces only the script, without `sudo`, deploying a release or restarting Pathmark.
It needs write access to the script’s directory. Review the new copy before running it. If your
copy does not recognize the command yet, download it once using the instructions above.

`latest` stages and activates the most recently published run-number server release with
both the server archive and its checksum. It ignores Android releases, drafts and prereleases.
If there is no eligible release yet, run **Build server archive** before updating.
To select a specific server release, run `bash update-server.sh RELEASE_NUMBER` using the numeric
suffix of its `pathmark-server-<run number>` tag. The updater does not stage or activate
older run-ID releases or download old Actions artifacts.

To prepare something before switching, split the update into two commands. For example, when
upgrading from a PBF-only release, make sure the old region is in the host file, then build the
road index from the installed fresh PBF between them:

```sh
bash update-server.sh stage RELEASE_NUMBER &&
  sudo systemd-run --wait --collect --uid=pathmark --gid=pathmark \
    --property=EnvironmentFile=/etc/pathmark/server.env \
    /usr/bin/node /opt/pathmark/releases/pathmark-RELEASE_NUMBER/release.mjs refresh-osm --systemd --index-only
```

After the build reports `Published regional road index`, activate the release:

```sh
bash update-server.sh activate RELEASE_NUMBER
```

`stage` downloads, verifies and extracts the release without touching the running service, the
`current` link or the database. `activate` reuses that release without downloading it again. It
stops the service, switches the `current` link and starts the new release with the existing
SQLite database. Stop any separately launched Pathmark process before activating. Once switched,
a release is no longer staged. Use the manual rollback steps rather than `activate` to go back.

Use the updater only for releases compatible with the existing database. It does not create,
rotate or restore database backups. Keep backups separately and plan backup and rollback before
introducing schema migrations.

The script polls loopback `/health` on the configured port, checking immediately and then at
one-second intervals, for up to 60 seconds after systemd starts the service. If the new release
fails to become healthy, it exits nonzero and keeps both release directories without switching
back automatically. Check the journal before rolling back. After a healthy update, also test the
public HTTPS URL and Google sign-in.

## Adopt a legacy install or update manually

Use these steps for the old unit or a custom deployment. The updater does not modify units or
handle systemd drop-ins.

1. Fill in missing host settings as described above. Stop Pathmark, including any manually started process. Back up the SQLite database
   while it is stopped. Keep `/etc/pathmark/server.env` and `/var/lib/pathmark` in place.
2. Extract the new archive into a fresh directory and explicitly switch the release link:

   ```sh
   sudo ln -sfnT /opt/pathmark/releases/RELEASE_ID /opt/pathmark/current
   ```

3. If the service still uses the original guide’s unit, which called `apps/api/src/main.mjs`,
   run `sudo /usr/bin/node /opt/pathmark/current/release.mjs setup --systemd` once. It updates
   the original unit in place and starts the service. It does not overwrite custom units,
   change the configured database, or move the release link. For a custom unit, review its
   settings yourself. The launcher line for the default layout is:

   ```ini
   ExecStart=/usr/bin/node /opt/pathmark/current/release.mjs start --systemd
   ```

   Keep `EnvironmentFile=/etc/pathmark/server.env` and the `pathmark` service user.
   After editing a unit, run `sudo systemctl daemon-reload` before starting it. If the unit
   already uses the launcher, just run `sudo systemctl start pathmark.service` after step 2.
4. Repeat the loopback and HTTPS checks. After edits to `server.env` alone, use
   `sudo systemctl restart pathmark.service`; no daemon reload is needed.

The installer expects the standard database path and a loopback listener. If your current
config uses a different database path, the installer stops without changing it. Do not change
`DATABASE_PATH` until you have a backup and have moved the existing data deliberately. A
custom service can instead keep its existing writable database directory and use the standalone
launcher with `--config`, provided its service user can read that private file.

Schema changes need an explicit rollback plan. To roll back to an archive that predates the
launcher, restore the compatible unit as well as the release and database.

## Nightly regional road data

Pathmark uses a local, read-only regional road index for **Load OSM roads**. The refresh job
streams nodes and ways from the configured regional extract, keeps node locations in a temporary
disk-backed lookup, and indexes only `highway=*` ways. Loading roads no longer runs Osmium
or scans the regional PBF.

1. Set `OSM_IMPORT_REGION` in `/etc/pathmark/server.env`. Use the path after
   `download.geofabrik.de/` and before `-latest.osm.pbf`, such as `continent/region`. The API and
   timer derive the same download URL and `/var/lib/pathmark/osm-continent__region.osm.pbf`
   file from it, using `__` in place of each `/` in the region path. The road index is stored
   next to the PBF. To change regions, edit the setting and restart the API; no rebuild or timer
   reenrollment is required. The region cannot be blank.
2. Install `curl`, `osmium` (`osmium-tool` on Debian-family systems), and `flock` (`util-linux`).
   The timer uses the standard Pathmark state directory. Allow space for the existing and new
   PBFs and indexes, plus the temporary node lookup.
3. Run from the active release directory (or the extracted release for a first install):

   ```sh
   sudo /usr/bin/node ./release.mjs setup --systemd
   ```

   The installer preserves the database and any saved settings. It starts a refresh in the background
   if the region's road index is missing. To reuse a fresh PBF for the same extract, copy it to
   the derived path with read and write access for `pathmark`, then use the `systemd-run`
   command above to build the index as that user with the host settings. Disable any older refresh timer
   before switching: the installer does not overwrite custom or older units. Once the managed
   timer is installed, changing regions does not require re-enrollment. The previous region's
   files are left in place. No coverage bounds are needed.

4. Verify the schedule and check the job log:

   ```sh
   systemctl list-timers pathmark-osm-snapshot.timer
   sudo journalctl -u pathmark-osm-snapshot.service -n 20 --no-pager
   ```

   Run `sudo systemctl start pathmark-osm-snapshot.service` to refresh immediately. Then test
   **Load OSM roads** on a public boundary and check the draft’s source date and roadway preview.

The timer runs at **03:25 UTC** and catches up after downtime. If the download is unchanged and
an index is already present, the job skips rebuilding it. An unchanged download still builds a
missing index. The job validates the new index before atomically replacing the previous one.
Failed downloads or builds leave the previous index usable until its OSM data is more than 48 hours
old. Do not include the PBF or index in application database backups; both are replaceable.

If the PBF declares geographic bounds, Pathmark rejects imports outside that extent. These bounds
are not the exact extract border. Review neighboring areas carefully, as roads beyond the actual
extract are not included. Existing reviewed maps and walks are unaffected.

### If building the index fails

`--index-only` uses the installed PBF as is. Check its embedded data timestamp as the service
account; the file's modification time does not tell you whether the data is fresh:

```sh
sudo -u pathmark osmium fileinfo -F pbf -g header.option.osmosis_replication_timestamp \
  /var/lib/pathmark/osm-continent__region.osm.pbf
```

If the timestamp is missing or more than 48 hours old, start the configured `pathmark-osm-snapshot.service` to fetch a new extract. For a manual archive refresh, use `node release.mjs refresh-osm`; the launcher supplies the source and destination. If the timestamp is ahead of the system clock by more than five minutes, check the
clock before retrying. If the builder reports that Osmium was killed, check the kernel log for an
out-of-memory kill (`sudo journalctl -k --since '1 hour ago' --no-pager`). Free disk space does not
rule that out. A failed build leaves the current PBF and index in place.

### If loading roads fails

Check `sudo journalctl -u pathmark.service -n 30 --no-pager`. `snapshot_index_missing` means there
is no published index; having a PBF alone is not enough. For `snapshot_index_failed`, check that the
service can read the index and rebuild it with `--index-only` if the PBF is fresh. For `snapshot_stale`,
run the full refresh and check its journal. Older releases ran Osmium on every import and logged
timeouts as `snapshot_extract_failed`.
