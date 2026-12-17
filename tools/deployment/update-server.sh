#!/usr/bin/env bash
# Run as the operator, not with sudo, so gh uses the operator's credentials.
set -euo pipefail

usage() {
  cat <<'HELP'
Usage:
  bash update-server.sh RUN_ID [BACKUPS_TO_KEEP]           Stage and activate
  bash update-server.sh latest [BACKUPS_TO_KEEP]          Stage and activate the latest successful server artifact
  bash update-server.sh stage RUN_ID                     Download, verify and extract only
  bash update-server.sh activate RUN_ID [BACKUPS_TO_KEEP] Activate a staged release

BACKUPS_TO_KEEP defaults to 5.
HELP
}

die() { printf '%s\n' "$*" >&2; exit 1; }

if [[ ${1:-} == --help || ${1:-} == -h ]]; then usage; exit 0; fi
action=update
case ${1:-} in
  stage|activate) action=$1; shift ;;
  latest) action=latest ;;
esac
run_id=${1:-}
keep=${2-5}
if [[ $# -gt 2 || ( $action == stage && $# -ne 1 ) ||
      ( $action != latest && ! $run_id =~ ^[1-9][0-9]*$ ) || ! $keep =~ ^[1-9][0-9]{0,8}$ ]]; then
  usage >&2
  exit 2
fi

repo=${PATHMARK_GITHUB_REPOSITORY:-}
[[ $repo =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ]] ||
  die 'Set PATHMARK_GITHUB_REPOSITORY to the trusted GitHub build repository (owner/name).'

find_latest_run() {
  local branch runs candidate available
  branch=$(gh api --hostname github.com "repos/$repo" --jq '.default_branch // empty') && [[ -n $branch ]] ||
    die 'Could not find the default branch. Check GitHub CLI access to the repository.'
  # GitHub lists runs newest first. Check that each successful run still has its archive.
  runs=$(gh api --hostname github.com --method GET --paginate "repos/$repo/actions/workflows/build-server.yml/runs" \
    -f "branch=$branch" -f status=success -f per_page=100 --jq '.workflow_runs[].id') ||
    die 'Could not list successful server builds. Check GitHub CLI access to Actions.'
  while IFS= read -r candidate; do
    [[ -n $candidate ]] || continue
    [[ $candidate =~ ^[1-9][0-9]*$ ]] || die 'GitHub returned an invalid server run ID.'
    available=$(gh api --hostname github.com --method GET "repos/$repo/actions/runs/$candidate/artifacts" \
      -f "name=pathmark-server-$candidate" \
      --jq ".artifacts | any(.name == \"pathmark-server-$candidate\" and .expired == false)") ||
      die "Could not check the server artifact for run $candidate. Check GitHub CLI access to Actions."
    if [[ $available == true ]]; then
      printf '%s\n' "$candidate"
      return
    fi
  done <<< "$runs"
  die 'No successful server build on the default branch has a downloadable artifact. Run Build server archive and try again.'
}

if [[ $action == latest ]]; then run_id=$(find_latest_run); fi
root=/opt/pathmark
releases=$root/releases
current=$root/current
release=$releases/pathmark-$run_id
service=pathmark.service
config=/etc/pathmark/server.env
database=/var/lib/pathmark/pathmark.sqlite
backups=/var/backups/pathmark
archive=pathmark-server.tar.gz
marker=.pathmark-staged

