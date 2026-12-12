# RESULTS

**Scope.** The five held-out ids in HELDOUT.md, and nothing else. One run per configuration
per task, on 12 December 2026:

| Config | What runs | Job folder |
|---|---|---|
| A | Pi pinned to the strongest model in the pool, Gemini 3.5 Flash-Lite, default effort | `runs/A-20261212-100544` |
| B | Pi pinned to the cheapest model, Nemotron 3.5 Lightning (OpenRouter free) | `runs/B-20261212-100603` |
| Best | Pi with the router plugin, engine `rules`, policy 2.2 | `runs/Best-20261212-103649` |

Every figure below comes from those three folders:
`python tools/summarize.py --A runs/A-20261212-100544 --B runs/B-20261212-100603 --Best runs/Best-20261212-103649`
writes `results/summary.md` (the tables below), `results/per_task.csv`, `results/per_call.csv`
and `results/estimates.csv`, and copies Best's decision records, with each task's outcome
attached, to `traces/`. Earlier jobs (the Hydrogen runs, crashed or stopped jobs) stay in
`runs/` and are listed in FAILURES.md; none of them is counted here.

List prices per 1M tokens (POLICY.md): Flash-Lite $0.30 input, $0.03 cached input, $2.50
output; Lightning $0.08, $0.04, $0.20. **Prices paid: $0** (both free tiers).

## Figures

| Config | Passed | Paid $/passed: uncached in | cached in | output | List $/passed: uncached in | cached in | output | Cache hit rate | Median latency per LLM call (s) | Median wall-clock per task (min) | Switches (model changes between calls) | Switch decisions (incl. before call 1) | LLM calls | Refused calls (429/503) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 0/5 | n/a | n/a | n/a | n/a | n/a | n/a | 80.9% | 1.7 | 2.2 | 0 | 0 | 129 | 5 |
| B | 0/5 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | 0.5 | 0.4 | 0 | 0 | 20 | 16 |
| Best | 2/5 | $0.0000 | $0.0000 | $0.0000 | $0.2209 | $0.1707 | $0.1341 | 88.5% | 2.6 | 15.6 | 0 | 5 | 223 | 7 |

"n/a": no task passed, so there is no cost per passed task; B's cache hit rate is n/a because
every B call was refused, so no tokens were processed. The totals behind the per-passed
figures, so each one can be recomputed (cost per passed task = total / passed):

| Config | Passed | Paid total | List total: uncached in | cached in | output | Tokens: uncached in | cached in | output |
|---|---|---|---|---|---|---|---|---|
| A | 0 | $0.0000 | $0.1383 | $0.0587 | $0.1231 | 461,017 | 1,955,043 | 49,247 |
| B | 0 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | 0 | 0 | 0 |
| Best | 2 | $0.0000 | $0.4417 | $0.3414 | $0.2682 | 1,472,474 | 11,380,224 | 107,278 |

Best at list prices: $1.0513 in total, **$0.5257 per passed task** ($0.4417 / 2 = $0.2209,
$0.3414 / 2 = $0.1707, $0.2682 / 2 = $0.1341). A at list prices: $0.3201 in total, no pass.

Definitions (`tools/summarize.py`): cache hit rate = cached input / (cached + uncached input);
latency = Pi's `durationMs` per call, median over all calls of the configuration; wall-clock =
Harbor's agent start to finish per task, median over the five tasks; switches = changes of
model between consecutive LLM calls in a task; switch decisions = decision records marked
`switched` (here one per task: leaving the start tier before the first call); refused calls =
calls whose error contains 429, 503, "rate limit" or "high demand".

## Per task

| Task | A | B | Best |
|---|---|---|---|
| copier-org__copier-2646 | 0: 18 calls, then Google 429 (15 requests per minute) | 0: 4 calls, all refused (OpenRouter `free-models-per-day`) | 0: 5 calls, then Google 429 (input tokens per minute); see below |
| nesquena__hermes-webui-330_interface | 0: 22 calls, then Google 429 | 0: 4 calls, all refused (per day) | 0: 59 calls, no blocking refusal; verifier reward 0 |
| olofk__fusesoc-776_interface | 0: 28 calls, then Google 429 (250,000 input tokens per minute) | 0: 4 calls, all refused (per day) | **1**: 53 calls; 4 refused calls, retried by Pi |
| pyinfra-dev__pyinfra-1679_interface | 0: 32 calls, then Google 429 (input tokens per minute) | 0: 4 calls, connection errors (internet) | **1**: 29 calls, no refusal |
| sigma67__ytmusicapi-909_interface | 0: 29 calls, then Google 429 | 0: 4 calls, all refused (per day) | 0: 77 calls; 2 refused calls, retried; verifier reward 0 |

