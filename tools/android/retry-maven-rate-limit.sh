#!/usr/bin/env bash
set -euo pipefail

log=$(mktemp)
trap 'rm -f -- "$log"' EXIT

if "$@" 2>&1 | tee "$log"; then
  exit 0
else
  result=("${PIPESTATUS[@]}")
fi

# Retry only the observed Maven Central rate limit, not lint failures or other errors.
if (( result[1] != 0 )); then
  exit "${result[1]}"
fi
if ! grep -Eq "Could not GET 'https://repo\.maven\.apache\.org/maven2/[^']+'\. Received status code 429 from server:" "$log"; then
  exit "${result[0]}"
fi

# The large Robolectric runtime was rate limited on both attempts. Resolve only that
# module/version from the Maven Central mirror on retry; run the full lint command again.
robolectric='org/robolectric/nativeruntime-dist-compat/1.0.18/nativeruntime-dist-compat-1.0.18.jar'
if grep -Fq "Could not GET 'https://repo.maven.apache.org/maven2/$robolectric'. Received status code 429 from server:" "$log"; then
  printf '\nMaven Central rate limited the Robolectric runtime. Retrying lint with the mirror for that dependency.\n' >&2
  "$@" --init-script "$(dirname -- "${BASH_SOURCE[0]}")/robolectric-maven-mirror.init.gradle"
  exit 0
fi

printf '\nMaven Central rate limited the dependency download. Retrying the same command once in 60 seconds.\n' >&2
sleep 60
"$@"