work= release_stage= link_stage= backup_stage= backup= restart_previous=0 ready=0
cleanup() {
  local status=$?
  trap - EXIT
  if [[ $status != 0 ]]; then
    if [[ $(readlink -e -- "$current") == "$release" ]]; then
      if [[ $ready == 1 ]]; then
        echo 'The new release is healthy, but backup rotation did not finish.' >&2
      else
        printf 'Update did not pass readiness. Check: sudo journalctl -u %s -n 50 --no-pager\n' "$service" >&2
        printf 'Previous release: %s\nDatabase backup: %s\nNo automatic rollback was attempted.\n' "$previous" "$backup" >&2
      fi
    else
      if [[ $restart_previous == 1 ]] && ! sudo systemctl start "$service"; then
        echo 'Could not restart the previous release. Check the service journal.' >&2
      fi
    fi
  fi
  if [[ -n $backup_stage ]]; then sudo rm -rf -- "$backup_stage" || true; fi
  if [[ -n $link_stage ]]; then sudo rm -rf -- "$link_stage" || true; fi
  if [[ -n $release_stage ]]; then sudo rm -rf -- "$release_stage" || true; fi
  if [[ -n $work ]]; then rm -rf -- "$work"; fi
  exit "$status"
}
lock_installation() {
  # Serialise updates without creating a lock file in the service's writable state directory.
  [[ -d $releases && -L $current ]] || die 'Install Pathmark with setup --systemd first.'
  exec 9<"$root"
  flock -n 9 || die 'Another Pathmark update is in progress.'
  previous=$(readlink -e -- "$current") || die "The current release link is broken: $current"
  [[ -d $previous && ${previous%/*} == "$releases" ]] || die 'The current link must point to an installed release.'
  [[ $previous != "$release" ]] || die "Release is already active: $release"
}

read_managed_service() {
  local exec_start launcher drop_ins
  sudo -v
  exec_start=$(sudo systemctl show --property=ExecStart --value "$service")
  launcher=${exec_start#*'argv[]='}
  node=${launcher%% *}
  [[ $node == /* && $launcher == "$node $current/release.mjs start --systemd ;"* ]] ||
    die 'This updater requires the managed launcher. See the systemd guide for one-time adoption.'
  drop_ins=$(sudo systemctl show --property=DropInPaths --value "$service")
  [[ -z $drop_ins ]] ||
    die 'This updater does not support systemd drop-ins. Follow the manual update steps.'

  # Read only the port, without sourcing the private configuration as shell code.
  port=$(sudo "$node" --input-type=module - "$config" "$database" <<'JS'
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
const [file, database] = process.argv.slice(2);
const config = parseEnv(readFileSync(file, 'utf8'));
const port = config.PORT ?? '7240';
if (config.DATABASE_PATH !== database || (config.HOST ?? '127.0.0.1') !== '127.0.0.1' ||
    !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  console.error('Expected the standard database path, loopback listener and a valid port.');
  process.exit(1);
}
console.log(Number(port));
JS
  )
}

download_archive() {
  local digest filename
  printf 'Downloading server artifact for run %s.\n' "$run_id"
  gh run download "$run_id" --repo "$repo" --name "pathmark-server-$run_id" --dir "$work"
  # Check the exact archive we will extract, not any other filenames in the checksum file.
  read -r digest filename < "$work/pathmark-server-SHA256SUMS.txt"
  [[ $digest =~ ^[[:xdigit:]]{64}$ && $filename == "$archive" ]] || die 'Invalid archive checksum file.'
  (cd "$work" && printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --strict)
}

validate_release() {
  sudo test -f "$1/release.mjs" && sudo test -f "$1/apps/api/src/main.mjs" ||
    die 'Archive is missing the server launcher or API.'
}

stage_release() {
  [[ ! -e $release && ! -L $release ]] ||
    die "Release directory already exists: $release. To use a staged release, run activate."
  work=$(mktemp -d)
  download_archive
  release_stage=$(sudo mktemp -d "$releases/.incoming.XXXXXXXX")
  # Do not inherit a restrictive operator umask for files the service must read.
  sudo bash -c 'umask 022; exec tar --no-same-owner --no-same-permissions -xzf "$1" -C "$2"' \
    bash "$work/$archive" "$release_stage"
  validate_release "$release_stage"
  sudo test ! -e "$release_stage/$marker" && sudo test ! -L "$release_stage/$marker" ||
    die 'The archive unexpectedly contains a staging marker.'
  sudo install -m 0444 -- /dev/null "$release_stage/$marker"
  sudo chmod 0755 -- "$release_stage"
  # Publish the staging marker and all release files in a single rename.
  sudo mv -T -- "$release_stage" "$release"
  release_stage=
}

validate_staged_release() {
  local entry owner mode
  [[ -d $release && ! -L $release && -f $release/$marker && ! -L $release/$marker ]] ||
    die "No staged release for run $run_id. Run stage first."
  for entry in "$release" "$release/$marker"; do
    read -r owner mode <<< "$(stat -c '%u %a' -- "$entry")"
    [[ $owner == 0 && $mode =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 022) == 0 )) ||
      die 'The staged release and its marker must be owned by root and not writable by group or others.'
  done
  validate_release "$release"
}

maintain_host_settings() {
  # Do not execute the candidate archive as root before activating it. Migrate only the
  # public settings this script understands; leave database and private keys untouched.
  if sudo test -f "$release/apps/web/dist/client/pathmark-public.cjs"; then
    local source
    source=$(cat <<'JS'
import { lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';
const [file, legacyFile, origin, operator, email, region] = process.argv.slice(1);
const stat = lstatSync(file);
if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
  console.error('Use a root-owned, private server.env file before activating this release.');
  process.exit(1);
}
const original = readFileSync(file, 'utf8');
const existing = parseEnv(original);
let legacy = {};
try {
  legacy = JSON.parse(readFileSync(legacyFile, 'utf8')) ?? {};
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const missing = (key) => !existing[key]?.trim();
const inputs = {
  WEB_ORIGIN: existing.WEB_ORIGIN?.trim() ? existing.WEB_ORIGIN : origin || (typeof legacy.webOrigin === 'string' ? legacy.webOrigin : ''),
  OPERATOR_NAME: existing.OPERATOR_NAME?.trim() || operator.trim(),
  CONTACT_EMAIL: existing.CONTACT_EMAIL?.trim() || email.trim(),
  OSM_IMPORT_REGION: existing.OSM_IMPORT_REGION?.trim() ? existing.OSM_IMPORT_REGION :
    region || (typeof legacy.osmImportRegion === 'string' ? legacy.osmImportRegion : ''),
};
const prompts = {
  WEB_ORIGIN: 'Public HTTPS origin: ',
  OPERATOR_NAME: 'Public operator name: ',
  CONTACT_EMAIL: 'Public contact email: ',
  OSM_IMPORT_REGION: 'Geofabrik region, e.g. continent/region: ',
};
const pending = Object.keys(inputs).filter(key => !inputs[key]);
if (pending.length && process.stdin.isTTY) {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try { for (const key of pending) inputs[key] = (await prompt.question(prompts[key])).trim(); }
  finally { prompt.close(); }
}
const required = Object.keys(inputs).filter(key => !inputs[key]);
if (required.length) {
  console.error(`Missing ${required.join(', ')}. Run the updater interactively or set ${required.map(key => 'PATHMARK_' + key).join(', ')}.`);
  process.exit(1);
}
const fail = (key) => { console.error(`Invalid ${key}. Check the host settings before activating this release.`); process.exit(1); };
const url = URL.parse(inputs.WEB_ORIGIN);
if (!url || url.protocol !== 'https:' || url.origin !== inputs.WEB_ORIGIN) fail('WEB_ORIGIN');
if (inputs.OPERATOR_NAME.length > 200 || [...inputs.OPERATOR_NAME].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) fail('OPERATOR_NAME');
if (inputs.CONTACT_EMAIL.length > 254 || !/^[a-z\d.!#$%&'*+/=^_`{|}~-]+@[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z\d]+$/i.test(inputs.CONTACT_EMAIL)) fail('CONTACT_EMAIL');
if (inputs.OSM_IMPORT_REGION.length > 160 || !/^[a-z0-9]+(?:[-_/][a-z0-9]+)*$/.test(inputs.OSM_IMPORT_REGION)) fail('OSM_IMPORT_REGION');
const lines = Object.entries(inputs).filter(([key]) => missing(key)).map(([key, value]) => {
  const quote = ['"', "'"].find(q => !value.includes(q) && (q === "'" || !value.includes('\\')));
  if (!quote) fail(key);
  return `${key}=${quote}${value}${quote}\n`;
});
if (lines.length) {
  const stage = mkdtempSync(join(dirname(file), '.site-settings-'));
  const replacement = join(stage, 'server.env');
  try {
    writeFileSync(replacement, original + (original.endsWith('\n') ? '' : '\n') + lines.join(''), { flag: 'wx', mode: 0o600 });
    if (readFileSync(file, 'utf8') !== original) throw new Error('Host settings changed during update. Try again.');
    renameSync(replacement, file);
  } finally { rmSync(stage, { recursive: true, force: true }); }
  console.log('Saved missing Pathmark host settings.');
}
JS
    )
    sudo "$node" --input-type=module -e "$source" "$config" "$previous/release-config.json" \
      "${PATHMARK_WEB_ORIGIN-}" "${PATHMARK_OPERATOR_NAME-}" "${PATHMARK_CONTACT_EMAIL-}" \
      "${PATHMARK_OSM_IMPORT_REGION-}"
  fi
}

prepare_activation() {
  link_stage=$(sudo mktemp -d "$root/.update.XXXXXXXX")
  sudo ln -s -- "$release" "$link_stage/current"
  sudo install -d -m 0700 -o root -g root -- "$backups"
}

stop_and_back_up() {
  local suffix
  if sudo systemctl is-active --quiet "$service"; then restart_previous=1; fi
  sudo systemctl stop "$service"
  sudo test -f "$database" && sudo test ! -L "$database" ||
    die "Expected a regular database file at $database."
  backup_stage=$(sudo mktemp -d "$backups/.incoming.XXXXXXXX")
  backup=$backups/before-$(date -u +%Y%m%dT%H%M%S%N)-run-$run_id-${backup_stage##*.}.sqlite
  # Copy the stopped database and any recovery journals first. Opening a WAL database
  # as root can otherwise create root-owned sidecars next to the live database.
  sudo cp -- "$database" "$backup_stage/source.sqlite"
  for suffix in -wal -journal; do
    if sudo test -s "$database$suffix"; then
      sudo cp -- "$database$suffix" "$backup_stage/source.sqlite$suffix"
    fi
  done
  sudo "$node" --disable-warning=ExperimentalWarning --input-type=module - "$backup_stage" <<'JS'
import { backup, DatabaseSync } from 'node:sqlite';
const [stage] = process.argv.slice(2);
process.umask(0o077);
const db = new DatabaseSync(`${stage}/source.sqlite`);
try { await backup(db, `${stage}/backup.sqlite`); } finally { db.close(); }
JS
  sudo mv -T -- "$backup_stage/backup.sqlite" "$backup"
  printf 'Saved database backup: %s\n' "$backup"
}

switch_release() {
  # Rename a prepared link on the same filesystem rather than unlinking current first.
  sudo mv -Tf -- "$link_stage/current" "$current"
  # Once current points here, this is no longer a pending update or a rollback candidate.
  sudo rm -- "$release/$marker"
  sudo systemctl start "$service"
}

wait_for_health() {
  local deadline remaining code
  printf 'Waiting up to 60 seconds for /health on port %s.\n' "$port"
  deadline=$((SECONDS + 60))
  while (( SECONDS < deadline )); do
    remaining=$((deadline - SECONDS))
    if code=$(curl -q --silent --noproxy '*' --connect-timeout 1 \
        --max-time "$((remaining < 2 ? remaining : 2))" --output /dev/null --write-out '%{http_code}' \
        "http://127.0.0.1:$port/health") && [[ $code == 200 ]] && sudo systemctl is-active --quiet "$service"; then
      ready=1
      break
    fi
    if (( SECONDS < deadline )); then sleep 1; fi
  done
  [[ $ready == 1 ]] || die 'Pathmark did not become healthy before the deadline.'
}

rotate_backups() {
  local listing count name
  # Rotate only after a healthy start; leave older backups alone if the update fails.
  listing=$(sudo find "$backups" -maxdepth 1 -type f -name 'before-*.sqlite' -printf '%f\n' | LC_ALL=C sort -r)
  count=0
  while IFS= read -r name; do
    [[ $name =~ ^before-[0-9]{8}T[0-9]{15}-run-[0-9]+-[[:alnum:]]{8}\.sqlite$ ]] || continue
    count=$((count + 1))
    if (( count > keep )); then sudo rm -- "$backups/$name"; fi
  done <<< "$listing"
}

lock_installation
if [[ $action == stage ]]; then sudo -v; else read_managed_service; fi
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ $action != activate ]]; then stage_release; fi
if [[ $action == stage ]]; then
  printf 'Staged release %s at %s. The running service was not changed.\n' "$run_id" "$release"
  printf 'When ready, run: bash update-server.sh activate %s\n' "$run_id"
  exit 0
fi

# Stop only after the release and replacement link are ready. Back up at activation,
# not at staging, because the previous release can continue writing in the meantime.
validate_staged_release
maintain_host_settings
prepare_activation
stop_and_back_up
switch_release
wait_for_health
rotate_backups
printf 'Pathmark is healthy on release %s. Keeping up to %s database backups.\n' "$run_id" "$keep"
