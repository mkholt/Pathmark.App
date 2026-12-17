param(
  [ValidateSet('arm64-v8a', 'x86_64', 'armeabi-v7a', 'x86')]
  [string]$Architecture = 'arm64-v8a'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$android = Join-Path $root 'apps/mobile/android'
$before = Get-Location

try {
  Set-Location $root
  if (-not (Test-Path -LiteralPath (Join-Path $android 'gradlew.bat'))) {
    pnpm --filter @pathmark/mobile prebuild
    if ($LASTEXITCODE -ne 0) { throw 'Android CNG failed.' }
  }
  Set-Location $android
  & .\gradlew.bat :app:lintDebug --no-daemon --max-workers=2 --console=plain "-PreactNativeArchitectures=$Architecture"
  if ($LASTEXITCODE -ne 0) { throw 'Android lint failed.' }
} finally {
  Set-Location $before
}
