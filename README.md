# The Routed Harness: a cost router for Pi

A Pi plugin that picks, before every LLM call, between a cheap model and a strong model, and
writes down why. Built for 10 Academy TRP2 Week 1 (Copperline).

- Cheap: `openrouter/nvidia/nemotron-3.5-lightning:free` (list $0.08 in / $0.20 out per 1M)
- Strong: `google/gemini-3.5-flash-lite` (list $0.30 in / $2.50 out per 1M). Until 12 Dec it was Gemini 4 Hydrogen; see POLICY.md rule 1.

## Versions

| Part | Version |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` **1.5.2** (pinned in `scripts/run.ps1` and `scripts/install.*`) |
| Harbor | **0.28.0** |
| Agent adapter | Harbor's built-in `pi` agent (`harbor run -a pi`) |
| Dataset | `swe-rebench/swe-rebench-leaderboard` |

## Install the plugin into Pi (one command)

Windows: `powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1`
Linux/macOS: `sh scripts/install.sh`

This installs Pi 1.5.2 and copies `router/index.ts` to `~/.pi/agent/extensions/router/` and
`POLICY.md` to `~/.pi/agent/router-POLICY.md`. Then run `pi --provider router --model auto`.
Harbor runs do not need this step: the run script mounts the plugin into the container.

## Run a configuration through Harbor (one command)

Set the keys in the same window first (never commit them):

```powershell
$env:GEMINI_API_KEY = "..."; $env:OPENROUTER_API_KEY = "..."; cls
powershell -ExecutionPolicy Bypass -File .\scripts\run.ps1 -Config Best -HeldOut
```

- `-Config A` Pi pinned to Gemini 3.5 Flash-Lite, default effort
- `-Config B` Pi pinned to Nemotron 3.5 Lightning
- `-Config Best` Pi with this plugin, engine `rules` (`-Engine score` for the other engine)
- `-HeldOut` runs every id in `HELDOUT.md`; `-Task <name>` runs one task instead
- `-Config Oracle` runs the reference solutions (no LLM; used to pre-pull the images)

Output goes to `runs/<Config>-<timestamp>/`. Before committing run files:
`python tools/scrub_secrets.py runs`.

Run configurations that share a provider **one after another**: A and Best both use Google's
per-minute quota, and B and Best share OpenRouter's daily quota. A and B can run together.
`scripts/pull_images.ps1` downloads the five task images first, one at a time, with retries.

The held-out results in RESULTS.md come from `runs/A-20261212-100544`,
`runs/B-20261212-100603` and `runs/Best-20261212-103649`.

## Turn routing off

`/route off` inside Pi, or set `ROUTER_OFF=1`. The session then stays on Gemini 3.5 Flash-Lite
(configuration A's model). `/route on` turns it back on. `/route` explains the last five
decisions in plain words.

## Build the results

```
python tools/summarize.py --A runs/A-20261212-100544 --B runs/B-20261212-100603 --Best runs/Best-20261212-103649
```

Writes `results/` (per task, per call, switch estimates vs reported usage, summary table) and
copies the Best decision records, with the task outcome attached, to `traces/`. RESULTS.md is
built from `results/summary.md`. Then:

- `python tools/failures_scan.py runs` lists every trial's errors, refusals and rules fired
  (`results/failures_scan.md`, the evidence for FAILURES.md);
- `python tools/brier.py` scores PREDICTIONS.md against the outcomes in FAILURES.md.

## What is in the repository

| Path | What |
|---|---|
| `router/index.ts` | The plugin (one file) |
| `POLICY.md` | The policy, in plain words plus the JSON the plugin reads |
| `DESIGN.md` | How it works (two pages) |
| `HELDOUT.md` | The shared held-out task ids, unchanged |
| `runs/` | Harbor output for A, B and Best on the held-out ids |
| `traces/` | Best decision records, one JSONL file per task |
| `RESULTS.md`, `FAILURES.md`, `CLAIMS.md`, `KNOWN_GAPS.md`, `MEMO.md` | Results and write-ups |
| `PREDICTIONS.md` | Failure predictions as committed at the interim (not edited since) |
| `scripts/` | `install.ps1` / `install.sh`, `run.ps1` (one configuration through Harbor), `pull_images.ps1` |
| `tools/` | `summarize.py` (results), `failures_scan.py`, `brier.py`, `scrub_secrets.py` (removes keys from run files) |
| `tests/simulate.ts` | Offline test with a fake Pi: `bun tests/simulate.ts` |

## Credits

- Pi (Earendil Works) and Harbor are used as published; nothing in them is changed.
- The virtual-model wiring (`pi.registerVirtualModel` with a `route()` function) follows the
  pattern of Pi's example extension `jev-router.ts`. No code was copied from it.
- Everything in `router/`, `scripts/`, `tools/` and `tests/` was written for this project by
  Abrham Getachew, with AI coding assistance (Claude).
- Prices and cache behaviour: Google Gemini API pricing and caching docs, OpenRouter model and
  prompt-caching pages, read 8–9 December 2026.
