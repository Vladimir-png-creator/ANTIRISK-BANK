# Downloads portable Node.js (win-x64, LTS) into .\node — used only when
# node\node.exe was not shipped with the archive.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File get-node.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = Join-Path $root "node"
$nodeExe = Join-Path $target "node.exe"

if (Test-Path -LiteralPath $nodeExe) {
    Write-Host "node\node.exe already present:" (& $nodeExe --version)
    exit 0
}

Write-Host "Looking for the latest Node.js LTS..."
$list = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json" -TimeoutSec 60
$row = $null
foreach ($r in $list) {
    if ($r.lts -and ($r.files -contains "win-x64-zip")) { $row = $r; break }
}
if (-not $row) { Write-Host "[warn] Could not find an LTS build"; exit 1 }
$ver = [string]$row.version
Write-Host "Latest LTS: $ver"

$tmp = Join-Path $env:TEMP ("node-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
$zip = Join-Path $tmp "node.zip"

Write-Host "Downloading node-$ver-win-x64.zip ..."
$ProgressPreference = "SilentlyContinue"
Invoke-WebRequest -Uri "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" -OutFile $zip -UseBasicParsing -TimeoutSec 600

# Verify SHA-256 against the official SHASUMS256.txt
$shas = (Invoke-WebRequest -Uri "https://nodejs.org/dist/$ver/SHASUMS256.txt" -UseBasicParsing -TimeoutSec 60).Content
$want = $null
foreach ($line in ($shas -split "`n")) {
    if ($line -match ([regex]::Escape("node-$ver-win-x64.zip"))) { $want = ($line -split "\s+")[0].Trim().ToLower(); break }
}
$got = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower()
if ($want -and ($want -ne $got)) {
    Write-Host "[warn] SHA-256 mismatch — aborting"; Remove-Item $tmp -Recurse -Force; exit 1
}
Write-Host "SHA-256 OK"

$unzip = Join-Path $tmp "unz"
Expand-Archive -LiteralPath $zip -DestinationPath $unzip -Force
$src = Join-Path $unzip "node-$ver-win-x64"

New-Item -ItemType Directory -Path $target -Force | Out-Null
Copy-Item (Join-Path $src "node.exe") $target -Force
$lic = Join-Path $src "LICENSE"
if (Test-Path -LiteralPath $lic) { Copy-Item $lic $target -Force }

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Installed:" (& $nodeExe --version)
exit 0
