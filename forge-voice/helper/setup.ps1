# forge-voice one-time setup: a private Python environment and the local speech models.
# Everything goes under %USERPROFILE%\.claudeforge\voice (about 3.5 GB).
# Run again any time; it only fetches what is missing or fails its check.
#
# This is the only part of forge-voice that uses the network. Every download is pinned:
#   - Python packages: requirements.lock, exact versions, installed with --require-hashes
#   - Kokoro voice model: SHA-256 checked below
#   - Whisper models: pinned Hugging Face revisions, and every file checked against its
#     SHA-256 (WHISPER_MODELS and WHISPER_SHA256 in voice_helper.py)
# After setup the helper runs offline: it loads models with local_files_only and HF_HUB_OFFLINE.
#
# Python always runs with -I (isolated: no current folder or user site on sys.path, PYTHON*
# variables ignored) from inside our own folder, so nothing planted where this was started
# from can be imported. Paths reach Python as arguments, never pasted into code.
$ErrorActionPreference = 'Stop'
$root   = Join-Path $env:USERPROFILE '.claudeforge\voice'
$venv   = Join-Path $root 'venv'
$models = Join-Path $root 'models'
$py     = Join-Path $venv 'Scripts\python.exe'
New-Item -ItemType Directory -Force $models | Out-Null
Set-Location -LiteralPath $root

if (-not (Test-Path -LiteralPath $py)) {
    Write-Output 'Creating the Python environment...'
    $base = (Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $base) { throw 'Python 3.10 to 3.12 is needed: install it from python.org or the Microsoft Store.' }
    & $base -I -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'could not create the Python environment' }
}

Write-Output 'Installing speech packages (first time: several minutes)...'
& $py -I -m pip install --disable-pip-version-check -q --require-hashes -r (Join-Path $PSScriptRoot 'requirements.lock')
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
    if ((Test-Path -LiteralPath $dest) -and (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -eq $kokoro[$f]) { continue }
    Write-Output "Downloading voice model $f..."
    Invoke-WebRequest "$release/$f" -OutFile "$dest.part"
    $got = (Get-FileHash -LiteralPath "$dest.part" -Algorithm SHA256).Hash
    if ($got -ne $kokoro[$f]) {
        Remove-Item -LiteralPath "$dest.part" -Force
        throw "$f failed its SHA-256 check (got $got): not installed"
    }
    Move-Item -LiteralPath "$dest.part" $dest -Force
}

Write-Output 'Fetching and checking the Whisper models (first time: about 2 GB)...'
& $py -I -c 'import sys; sys.path.insert(0, sys.argv[1]); import voice_helper; voice_helper.fetch_whisper(sys.argv[2])' $PSScriptRoot $models
if ($LASTEXITCODE -ne 0) { throw 'Whisper download or check failed' }
Write-Output 'SETUP DONE'
