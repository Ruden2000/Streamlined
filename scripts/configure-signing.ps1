<#
  Turns on Authenticode signing (Azure Artifact Signing) for the Windows build.

  Called from the release workflow before the Tauri build. When signing is set
  up it writes src-tauri/tauri.windows.conf.json, which Tauri merges into
  tauri.conf.json on Windows, adding bundle.windows.signCommand. Tauri then
  signs app.exe and both installers DURING the build — that ordering matters:
  the updater's .sig is computed afterwards over the signed installer, so the
  in-app updater keeps working. Signing the files after the build would
  invalidate every update signature.

  Until the Azure account exists this does nothing and the build stays
  unsigned, exactly as before.

  Reads (from the workflow environment):
    AZURE_CLIENT_ID   secret — presence means "signing is set up"
    SIGN_ENDPOINT     repo variable, e.g. https://eus.codesigning.azure.net
    SIGN_ACCOUNT      repo variable, the Artifact Signing account name
    SIGN_PROFILE      repo variable, the certificate profile name
  The client secret and tenant id are read by artifact-signing-cli itself.

  Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param(
  [switch] $SkipInstall,                       # tests: don't cargo-install the CLI
  [string] $ConfigPath = (Join-Path (Split-Path -Parent $PSScriptRoot) "src-tauri\tauri.windows.conf.json")
)
$ErrorActionPreference = "Stop"

function Set-Output([string] $name, [string] $value) {
  if ($env:GITHUB_OUTPUT) { Add-Content -Path $env:GITHUB_OUTPUT -Value "$name=$value" }
}

$missing = @()
if (-not $env:AZURE_CLIENT_ID) { $missing += "AZURE_CLIENT_ID (secret)" }
if (-not $env:SIGN_ENDPOINT)   { $missing += "ARTIFACT_SIGNING_ENDPOINT (variable)" }
if (-not $env:SIGN_ACCOUNT)    { $missing += "ARTIFACT_SIGNING_ACCOUNT (variable)" }
if (-not $env:SIGN_PROFILE)    { $missing += "ARTIFACT_SIGNING_PROFILE (variable)" }

if ($missing.Count -gt 0) {
  Write-Output ("Windows code signing is not configured - building unsigned. Missing: " + ($missing -join ", "))
  Set-Output "enabled" "false"
  exit 0
}

# Only plain values may reach the command line Tauri runs.
if ($env:SIGN_ENDPOINT -notmatch '^https://[a-z0-9\-]+\.codesigning\.azure\.net/?$') {
  throw "ARTIFACT_SIGNING_ENDPOINT doesn't look like an Artifact Signing endpoint: '$env:SIGN_ENDPOINT'"
}
foreach ($pair in @(@("ARTIFACT_SIGNING_ACCOUNT", $env:SIGN_ACCOUNT), @("ARTIFACT_SIGNING_PROFILE", $env:SIGN_PROFILE))) {
  if ($pair[1] -notmatch '^[A-Za-z][A-Za-z0-9\-]{2,99}$') { throw "$($pair[0]) has unexpected characters: '$($pair[1])'" }
}

if (-not $SkipInstall) {
  # Pinned so a new upstream release can't silently change how releases are signed.
  cargo install artifact-signing-cli --version 0.11.0 --locked
  if ($LASTEXITCODE -ne 0) { throw "Installing artifact-signing-cli failed" }
}

$endpoint = $env:SIGN_ENDPOINT.TrimEnd("/")
$cmd = "artifact-signing-cli -e $endpoint -a $($env:SIGN_ACCOUNT) -c $($env:SIGN_PROFILE) -d Streamlined %1"
$json = @{ bundle = @{ windows = @{ signCommand = $cmd } } } | ConvertTo-Json -Depth 5

# UTF-8 without a byte-order mark: a BOM can trip strict JSON parsers.
[IO.File]::WriteAllText($ConfigPath, $json, (New-Object Text.UTF8Encoding $false))
Write-Output "Windows code signing enabled ($($env:SIGN_ACCOUNT) / $($env:SIGN_PROFILE))."
Set-Output "enabled" "true"
