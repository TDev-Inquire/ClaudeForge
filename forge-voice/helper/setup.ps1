# forge-voice one-time setup: a private Python environment and the local speech models.
# Everything goes under %USERPROFILE%\.claudeforge\voice (about 3.5 GB).
# Run again any time; it only fetches what is missing or fails its check.
#
# This is the only part of forge-voice that uses the network. Every download is pinned:
#   - Python packages: requirements.lock, exact versions, installed with --require-hashes
#   - Kokoro voice model: SHA-256 checked below
#   - Whisper models: pinned Hugging Face revisions (WHISPER_MODELS in voice_helper.py),
#     whose files Hugging Face checks against their recorded hashes as they download
# After setup the helper runs offline: it loads models with local_files_only and HF_HUB_OFFLINE.
$ErrorActionPreference = 'Stop'
$root   = Join-Path $env:USERPROFILE '.claudeforge\voice'
$venv   = Join-Path $root 'venv'
$models = Join-Path $root 'models'
$py     = Join-Path $venv 'Scripts\python.exe'
New-Item -ItemType Directory -Force $models | Out-Null

if (-not (Test-Path $py)) {
    Write-Output 'Creating the Python environment...'
    $base = (Get-Command python -ErrorAction SilentlyContinue).Source
    if (-not $base) { throw 'Python 3.10 to 3.12 is needed: install it from python.org or the Microsoft Store.' }
    & $base -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'could not create the Python environment' }
}

Write-Output 'Installing speech packages (first time: several minutes)...'
& $py -m pip install --disable-pip-version-check -q --require-hashes -r (Join-Path $PSScriptRoot 'requirements.lock')
if ($LASTEXITCODE -ne 0) { throw 'pip install failed (a package did not match its pinned hash, or this Python version has no wheel for it)' }

# Kokoro v1.0, from the kokoro-onnx project's release; hashes match the copy at
# huggingface.co/fastrtc/kokoro-onnx.
$kokoro = @{
    'kokoro-v1.0.onnx' = '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5'
    'voices-v1.0.bin'  = 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'
}
$release = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0'
foreach ($f in $kokoro.Keys) {
    $dest = Join-Path $models $f
    if ((Test-Path $dest) -and (Get-FileHash $dest -Algorithm SHA256).Hash -eq $kokoro[$f]) { continue }
    Write-Output "Downloading voice model $f..."
    Invoke-WebRequest "$release/$f" -OutFile "$dest.part"
    $got = (Get-FileHash "$dest.part" -Algorithm SHA256).Hash
    if ($got -ne $kokoro[$f]) {
        Remove-Item "$dest.part" -Force
        throw "$f failed its SHA-256 check (got $got): not installed"
    }
    Move-Item "$dest.part" $dest -Force
}

Write-Output 'Fetching the Whisper models (first time: about 2 GB)...'
& $py -c "import sys; sys.path.insert(0, r'$PSScriptRoot'); import voice_helper; voice_helper.fetch_whisper(r'$models')"
if ($LASTEXITCODE -ne 0) { throw 'Whisper download failed' }
Write-Output 'SETUP DONE'
