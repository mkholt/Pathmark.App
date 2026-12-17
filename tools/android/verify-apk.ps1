param(
  [Parameter(Mandatory=$true)][string]$ApkPath,
  [Parameter(Mandatory=$true)][string]$SigningPath,
  [string]$Architectures = 'arm64-v8a'
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$apk = [IO.Path]::GetFullPath($ApkPath)
$output = [IO.Path]::GetDirectoryName($apk)
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
$buildTools = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $buildTools) { throw 'Android build-tools/apksigner is missing.' }
$certificate = & (Join-Path $buildTools.FullName 'apksigner.bat') verify --verbose --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
$match = [regex]::Match(($certificate -join "`n"), '(?:Signer #1|V[0-9]+(?:\.[0-9]+)? Signer): certificate SHA-256 digest:\s*([a-fA-F0-9]{64})')
if (-not $match.Success) { throw 'Cannot read the APK signing certificate digest.' }
$actualCertificate = $match.Groups[1].Value.ToLowerInvariant()
$signing = Get-Content -LiteralPath $SigningPath -Raw | ConvertFrom-Json
$previousPassword = $env:PATHMARK_VERIFY_STORE_PASSWORD
$publicCertificate = Join-Path $output 'signing-certificate.der'
try {
  $env:PATHMARK_VERIFY_STORE_PASSWORD = $signing.storePassword
  & (Join-Path $env:JAVA_HOME 'bin/keytool.exe') -exportcert -keystore $signing.storeFile -alias $signing.keyAlias -storepass:env PATHMARK_VERIFY_STORE_PASSWORD -file $publicCertificate 2>&1 | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Could not export the expected local public certificate.' }
} finally { $env:PATHMARK_VERIFY_STORE_PASSWORD = $previousPassword }
$expectedCertificate = (Get-FileHash -LiteralPath $publicCertificate -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualCertificate -ne $expectedCertificate) { throw 'APK is NOT signed with the configured signing key. Refusing a debug/different-key artifact.' }

# R8 shortens res/ file paths; validate resource-table names, not source filenames.
$resources = & (Join-Path $buildTools.FullName 'aapt.exe') dump resources $apk
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect compiled APK resources.' }
foreach ($icon in @('ic_launcher','ic_launcher_round','ic_launcher_foreground','ic_launcher_monochrome')) {
  if (-not (($resources -join "
").Contains('dk.pathmark.app:mipmap/' + $icon + ':'))) { throw ('APK launcher resource is missing: ' + $icon) }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($apk)
try {
  $entries = @($zip.Entries | ForEach-Object { $_.FullName })
  if ($entries -notcontains 'assets/index.android.bundle') { throw 'APK has no embedded JavaScript bundle; refusing a Metro-dependent release.' }
  $actualAbis = @($entries | ForEach-Object { if ($_ -match '^lib/([^/]+)/[^/]+\.so$') { $Matches[1] } } | Sort-Object -Unique)
} finally { $zip.Dispose() }
$expectedAbis = @($Architectures.Split(',') | Sort-Object -Unique)
if (Compare-Object $expectedAbis $actualAbis) { throw ('APK ABI mismatch: requested ' + ($expectedAbis -join ',') + '; found ' + ($actualAbis -join ',')) }

$intermediates = Join-Path $root 'apps/mobile/android/app/build/intermediates'
$manifestPath = Join-Path $intermediates 'packaged_manifests/release/processReleaseManifestForPackage/AndroidManifest.xml'
if (-not (Test-Path -LiteralPath $manifestPath)) {
  $manifestPath = Join-Path $intermediates 'merged_manifests/release/processReleaseManifest/AndroidManifest.xml'
}
if (-not (Test-Path -LiteralPath $manifestPath)) { throw 'Final packaged/merged release manifest is missing.' }
[xml]$manifest = Get-Content -LiteralPath $manifestPath -Raw
$android = 'http://schemas.android.com/apk/res/android'
if ($manifest.manifest.package -ne 'dk.pathmark.app') { throw 'Unexpected APK application package.' }
if ($manifest.manifest.application.GetAttribute('icon',$android) -ne '@mipmap/ic_launcher' -or $manifest.manifest.application.GetAttribute('roundIcon',$android) -ne '@mipmap/ic_launcher_round') { throw 'Unexpected APK launcher icon references.' }
if ($manifest.manifest.application.GetAttribute('debuggable',$android) -eq 'true') { throw 'Release manifest is debuggable.' }
$permissions = @($manifest.SelectNodes('/manifest/uses-permission') | ForEach-Object { $_.GetAttribute('name',$android) })
foreach ($permission in @('ACCESS_BACKGROUND_LOCATION','READ_EXTERNAL_STORAGE','WRITE_EXTERNAL_STORAGE','SYSTEM_ALERT_WINDOW')) {
  if ($permissions -contains ('android.permission.' + $permission)) { throw ('Unexpected unnecessary permission in release: ' + $permission) }
}
foreach ($permission in @('ACCESS_FINE_LOCATION','FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION','RECEIVE_BOOT_COMPLETED','POST_NOTIFICATIONS')) {
  if ($permissions -notcontains ('android.permission.' + $permission)) { throw ('Missing required collection permission: ' + $permission) }
}
$service = @($manifest.SelectNodes('/manifest/application/service') | Where-Object { $_.GetAttribute('name',$android) -eq 'expo.modules.location.services.LocationTaskService' })
if ($service.Count -ne 1 -or $service[0].GetAttribute('exported',$android) -ne 'false' -or $service[0].GetAttribute('foregroundServiceType',$android) -ne 'location') { throw 'Tracking service declaration is missing or unsafe.' }
if (@($manifest.SelectNodes('/manifest/application/*') | Where-Object { $_.GetAttribute('name',$android) -like 'dk.pathmark.spiketracking.*' }).Count -gt 0) { throw 'Removed custom runtime components remain in the APK.' }
$certificate | Set-Content -LiteralPath (Join-Path $output 'certificate.txt') -Encoding utf8
$verification = [ordered]@{
  schemaVersion = 1
  apkSha256 = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
  package = $manifest.manifest.package
  versionName = $manifest.manifest.GetAttribute('versionName',$android)
  versionCode = [int]$manifest.manifest.GetAttribute('versionCode',$android)
  minSdk = [int]$manifest.manifest.'uses-sdk'.GetAttribute('minSdkVersion',$android)
  targetSdk = [int]$manifest.manifest.'uses-sdk'.GetAttribute('targetSdkVersion',$android)
  architectures = $actualAbis
  certificateSha256 = $actualCertificate
  expectedLocalCertificateMatched = $true
  embeddedJsBundle = $true
  launcherResourcesPresent = $true
  permissions = $permissions
  customRuntimeModulePresent = $false
  physicalInstallVerified = $false
}
$verification | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $output 'apk-verification.json') -Encoding utf8
[pscustomobject]$verification
