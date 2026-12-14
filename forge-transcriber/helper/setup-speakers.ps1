# The Transcriber: one-time download of the speaker-separation model.
# One file, about 26 MB: WeSpeaker ResNet34 (VoxCeleb), as ONNX, from the
# sherpa-onnx project's release on GitHub. It runs on the CPU with the
# onnxruntime that forge-voice's environment already has; nothing else is installed.
$ErrorActionPreference = 'Stop'
$dir  = Join-Path $env:USERPROFILE '.claudeforge\transcriber\models'
$dest = Join-Path $dir 'speaker.onnx'
$url  = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx'
# SHA-256 as GitHub publishes it for that release asset; a file that doesn't match is never used.
$sha  = 'CE2C5DB3FB2C438F1D58DE35577C951BC27EA0D41EF74968DE4A480A1A59E39B'
New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path $dest) {
  # already here: keep it only if it is still the pinned file
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $dest).Hash -eq $sha) { Write-Output 'SETUP DONE'; exit 0 }
  Write-Output 'The speaker model on disk does not match its pinned SHA-256; fetching it again.'
  Remove-Item -LiteralPath $dest -Force
}
Write-Output 'Downloading the speaker model (about 26 MB)...'
Invoke-WebRequest $url -OutFile "$dest.part" -UseBasicParsing
$got = (Get-FileHash -Algorithm SHA256 -LiteralPath "$dest.part").Hash
if ($got -ne $sha) { Remove-Item -LiteralPath "$dest.part" -Force; throw "The speaker model did not match its pinned SHA-256 (got $got). Nothing was installed." }
Move-Item "$dest.part" $dest -Force
Write-Output 'SETUP DONE'
