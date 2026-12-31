<#
.SYNOPSIS
  Build and run Canopy on Windows.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\run.ps1
  powershell -ExecutionPolicy Bypass -File .\run.ps1 --port 8080 --repo C:\Users\you\Obsidian\Vault --subfolder Canopy
  powershell -ExecutionPolicy Bypass -File .\run.ps1 -Rebuild
#>
param(
  [switch]$Rebuild,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CanopyArgs
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$BloodBin = Join-Path $env:LOCALAPPDATA "Programs\Blood\bin"
$HomeBloodBin = Join-Path $HOME ".blood\bin"
if (Test-Path $BloodBin) {
  $env:PATH = "$BloodBin;$env:PATH"
} elseif (Test-Path $HomeBloodBin) {
  $env:PATH = "$HomeBloodBin;$env:PATH"
}

$ExePath = Join-Path $PSScriptRoot "canopy.exe"
if (-not (Test-Path $ExePath) -or $Rebuild) {
  if (-not (Get-Command blood -ErrorAction SilentlyContinue)) {
    throw "Blood compiler not found on PATH. Install Blood first: https://github.com/anomalyco/blood/releases"
  }
  $ver = & blood --version
  Write-Host "Building Canopy with $ver..."
  & blood build -o $ExePath
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}

& $ExePath @CanopyArgs
exit $LASTEXITCODE
