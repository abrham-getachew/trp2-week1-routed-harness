# Tonight on the home PC (about 1.5 hours)

## 1. Setup (30 min)
1. Install Docker Desktop, start it, wait for "Engine running".
2. Install Python 3.12+ (tick "Add to PATH"), then in PowerShell:
   ```powershell
   pip install uv
   python -m uv tool install harbor
   python -m uv tool update-shell
   ```
   Open a new PowerShell: `harbor --version` → write it down.
3. Create a NEW Gemini key (the old one was exposed) and an OpenRouter key.

## 2. Observe cache behaviour (20 min), the "observed" evidence for Realism 5
Pick the cheap model: openrouter.ai/models → filter "free" → copy the id (ends in `:free`).
Pick the strong model id in AI Studio (e.g. the Gemini 4 Hydrogen id).

```powershell
cd <this folder>
$env:OPENROUTER_API_KEY="***"
$env:GEMINI_API_KEY="***"
python tools/observe_cache.py openrouter <cheap-model-id> --calls 6 --gap 20
python tools/observe_cache.py openrouter <cheap-model-id> --calls 6 --gap 20 --session
python tools/observe_cache.py gemini <strong-model-id> --calls 6 --gap 20
```
Send me the printed tables. Raw responses are saved in `interim/observed/`.
Optional, while you do other things: the 11-minute idle test
`python tools/observe_cache.py openrouter <cheap-model-id> --calls 2 --gap 660 --session`

## 3. Harbor smoke test (15 min)
```powershell
harbor run -t hello-world/hello-world -a pi -m google/<strong-model-id>
```

## 4. Fill the [FILL TONIGHT] places
We do this together once you send me the outputs.

## 5. Tomorrow (Wednesday, before 23:00 EAT)
1. Fill the [FILL] places in SOURCES.md and PREDICTIONS.md with tonight's observations.
2. Play each incident yourself; let the baseline agent play → fill `interim/PLAYS.md`.
3. Fill `interim/ADMISSION.md` from the project page.
4. Commit and push; submit repo link + commit. Do not edit PREDICTIONS.md after 23:00 EAT.

Never commit keys or a `.env` file.
