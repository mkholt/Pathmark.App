#!/bin/sh
# Run as the Pathmark service account. Publish only complete, validated generations.
set -eu
case "${2:-}" in ''|--index-only) ;; *) exit 2 ;; esac
[ "$#" -ge 1 ] && [ "$#" -le 2 ] || { echo 'Usage: refresh-osm-snapshot.sh /absolute/path/region.osm.pbf [--index-only]' >&2; exit 2; }
case "$1" in
  /*.osm.pbf) destination=$1 ;;
  *) echo 'Provide an absolute .osm.pbf path.' >&2; exit 2 ;;
esac
umask 077
exec 9>"${destination}.refresh.lock"
flock -n 9 || exit 0
# Clean up staging left by a hard interruption. Index and PBF renames stay on the same filesystem.
staging="${destination}.refresh-stage"
rm -rf -- "$staging"
rm -f -- "${destination}.incoming"
mkdir -- "$staging"
trap 'rm -rf -- "$staging"' EXIT
trap 'exit 1' HUP INT TERM
candidate="$staging/region.osm.pbf"
index="${destination}.roads-v1.sqlite"
script_dir=$(dirname -- "$(realpath -- "$0")")
node=${PATHMARK_SNAPSHOT_NODE:-node}

build_index() {
  echo 'Building the regional road index.'
  SQLITE_TMPDIR="$staging" "$node" "$script_dir/build-osm-road-index.mjs" "$1" "$staging/roads.sqlite"
}
publish_index() {
  mv -fT -- "$staging/roads.sqlite" "$index"
  printf 'Published regional road index (data as of %s).\n' "$1"
}
timestamp() {
  osmium fileinfo -F pbf -g header.option.osmosis_replication_timestamp "$1"
}
index_current() {
  stamp=$(timestamp "$destination")
  build_index "$destination"
  publish_index "$stamp"
}
if [ "${2:-}" = --index-only ]; then
  index_current
  exit 0
fi

case ${OSM_IMPORT_SNAPSHOT_URL:-} in
  https://?*) ;;
  *) echo 'Set OSM_IMPORT_SNAPSHOT_URL to the HTTPS address of a regional OSM extract.' >&2; exit 2 ;;
esac
set --
if [ -s "$destination" ]; then set -- --time-cond "$destination"; fi
if ! status=$(curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 900 --max-filesize 2147483648 --remote-time \
    --user-agent 'Pathmark scheduled OSM snapshot refresh' --output "$candidate" \
    --write-out '%{http_code}' "$@" -- "$OSM_IMPORT_SNAPSHOT_URL"); then
  echo 'regional snapshot download failed; keeping the current index and file.' >&2
  exit 1
fi
if [ "$status" = 304 ]; then
  if [ ! -s "$index" ]; then index_current; fi
  exit 0
fi
[ "$status" = 200 ] && [ -s "$candidate" ] || exit 1
stamp=$(timestamp "$candidate")
if ! seconds=$(date -u -d "$stamp" +%s 2>/dev/null) || [ -z "$stamp" ]; then
  echo 'Snapshot is missing a valid OSM data timestamp; keeping the current data.' >&2
  exit 1
fi
if [ -s "$destination" ]; then
  previous=$(timestamp "$destination" 2>/dev/null || true)
  if [ -n "$previous" ] && previous_seconds=$(date -u -d "$previous" +%s 2>/dev/null) &&
      [ "$previous_seconds" -gt "$seconds" ] && [ "$previous_seconds" -le "$(($(date -u +%s) + 300))" ]; then
    echo 'Downloaded snapshot is older than the current snapshot; keeping the current data.' >&2
    exit 1
  fi
fi
build_index "$candidate"
# Keep the PBF publish lock compatible with an older API during a release switch or rollback.
# New API readers open the index alone; they see one complete generation via atomic rename.
exec 8>"${destination}.lock"
flock -w 25 8
publish_index "$stamp"
mv -fT -- "$candidate" "$destination"
