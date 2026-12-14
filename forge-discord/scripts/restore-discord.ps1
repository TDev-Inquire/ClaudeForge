# Undoes BetterDiscord: puts Discord's original loader back from index.js.bak-before-bd.
# Run it in a normal PowerShell with Discord quit (tray icon > Quit Discord).
$ErrorActionPreference = 'Stop'
if (Get-Process Discord -ErrorAction SilentlyContinue) { throw 'Quit Discord first (tray icon > Quit Discord), then run this again.' }
$app = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Discord') -Directory -Filter 'app-*' | Sort-Object Name | Select-Object -Last 1
$idx = Get-ChildItem $app.FullName -Recurse -Filter index.js | Where-Object { $_.Directory.Name -eq 'discord_desktop_core' } | Select-Object -First 1
$bak = "$($idx.FullName).bak-before-bd"
if (-not (Test-Path $bak)) { throw "No backup at $bak. Discord's own updater also restores it: reinstalling Discord gives a clean loader." }
Copy-Item $bak $idx.FullName -Force
Write-Host "Restored $($idx.FullName). Start Discord: it runs without BetterDiscord. Your plugins folder is left as it was."
