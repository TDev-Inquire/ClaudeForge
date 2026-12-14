# Checks each step of the forge-discord setup and says which one is next.
# Run it in a normal PowerShell (the Claude app's own shell sees a private copy of %APPDATA%).
# Reads only: changes nothing, sends nothing anywhere but 127.0.0.1.
$ErrorActionPreference = 'Continue'
$next = $null
function Step($n, $ok, $text) {
    $mark = if ($ok) { 'OK  ' } else { 'TODO' }
    Write-Host "[$n] $mark $text"
    if (-not $ok -and -not $script:next) { $script:next = $n }
}

# 1. BetterDiscord's files
$asar = Join-Path $env:APPDATA 'BetterDiscord\data\betterdiscord.asar'
$hasAsar = (Test-Path $asar) -and ((Get-Item $asar).Length -gt 100000)
Step 1 $hasAsar ("BetterDiscord files " + $(if ($hasAsar) { "at $asar" } else { 'missing' }))

# 2. Discord loads BetterDiscord
$app = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Discord') -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
$idx = if ($app) { Get-ChildItem $app.FullName -Recurse -Filter index.js -ErrorAction SilentlyContinue | Where-Object { $_.Directory.Name -eq 'discord_desktop_core' } | Select-Object -First 1 }
$patched = $idx -and ((Get-Content $idx.FullName -Raw) -match 'betterdiscord\.asar')
$backup = $idx -and (Test-Path "$($idx.FullName).bak-before-bd")
Step 2 $patched ("Discord " + $(if ($app) { $app.Name } else { 'not found' }) + $(if ($patched) { ' loads BetterDiscord' } else { ' does not load BetterDiscord (new Discord version? run install-betterdiscord.ps1 again)' }) + $(if ($backup) { '; original loader backed up' } else { '' }))

# 3. ForgeSpeakers in BetterDiscord's plugins folder, same version as this repo
$installed = Join-Path $env:APPDATA 'BetterDiscord\plugins\ForgeSpeakers.plugin.js'
$repo = Join-Path $PSScriptRoot '..\betterdiscord\ForgeSpeakers.plugin.js'
$ver = { param($f) (Select-String -Path $f -Pattern '@version\s+(\S+)' -ErrorAction SilentlyContinue).Matches[0].Groups[1].Value }
$have = if (Test-Path $installed) { & $ver $installed } else { $null }
$want = & $ver $repo
Step 3 ($have -eq $want) ("ForgeSpeakers " + $(if ($have) { "$have installed" } else { 'not installed' }) + $(if ($have -and $have -ne $want) { " (this repo has ${want}: install again)" } else { '' }))

# 4. Turned on in Discord
$on = $false
foreach ($rel in 'stable', 'ptb', 'canary') {
    $pj = Join-Path $env:APPDATA "BetterDiscord\data\$rel\plugins.json"
    if (Test-Path $pj) { try { if ((Get-Content $pj -Raw | ConvertFrom-Json).ForgeSpeakers -eq $true) { $on = $true } } catch {} }
}
Step 4 $on ("ForgeSpeakers " + $(if ($on) { 'turned on in Discord' } else { 'not turned on yet (User Settings > BetterDiscord > Plugins)' }))

# 5. The handshake: the Transcriber's helper is up and ForgeSpeakers has asked it lately
$bf = Join-Path $env:USERPROFILE '.claudeforge\transcriber\discord-bridge.json'
$shake = $false
$why = 'the Transcriber is not running (open it in Claude: /transcribe)'
if (Test-Path $bf) {
    try {
        $b = Get-Content $bf -Raw | ConvertFrom-Json
        $r = Invoke-RestMethod "http://127.0.0.1:$($b.port)/status" -Headers @{ 'X-Forge-Token' = $b.token } -TimeoutSec 3
        if ($null -ne $r.plugin_seen -and $r.plugin_seen -lt 10) { $shake = $true; $why = "ForgeSpeakers answered $($r.plugin_seen) s ago; recording: $($r.recording)" }
        else { $why = 'the Transcriber is up, but ForgeSpeakers has not checked in (is it on, and Discord open?)' }
    } catch { $why = 'the Transcriber did not answer (stale bridge file? /transcribe quit, then /transcribe)' }
}
Step 5 $shake ("Bridge handshake: $why")

if ($next) { Write-Host "NEXT: step $next" } else { Write-Host 'ALL DONE' }
