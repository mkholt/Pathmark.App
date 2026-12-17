param([string]$Directory = '')
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $root 'builds/signing'))
if (-not $Directory) { $Directory = Join-Path $allowedRoot 'pathmark-app' }
$Directory = [IO.Path]::GetFullPath($Directory)
# New key creation is explicit and isolated; it cannot overwrite the preserved local key.
if (-not $Directory.StartsWith($allowedRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'New signing keys must live in a new directory under builds/signing.' }
if (Test-Path -LiteralPath $Directory) { throw 'Signing destination already exists. Refusing to replace or reuse key material.' }
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin/keytool.exe'))) { throw 'Set JAVA_HOME to the installed JDK.' }
$ancestor = [IO.Path]::GetDirectoryName($Directory)
while ($ancestor.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
  if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Signing ancestors must not be junctions or symbolic links.' }
  if ($ancestor -eq $root) { break }
  $ancestor = [IO.Path]::GetDirectoryName($ancestor)
}
$ignore = git -C $root check-ignore --no-index -- $Directory
if ($LASTEXITCODE -ne 0) { throw 'Signing destination is not ignored by Git.' }
$names = @('PATHMARK_ANDROID_STORE_PASSWORD','PATHMARK_ANDROID_KEY_PASSWORD')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
  New-Item -ItemType Directory -Path $allowedRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $Directory | Out-Null
  # Remove inherited access on Windows; grant only the current user for the new private directory.
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = Get-Acl -LiteralPath $Directory
  $acl.SetAccessRuleProtection($true, $false)
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.SetAccessRule($rule)
  Set-Acl -LiteralPath $Directory -AclObject $acl
  $password = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  $env:PATHMARK_ANDROID_STORE_PASSWORD = $password
  $env:PATHMARK_ANDROID_KEY_PASSWORD = $password
  $key = Join-Path $Directory 'pathmark.keystore'
  $config = Join-Path $Directory 'signing.json'
  & (Join-Path $env:JAVA_HOME 'bin/keytool.exe') -genkeypair -noprompt -storetype PKCS12 -keystore $key -alias pathmark -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=Pathmark Android' -storepass:env PATHMARK_ANDROID_STORE_PASSWORD -keypass:env PATHMARK_ANDROID_KEY_PASSWORD 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Private key creation failed; preserve the destination for inspection rather than retrying over it.' }
  @{ storeFile=$key; storePassword=$password; keyAlias='pathmark'; keyPassword=$password } | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8
  Write-Output "Created private signing configuration: $config"
  Write-Output 'Back up this key and configuration securely before distribution. No existing key was replaced.'
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
