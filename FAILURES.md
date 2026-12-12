# FAILURES

Every failure of the plugin or its setup seen in my runs this week (tuning and held-out), each
matched to a scenario in PREDICTIONS.md where one fits. Evidence is in `runs/<job>/`;
`python tools/failures_scan.py runs` lists every trial's exception, refusals and rules fired
(`results/failures_scan.md`).

## Predictions scored

Outcomes judged by the "counts as happened if" column of PREDICTIONS.md (committed 9 December,
not edited since). `python tools/brier.py` recomputes the score from these rows.

| Incident | Probability | Happened | Evidence |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall` | 0.85 | Yes | Held-out tasks, job `Best-20261212-094755`: on `olofk__fusesoc-776_interface` the first cheap-lane call was refused with 429 (`free-models-per-day`) and the next decision record moved the task to the strong model (`provider_unavailable_fallback`, call 1), which answered; on `copier-org__copier-2646` a cheap-lane call was refused with 429 (`free-models-per-min`, call 23) and call 24 was moved to the strong model. Both are rows in that job's JSONL traces. The final runs show it again: every B task's calls were refused with `free-models-per-day` (`B-20261212-100603`), and the Best run kept off the closed cheap lane on 30 decisions (`lane_exhausted_skip`). |
| 2 `receipts-say-no-cache` | 0.35 | No | Pi carries both providers' cached counts into the traces: in `Best-20261212-092910`, 19 of 22 Lightning calls report `cacheRead` above 0. In the final Best run, Gemini Flash-Lite calls report cached tokens too: 11,380,224 of 12,852,698 prompt tokens (88.5%). No trace shows 0 where the provider reported a hit, but Harbor runs do not keep the raw provider response, so a hidden 0 cannot be ruled out completely (KNOWN_GAPS.md). |
| 3 `switches-that-never-paid` | 0.10 | No | Prices in POLICY.md were checked against live list prices on the day of each run: Lightning $0.08 / $0.20 (9 Dec), Gemini 4 Hydrogen $1.50 / $7.50 (12 Dec), Gemini 3.5 Flash-Lite $0.30 / $2.50 (12 Dec, Google and Pi model pages). No price differed, so no decision could flip. |

**Brier score: 0.0517** over 3 predictions ((0.85 - 1)² + (0.35 - 0)² + (0.10 - 0)², divided by 3),
below 0.25, the score of answering 0.5 for everything.

Why each prediction landed where it did:

- **1 happened**, for the mechanism I named: OpenRouter's free tier allows 20 requests a minute
  and 50 a day for the whole account, every Pi call counts, and nothing in my plugin counted calls
  across tasks. Two trials that morning used about 40 of the 50; both limits refused calls. What I did not predict was that the
  **strong** lane would run out first: Gemini 4 Hydrogen's free tier allows 20 requests a day
  (failure 2 below).
- **2 did not happen**, because I read usage through Pi, and Pi turns each provider's field into
  one `cacheRead` number. A wrong field name would hide **every** hit from that provider, not
  some of them; Pi reported hits on 88.5% of Flash-Lite prompt tokens and on most Lightning calls. The calls
  predicted warm that reported 0 cached tokens (28 of 223 Flash-Lite calls, 3 of 60 Lightning
  calls) are cache misses, which Google documents as possible for its
  implicit cache; they are not a reading error. The risk I priced at 0.35 was that Pi would not carry one of the two
  provider fields; the traces show it carries both OpenRouter's (19 of 22 Lightning calls) and Gemini's (88.5% of Flash-Lite prompt tokens).
- **3 did not happen**: no list price in my pool changed this week, as I expected.

## Every failure seen

Jobs in rows 5 and 6 stopped before Harbor wrote a job folder, so their only evidence is the
console error quoted in the row. Every other job named here is in `runs/`.

| # | When, job | What happened | Cause (mechanism) | Matches | What I changed |
|---|---|---|---|---|---|
| 1 | 11 Dec, `Best-20261211-144934` (hello-world) | `AgentSetupTimeoutError` after 1,800 s | Harbor installs Node and Pi (about 100 MB) inside every task container; over a 2 Mbps link, sharing the line with image downloads, this took over 30 minutes | None: not predicted | `run.ps1` gives agent setup 60 minutes (`-SetupTimeoutMultiplier 10`) and runs one task at a time |
| 2 | 12 Dec 09:14, `A-20261212-091425` | Tasks `copier-org__copier-2646` and `olofk__fusesoc-776_interface` ended after 10 calls each, reward 0 | Gemini 4 Hydrogen free tier: 429 "limit: 5 ... requests per minute", then 429 "limit: 20 ... requests per day"; Pi pinned to one model has nowhere to go | Same mechanism as incident 1 (free-tier limits), but on the strong lane, so not counted as incident 1 | Strong model changed to Gemini 3.5 Flash-Lite (15 a minute, 500 a day), POLICY.md 2.0 |
| 3 | 12 Dec, `A-20261212-091425`, `Best-20261212-092910` | Harbor itself crashed (`UnicodeDecodeError: 'charmap' codec`) and the job stopped after 2 of 5 tasks | Harbor reads Pi's log with `open()` and no encoding; on Windows that is cp1252, and the log holds UTF-8 text | None: harness setup, not predicted | `run.ps1` sets `PYTHONUTF8=1` |
| 4 | 12 Dec 09:29, `Best-20261212-092910` | copier: a cheap-lane call was refused (429, `free-models-per-min`); rule 11b chose the strong model for the next call, and that call failed with `router: model google/gemini-4-hydrogen not found in Pi's registry`; the task ended, reward 0. olofk failed the same way when it stepped up | Pi 1.5.2's model registry, which the plugin uses to pick a model, has no `gemini-4-hydrogen` entry (plain Pi accepted `-m google/gemini-4-hydrogen`); the plugin has no fallback when a policy model is missing | Incident 1 (the 429 and the move); the registry error was not predicted | The pool moved to Flash-Lite, which the registry has (row 9 shows it resolving); the missing fallback is in KNOWN_GAPS.md |
| 5 | 12 Dec, `Best-20261212-094538`, `Best-20261212-094703` | Harbor refused to start: `environment.mounts.2.read_only: Input should be True` | My first version of rule 11c shared state through a writable mount; Harbor allows only read-only mounts | None: my design error | Each task writes its note to its own trace folder; later tasks read all notes through a read-only view of `runs/` |
| 6 | 12 Dec, `Best-20261212-090407` | "Docker daemon is not running" while Docker was running | Docker was busy extracting the task images; Harbor's daemon check timed out | None: environment | Ran again after the downloads finished |
| 7 | 12 Dec 10:05, `A-20261212-100544` | All 5 tasks ended after 18 to 32 calls, reward 0 | Google free tier, per minute: 429 at 15 requests (copier) or 250,000 input tokens (olofk, pyinfra); Pi sends the whole conversation each call (30K to 60K tokens), so 4 to 8 fast calls fill a minute, and Pi pinned to one model stops | Same mechanism family as incident 1, on the strong lane | Rule 10b in the plugin waits before a call when the minute's request or token budget is full. A is plain Pi by definition, so A stays as it ran |
| 8 | 12 Dec 10:06, `B-20261212-100603` | All 5 tasks: 4 calls each, all refused, reward 0 | OpenRouter `free-models-per-day`: the morning's runs had used the account's free quota; on pyinfra the internet dropped (DNS errors) | Incident 1 | None for B (plain Pi). Rule 11c keeps the plugin off a model whose daily quota is gone |
| 9 | 12 Dec 09:47, `Best-20261212-094755` | copier: after a per-minute 429 on Lightning, rule 11b moved the next call to Flash-Lite, which answered HTTP 400 "Function call is missing a thought_signature" | Gemini 3 and later require their own signature on earlier tool calls; Nemotron's tool calls have none | None: not predicted; it is the hidden-reasoning loss in DESIGN.md §5 | `addMissingThoughtSignatures()` in `before_provider_request` adds Google's documented placeholder; job stopped and rerun as `Best-20261212-103649` |
| 10 | 12 Dec 10:36, `Best-20261212-103649`, copier | 5 calls, then Google 429 "input tokens per minute", reward 0 | I started Best while A's job still used the same Google project; the pacing counts only its own task's calls | None: my scheduling error | Configurations that share a provider run one after another (README) |
| 11 | `Best-20261212-103649`, olofk and sigma67 | 4 and 2 refused calls inside the tasks; Pi retried them and the tasks went on (olofk passed) | Refusals between the plugin's pacing windows | Not counted as incident 1 (strong lane) | None |
| 12 | `Best-20261212-103649`, nesquena and sigma67 | Reward 0 after 59 and 77 calls, with no blocking refusal | Flash-Lite did not solve these tasks | Not a plugin failure | None |