Wall-clock per task (min): A 0.6, 2.2, 6.1, 2.6, 1.7; B 0.4, 0.3, 0.4, 0.6, 0.4; Best 0.3,
23.3, 15.6, 7.1, 32.5 (same task order as the table).

## Where Best did worse than A

- **Cost.** Best spent $1.05 at list prices against A's $0.32, 3.3 times as much, because its
  tasks ran 223 calls against A's 129: A's tasks were stopped early by refusals.
- **Time.** Median wall-clock per task 15.6 minutes against 2.2. In 108 of Best's 223 calls the
  plugin first waited for the provider's per-minute budget (rule 10b).
- **Latency per call.** 2.6 s against 1.7 s; Best's calls carried longer contexts.
- **copier-org__copier-2646.** Best failed it after 5 calls on Google's per-minute token limit.
  I had started Best while A's job was still using the same Google project; the pacing counts
  only its own task's calls. That is my scheduling error, not a fair comparison on this task.

## What the comparison does and does not show

Best passed 2 tasks and A none, but **both ran every call on the same model, Gemini 3.5
Flash-Lite**. The cheap lane was closed for the whole Best run: OpenRouter's free daily quota
was used up by the morning's runs, so rule 11c sent each task to Flash-Lite before its first
call (the 5 switch decisions) and kept it there (`lane_exhausted_skip`, 30 decisions). Best's
two passes come from how the plugin handles free-tier limits: it waits instead of being refused
(rule 10b) and it does not send calls to a model whose quota is gone (rule 11c). A, plain Pi,
stopped each task at the first per-minute refusal. **Choosing between a cheap and a strong model
was not exercised in these held-out runs**, so these results say nothing about the savings
routing would bring when both models are available.

The decision records show what the policy did on all 223 Best calls: `step_up_on_run_signals`
90, `step_down_needs_ok_streak` 40, `step_up_hold` 33, `lane_exhausted_skip` 30,
`switch_does_not_pay` 25, `min_gap_no_switch` 5. Every record shows that the model Pi reported
after the call is the model the plugin chose (`model_matches_choice: true`, 223 of 223).

## Switch estimates against reported usage

Each decision record holds the plugin's estimate for the option it took and, after the call,
what the provider reported (`estimate_check`; all rows in `results/estimates.csv`). Over the 223
Best decisions: **median prompt-token error 0.3%**; **median predicted / reported list cost
0.7**, so the cost estimate runs about 30% low. Two causes, both visible in the rows:

1. **Cache misses.** 28 calls predicted warm reported 0 cached tokens. Gemini's implicit cache
   does not guarantee a hit, and an uncached Flash-Lite input token costs 10 times a cached one.
2. **Output length.** The estimate uses the task's average output so far; single calls vary
   widely around it. On the first call of a task there is no history: copier's first call was
   predicted at 3,242 prompt tokens and $0.0030, and reported 1,753 tokens and $0.0006.

The same check on the cheap model, from 60 Lightning calls in two earlier jobs on held-out tasks
(not counted in the figures above), gives a median prompt-token error of 0.5% and a median
predicted / reported cost of 0.94: calls predicted warm reported no cache hit on 3 of 60 Lightning
calls and on 28 of 223 Flash-Lite calls. So the estimate is close where the provider's cache behaves as modelled,
and low where it does not (CLAIMS.md #8).

The break-even points in DESIGN.md §4 are computed from the same list prices: a step down to
Lightning pays back after 1 call at a 50K-token prefix, a round trip needs 8 calls, and above a
228K prefix stepping down never pays. The payback check blocked 25 step downs in these runs
(`switch_does_not_pay`), in tasks whose prefixes had grown large.
