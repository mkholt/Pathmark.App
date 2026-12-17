#!/usr/bin/env bash
set -euo pipefail

sdk_root=${ANDROID_HOME:?Android SDK setup must set ANDROID_HOME}
sdkmanager 'platforms;android-37.0' 'build-tools;37.0.0' 'ndk;27.1.12297006' "$@"

# Google publishes API 37 as 37.0, but the Expo-generated integer compileSdk can resolve android-37.
platforms="$sdk_root/platforms"
test -f "$platforms/android-37.0/android.jar"
if [[ ! -e "$platforms/android-37" && ! -L "$platforms/android-37" ]]; then
  ln -s android-37.0 "$platforms/android-37"
fi
test -f "$platforms/android-37/android.jar"
