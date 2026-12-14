# Copies ForgeSpeakers into BetterDiscord's plugins folder.
# Run it in a normal PowerShell (the Claude app's own shell sees a private copy of %APPDATA%).
$ErrorActionPreference = 'Stop'
$plugins = Join-Path $env:APPDATA 'BetterDiscord\plugins'
if (-not (Test-Path $plugins)) { throw "BetterDiscord isn't installed: $plugins is missing. Run install-betterdiscord.ps1 first." }
$src = Join-Path $PSScriptRoot '..\betterdiscord\ForgeSpeakers.plugin.js'
Copy-Item $src $plugins -Force
$ver = (Select-String -Path $src -Pattern '@version\s+(\S+)').Matches[0].Groups[1].Value
Write-Host "Installed ForgeSpeakers $ver to $(Join-Path $plugins 'ForgeSpeakers.plugin.js')"
Write-Host 'In Discord: User Settings > BetterDiscord > Plugins > turn ForgeSpeakers on (or off and on to load this version).'
