param(
  [string]$Architectures = 'arm64-v8a',
  [string]$SigningPath = '',
  [switch]$Prebuild,
  [switch]$SkipUnitTests
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$mobile = Join-Path $root 'apps/mobile'
$output = Join-Path $root 'builds/android'
if (-not $SigningPath) { $SigningPath = Join-Path $root 'builds/local-signing/signing.json' }
$SigningPath = [IO.Path]::GetFullPath($SigningPath)
$oldLocation = Get-Location
$names = @(
  'PATHMARK_ANDROID_STORE_FILE'
  'PATHMARK_ANDROID_STORE_PASSWORD'
  'PATHMARK_ANDROID_KEY_ALIAS'
  'PATHMARK_ANDROID_KEY_PASSWORD'
  'EXPO_PUBLIC_BUILD_REVISION'
)
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
  & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE" }
}

function Assert-AndroidToolchain {
  if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin/java.exe'))) {
    throw 'Set JAVA_HOME to a compatible installed JDK.'
  }
  $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
  if (-not $sdk -or -not (Test-Path -LiteralPath $sdk)) {
    throw 'Set ANDROID_HOME to the installed Android SDK.'
  }
}

function Read-ReleaseSigning([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    throw 'Signing configuration is missing. Restore the existing key or explicitly run pnpm android:key:create and select its configuration with -SigningPath; builds never generate a key.'
  }
  $signing = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  if (-not (Test-Path -LiteralPath $signing.storeFile)) {
    throw 'The configured signing key is missing. Do not rotate it silently.'
  }
  foreach ($field in @('storePassword', 'keyAlias', 'keyPassword')) {
    if (-not $signing.$field) { throw 'The signing configuration is incomplete.' }
  }
  return $signing
}

try {
  Assert-AndroidToolchain
  if ($Architectures -notmatch '^(arm64-v8a|x86_64|armeabi-v7a|x86)(,(arm64-v8a|x86_64|armeabi-v7a|x86))*$') { throw 'Invalid architecture selection.' }
  $signing = Read-ReleaseSigning $SigningPath
  $env:PATHMARK_ANDROID_STORE_FILE = $signing.storeFile
  $env:PATHMARK_ANDROID_STORE_PASSWORD = $signing.storePassword
  $env:PATHMARK_ANDROID_KEY_ALIAS = $signing.keyAlias
  $env:PATHMARK_ANDROID_KEY_PASSWORD = $signing.keyPassword
  Set-Location $root
  Invoke-Checked 'pnpm' @('install','--frozen-lockfile')
  if ($SkipUnitTests) {
    Invoke-Checked 'pnpm' @('lint')
    Invoke-Checked 'pnpm' @('format:check')
  } else {
    Invoke-Checked 'pnpm' @('check')
  }

  $revision = git rev-parse HEAD
  if ($LASTEXITCODE -ne 0) { throw 'Cannot identify source revision.' }
  $dirty = [bool](git status --porcelain)
  if (-not $env:EXPO_PUBLIC_BUILD_REVISION) {
    $env:EXPO_PUBLIC_BUILD_REVISION = (git rev-parse --short HEAD) + $(if ($dirty) { '-dirty' } else { '' })
  }
  # Always refresh CNG so package, launcher assets and injected version values cannot go stale.
  # -Prebuild remains accepted for callers of the prior local command.
  Invoke-Checked 'pnpm' @('--filter','@pathmark/mobile','prebuild')
  New-Item -ItemType Directory -Path $output -Force | Out-Null
  Set-Location (Join-Path $mobile 'android')
  $gradleArgs = @('--no-daemon', '--max-workers=2', '--console=plain', "-PreactNativeArchitectures=$Architectures")
  Invoke-Checked '.\gradlew.bat' (@(':app:lintDebug') + $gradleArgs)
  Invoke-Checked '.\gradlew.bat' (@(':app:assembleRelease') + $gradleArgs)

  $apk = Join-Path $output 'pathmark-release.apk'
  $candidate = Join-Path $output 'pathmark-candidate.apk'
  Copy-Item -LiteralPath (Join-Path $mobile 'android/app/build/outputs/apk/release/app-release.apk') -Destination $candidate
  $verified = & (Join-Path $PSScriptRoot 'verify-apk.ps1') -ApkPath $candidate -SigningPath $SigningPath -Architectures $Architectures
  if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($candidate)) -ne $output -or [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($apk)) -ne $output) { throw 'Unsafe generated-APK publish path.' }
  Move-Item -LiteralPath $candidate -Destination $apk -Force
  $digest = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
  "$digest  pathmark-release.apk" | Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Encoding ascii
  Set-Location $root
  $package = Get-Content -LiteralPath (Join-Path $mobile 'package.json') -Raw | ConvertFrom-Json
  $buildInfo = @{
    schemaVersion = 1
    builtAtUtc = [DateTime]::UtcNow.ToString('o')
    package = $verified.package
    versionName = $verified.versionName
    versionCode = $verified.versionCode
    minSdk = $verified.minSdk
    targetSdk = $verified.targetSdk
    certificateSha256 = $verified.certificateSha256
    architectures = $Architectures
    sourceRevision = $revision
    embeddedBuildRevision = $env:EXPO_PUBLIC_BUILD_REVISION
    workingTreeDirty = $dirty
    nodeVersion = (node --version)
    expo = $package.dependencies.expo
    reactNative = $package.dependencies.'react-native'
    apkSha256 = $digest
    signing = 'configured-private-release-key'
    physicalInstallVerified = $false
  }
  $buildInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'build-info.json') -Encoding utf8
  Write-Output "Verified signed Pathmark APK: $apk"
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
  Set-Location $oldLocation
}
