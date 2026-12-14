# Installs (or re-installs after a Discord update) BetterDiscord from its official GitHub release.
# Run it in a normal PowerShell, not from inside the Claude app (its %APPDATA% is a private copy).
# Quit Discord first (tray icon > Quit Discord); reopen it when this finishes.
$ErrorActionPreference = 'Stop'

# Pinned release and its SHA-256, as GitHub publishes it for the release asset.
# To move to a newer BetterDiscord on purpose: read the new release's betterdiscord.asar
# digest on github.com/BetterDiscord/BetterDiscord/releases and change both lines.
$Tag    = 'v1.14.5'
$Sha256 = '2576F2B1DCB3BF5FDC79A5EF137A077543AA9AA0FFCD8337E8C27B8260FC49F3'

$data = Join-Path $env:APPDATA 'BetterDiscord\data'
New-Item -ItemType Directory -Force $data, (Join-Path $env:APPDATA 'BetterDiscord\plugins'), (Join-Path $env:APPDATA 'BetterDiscord\themes') | Out-Null

$url  = "https://github.com/BetterDiscord/BetterDiscord/releases/download/$Tag/betterdiscord.asar"
$asar = Join-Path $data 'betterdiscord.asar'
$part = "$asar.part"
Invoke-WebRequest $url -OutFile $part -UseBasicParsing -Headers @{ 'User-Agent' = 'bd-installer' }
$got = (Get-FileHash -Algorithm SHA256 -LiteralPath $part).Hash
if ($got -ne $Sha256) {
  Remove-Item -LiteralPath $part -Force
  throw "BetterDiscord $Tag did not match its pinned SHA-256 (got $got). Nothing was installed."
}
Move-Item -LiteralPath $part $asar -Force
Write-Host "Downloaded BetterDiscord $Tag to $asar (SHA-256 checked)"

$app = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Discord') -Directory -Filter 'app-*' | Sort-Object Name | Select-Object -Last 1
$idx = Get-ChildItem $app.FullName -Recurse -Filter index.js | Where-Object { $_.Directory.Name -eq 'discord_desktop_core' } | Select-Object -First 1
if (-not $idx) { throw 'Could not find discord_desktop_core\index.js' }
$bak = "$($idx.FullName).bak-before-bd"
$current = Get-Content -Raw -LiteralPath $idx.FullName
# back up Discord's own loader only: never a copy that already loads BetterDiscord
if (-not (Test-Path $bak) -and $current -notmatch 'betterdiscord') { Copy-Item $idx.FullName $bak }
$escaped = $asar -replace '\\', '\\'
Set-Content -LiteralPath $idx.FullName -NoNewline -Encoding utf8 -Value "require(`"$escaped`");`nmodule.exports = require('./core.asar');"
Write-Host "Patched $($idx.FullName)"
Write-Host 'Done. Quit Discord from the tray and reopen it.'
