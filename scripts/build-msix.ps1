<#
  Builds the Microsoft Store package (MSIX) for Streamlined.

  The Store re-signs the package itself, so this produces an UNSIGNED .msix
  meant only for upload to Partner Center - never for direct distribution.

  The identity values come from Partner Center (the app's "Product identity"
  page) and must match it exactly. In CI they come from repository variables.

  Example:
    ./scripts/build-msix.ps1 -Exe src-tauri/target/release/app.exe -Version v1.4.3 `
      -IdentityName "12345Name.Streamlined" -Publisher "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" `
      -PublisherDisplayName "Your Name" -OutDir dist-msix

  Works in Windows PowerShell 5.1 and PowerShell 7.
#>
param(
  [Parameter(Mandatory = $true)] [string] $Exe,
  [Parameter(Mandatory = $true)] [string] $Version,
  [Parameter(Mandatory = $true)] [string] $IdentityName,
  [Parameter(Mandatory = $true)] [string] $Publisher,
  [Parameter(Mandatory = $true)] [string] $PublisherDisplayName,
  [string] $OutDir = "dist-msix"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

# The Store wants a four-part version whose last part is 0.
$v = $Version.TrimStart("v")
if ($v -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 1.4.3 (got '$Version')" }
$msixVersion = "$v.0"

if (-not (Test-Path $Exe)) { throw "App executable not found: $Exe" }
if ($Publisher -notmatch '^CN=') { throw "Publisher must be the 'CN=...' value from Partner Center (got '$Publisher')" }

# Newest installed Windows SDK that ships makeappx.exe
$kits = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin"
$makeappx = Get-ChildItem $kits -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '^\d+(\.\d+){3}$' } |
  Sort-Object { [version]$_.Name } -Descending |
  ForEach-Object { Join-Path $_.FullName "x64\makeappx.exe" } |
  Where-Object { Test-Path $_ } |
  Select-Object -First 1
if (-not $makeappx) { throw "makeappx.exe not found - install the Windows 10/11 SDK" }

$stage = Join-Path ([IO.Path]::GetTempPath()) ("streamlined-msix-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path (Join-Path $stage "Assets") | Out-Null
try {
  Copy-Item $Exe (Join-Path $stage "app.exe")
  foreach ($logo in @("StoreLogo.png", "Square44x44Logo.png", "Square150x150Logo.png")) {
    Copy-Item (Join-Path $root "src-tauri\icons\$logo") (Join-Path $stage "Assets\$logo")
  }

  $manifest = [IO.File]::ReadAllText((Join-Path $root "packaging\msix\AppxManifest.xml"))
  $manifest = $manifest.Replace("__IDENTITY_NAME__", [Security.SecurityElement]::Escape($IdentityName))
  $manifest = $manifest.Replace("__PUBLISHER_DISPLAY_NAME__", [Security.SecurityElement]::Escape($PublisherDisplayName))
  $manifest = $manifest.Replace("__PUBLISHER__", [Security.SecurityElement]::Escape($Publisher))
  $manifest = $manifest.Replace("__VERSION__", $msixVersion)
  if ($manifest -match '__[A-Z_]+__') { throw "Unfilled token left in the manifest: $($Matches[0])" }
  [IO.File]::WriteAllText((Join-Path $stage "AppxManifest.xml"), $manifest, (New-Object Text.UTF8Encoding $false))

  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  $out = Join-Path (Resolve-Path $OutDir).Path "Streamlined_${v}_x64.msix"
  & $makeappx pack /d $stage /p $out /o
  if ($LASTEXITCODE -ne 0) { throw "makeappx failed with exit code $LASTEXITCODE" }
  Write-Output "Built $out"
}
finally {
  Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
}
