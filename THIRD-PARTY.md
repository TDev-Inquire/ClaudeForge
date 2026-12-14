# Third-party software and models

This repository holds only ClaudeForge's own code (MIT, see LICENSE), plus the two Anthropic files listed at the end. It contains **no models, no binaries and no copies of anyone else's packages**. The big pieces are downloaded by the optional setup scripts **on your PC, straight from their publishers**. Each download is pinned to an exact version and checked against a fixed SHA-256 or Git revision, so a changed or tampered file is refused. After setup, the helpers run offline (`HF_HUB_OFFLINE=1`, `local_files_only`) and never download anything themselves.

| What | Used by | Downloaded from | License |
|---|---|---|---|
| Whisper large-v3-turbo (CTranslate2 build) | forge-voice, forge-transcriber | Hugging Face `mobiuslabsgmbh/faster-whisper-large-v3-turbo`, pinned revision | MIT (original model: OpenAI Whisper, MIT) |
| Whisper small.en (CPU fallback) | forge-voice | Hugging Face `Systran/faster-whisper-small.en`, pinned revision | MIT |
| Kokoro voice model (`kokoro-v1.0.onnx`, `voices-v1.0.bin`) | forge-voice | GitHub `thewh1teagle/kokoro-onnx` release `model-files-v1.0`, SHA-256 pinned | Apache-2.0 (weights: `hexgrad/Kokoro-82M`); packaging MIT |
| WeSpeaker ResNet34 speaker model | forge-transcriber | GitHub `k2-fsa/sherpa-onnx` release `speaker-recongition-models`, SHA-256 pinned | CC BY 4.0, following its training data, VoxCeleb (Nagrani, Chung, Zisserman). WeSpeaker and sherpa-onnx code: Apache-2.0 |
| BetterDiscord v1.14.5 (optional) | forge-discord | GitHub `BetterDiscord/BetterDiscord` release, SHA-256 pinned | Apache-2.0. **Discord's Terms of Service don't allow client mods**; see forge-discord's README before installing. |
| Python packages | forge-voice (forge-transcriber reuses its environment) | PyPI, through `requirements.lock`, installed with `pip --require-hashes` | faster-whisper, ctranslate2, kokoro-onnx, onnxruntime, sounddevice, webrtcvad-wheels, pycaw, comtypes: MIT. livekit: Apache-2.0. numpy, scipy, soundfile, psutil: BSD. **nvidia-cublas-cu12 and nvidia-cudnn-cu12: NVIDIA's proprietary license**, which pip downloads from NVIDIA's PyPI packages under NVIDIA's terms. |
| Ollama and its models (optional) | forge-transcriber summaries | You install Ollama and pick the models | Ollama: MIT. Each model has its own license. |

## Included here, not ours

- `themes/*/hooks/make-colors.js` and `make-colors.d.ts` are Anthropic's, from Claude Code's mod tooling, whose docs tell theme authors to copy them into a mod unchanged. They aren't covered by this repository's MIT license, and Anthropic's terms apply to them.
