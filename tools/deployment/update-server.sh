#!/usr/bin/env bash
# Run as the operator, not with sudo, so gh uses the operator's credentials.
set -euo pipefail

usage() {
  cat <<'HELP'
Usage:
  bash update-server.sh RELEASE_NUMBER          Stage and activate
  bash update-server.sh latest                  Stage and activate the latest published server release
  bash update-server.sh stage RELEASE_NUMBER     Download, verify and extract only
  bash update-server.sh activate RELEASE_NUMBER  Activate a staged release
  bash update-server.sh update update-server     Fetch a fresh copy of this script

RELEASE_NUMBER is the server workflow run number shown in the release tag.
HELP
}

die() { printf '%s\n' "$*" >&2; exit 1; }

if [[ ${1:-} == --help || ${1:-} == -h ]]; then usage; exit 0; fi
action=deploy
case ${1:-} in
  update) action=self-update; shift ;;
  stage|activate) action=$1; shift ;;
  latest) action=latest ;;
esac
release_number=${1:-}
expected_arg='^[1-9][0-9]*$'
case $action in
  latest) expected_arg='^latest$' ;;
  self-update) expected_arg='^update-server$' ;;
esac
if [[ $# -ne 1 || ! $release_number =~ $expected_arg ]]; then
  usage >&2
  exit 2
fi

repo=${PATHMARK_GITHUB_REPOSITORY:-}
[[ $repo =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ]] ||
  die 'Set PATHMARK_GITHUB_REPOSITORY to the trusted GitHub build repository (owner/name).'

update_self() (
  local script download header
  script=$(readlink -e -- "${BASH_SOURCE[0]}") || die 'Could not locate the running update script.'
  # Use the same directory so the final rename is atomic.
  download=$(mktemp -- "${script%/*}/.update-server.XXXXXXXX") ||
    die "Could not create a temporary file next to $script."
  trap 'rm -f -- "$download"' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  gh api --hostname github.com -H 'Accept: application/vnd.github.raw+json' \
    "repos/$repo/contents/tools/deployment/update-server.sh" > "$download" ||
    die 'Could not download the update script. The current copy was not changed.'
  IFS= read -r header < "$download" && [[ $header == '#!/usr/bin/env bash' ]] && bash -n -- "$download" ||
    die 'The download is not a valid Bash script. The current copy was not changed.'
  chmod --reference="$script" -- "$download" && mv -Tf -- "$download" "$script" ||
    die "Could not replace $script."
  printf 'Updated %s. Review it before running it.\n' "$script"
)

if [[ $action == self-update ]]; then
  update_self
  exit 0
fi

# The release notes distinguish run-number tags from other tags with the same numeric form.
run_number_release='select(.tag_name | test("^pathmark-server-[1-9][0-9]*$"))
  | (.tag_name | ltrimstr("pathmark-server-")) as $number
  | select((.body // "") | contains("(server workflow run number " + $number + ")."))'

find_latest_release_number() {
  local latest tag
  # The repo-wide Latest can point to a different product. Sort by publication time across all pages.
  latest=$(gh api --hostname github.com --paginate "repos/$repo/releases?per_page=100" --jq ".[] | $run_number_release"'
    | select(.draft == false and .prerelease == false and .published_at != null)
    | select(.assets | any(.name == "pathmark-server.tar.gz" and .state == "uploaded"))
    | select(.assets | any(.name == "pathmark-server-SHA256SUMS.txt" and .state == "uploaded"))
    | [.published_at, .tag_name] | @tsv
  ' | LC_ALL=C sort -r | sed -n '1p') ||
    die 'Could not list server releases. Check GitHub CLI access to the repository.'
  [[ -n $latest ]] || die 'No published run-number server release has both download files. Run Build server archive and try again.'
  tag=${latest#*$'\t'}
  [[ $tag =~ ^pathmark-server-([1-9][0-9]*)$ ]] || die 'GitHub returned an invalid server release tag.'
  printf '%s\n' "${BASH_REMATCH[1]}"
}

if [[ $action == latest ]]; then release_number=$(find_latest_release_number); fi
release_tag=pathmark-server-$release_number
root=/opt/pathmark
releases=$root/releases
current=$root/current
release=$releases/pathmark-$release_number
service=pathmark.service
config=/etc/pathmark/server.env
database=/var/lib/pathmark/pathmark.sqlite
archive=pathmark-server.tar.gz
checksum=pathmark-server-SHA256SUMS.txt
marker=.pathmark-staged-run-number

work= release_stage= link_stage= restart_previous=0
cleanup() {
  local status=$?
  trap - EXIT
  if [[ $status != 0 ]]; then
    if [[ $(readlink -e -- "$current") == "$release" ]]; then
      printf 'Update did not pass readiness. Check: sudo journalctl -u %s -n 50 --no-pager\n' "$service" >&2
      printf 'Previous release: %s\nNo automatic rollback was attempted.\n' "$previous" >&2
    elif [[ $restart_previous == 1 ]] && ! sudo systemctl start "$service"; then
      echo 'Could not restart the previous release. Check the service journal.' >&2
    fi
  fi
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
  local digest filename matched_tag
  if [[ $action != latest ]]; then
    matched_tag=$(gh api --hostname github.com "repos/$repo/releases/tags/$release_tag" \
      --jq "$run_number_release | .tag_name") || die "Could not look up server release $release_tag."
    [[ $matched_tag == "$release_tag" ]] || die "Server release $release_tag does not use a workflow run number."
  fi
  printf 'Downloading server release %s.\n' "$release_tag"
  gh release download "$release_tag" --repo "github.com/$repo" --dir "$work" \
    --pattern "$archive" --pattern "$checksum" || die "Could not download server release $release_tag."
  [[ -f $work/$archive && -f $work/$checksum ]] || die "Server release $release_tag is missing the archive or checksum."
  # Check the exact archive we will extract, not any other filenames in the checksum file.
  read -r digest filename < "$work/$checksum"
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
    die "No staged release for $release_tag. Run stage first."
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
}

stop_service() {
  if sudo systemctl is-active --quiet "$service"; then restart_previous=1; fi
  sudo systemctl stop "$service"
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
      return 0
    fi
    if (( SECONDS < deadline )); then sleep 1; fi
  done
  die 'Pathmark did not become healthy before the deadline.'
}

lock_installation
if [[ $action == stage ]]; then sudo -v; else read_managed_service; fi
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ $action != activate ]]; then stage_release; fi
if [[ $action == stage ]]; then
  printf 'Staged release %s at %s. The running service was not changed.\n' "$release_number" "$release"
  printf 'When ready, run: bash update-server.sh activate %s\n' "$release_number"
  exit 0
fi

# Stop only after the release and replacement link are ready.
validate_staged_release
maintain_host_settings
prepare_activation
stop_service
switch_release
wait_for_health
printf 'Pathmark is healthy on release %s.\n' "$release_number"
