# KNOWN_GAPS

Every gap I know of. Each one limits what CLAIMS.md can say.

## About the evidence

1. **Five tasks, one run each.** Each configuration ran once on each of the 5 held-out tasks.
   There is no pass^k and no confidence interval. A difference of one task between A, B and
   Best can be luck.
2. **The prices we paid are 0.** Both models ran on free tiers, so every "cost at the prices
   paid" figure is $0.00. The cost comparisons use list prices from POLICY.md. They show what
   the same tokens would cost on a paid account, not what Copperline was charged.
3. **Free-tier limits can fail a task.** OpenRouter's free tier allows 50 requests a day
   (1,000 after buying credits) and Gemini's free tier sometimes answers 503 "high demand".
   A task that failed because of a refusal is counted as failed, not removed. FAILURES.md says
   which failures had refusals in them.
4. **Tuning was thin.** Before the held-out runs, the plugin was tested on Harbor's
   hello-world task and in an offline simulation (`tests/simulate.ts`). It was not tuned on
   other SWE-rebench tasks: slow internet made each task image (about 1.3 GB) take a long time
   to download.

## About the plugin

5. **Engine weights are set by hand.** The `score` engine's weights and the `rules` thresholds
   were chosen by reasoning, not fitted to data.
6. **The switch estimate is approximate.** New tool output is counted as characters / 4, and
   the cache is assumed warm for a fixed time after each call (Flash-Lite 180 s, Lightning
   300 s). Gemini's implicit cache does not guarantee a hit even when warm. Each record's
   `estimate_check` shows how far the estimate was from what the provider reported.
7. **The placeholder thought signature is untested on a real task.** A switch from Nemotron to
   Gemini failed with HTTP 400 until the plugin added Google's placeholder signature (FAILURES.md
   row 9). The held-out run had no mid-task switch, so the fix ran only in `tests/simulate.ts`,
   and Google says the placeholder lowers answer quality.
8. **"High" effort is not the same on both models.** Pi maps the effort level to each
   provider's own setting.
9. **The sensitive-path floor was not exercised on held-out tasks:** no task touched `payments/`
   or `auth/`. It is tested only in the simulation.
10. **The sub-task tool was not used.** `delegate_subtask` is offered to the model, and no
    held-out run called it, so sub-task routing is tested only in the simulation.
11. **The receipt's "same calls on A's model" figure is an estimate.** It re-prices Best's
    tokens at Flash-Lite's list prices with the same cache split. It is not a measured run.
12. **Which model ran** is read from Pi's log and checked against the decision records. When Pi
    logs the virtual name `router/auto`, `tools/summarize.py` takes the model from the matching
    decision record, by order and only when the counts match.
13. **Latency includes waiting.** Per-call latency is Pi's `durationMs`, which includes
    provider queueing and retries.
14. **The payback check looks one way.** It prices the switch, not coming back: returning to
    Flash-Lite rebuilds its cache, and a round trip pays only if the task stays down about 8
    calls at a 50K-token prefix (DESIGN.md §4). Only the clean-streak and hold rules limit
    round trips.
15. **The cold-cache rule saves little on step ups with this pool.** Lightning is cheap, so a
    warm or cold Lightning cache changes the cost of a step up by about $0.002 at 50K tokens.
16. **The next-call test saw no mid-task change.** Pi reports the real model after each call
    (223 of 223 records match the plugin's choice), but in the held-out run every model choice was
    made before the first call of a task, because the cheap lane was closed.
17. **The pool changed on the final day.** Until 12 December the strong model was Gemini 4
    Hydrogen. Its free tier refused the first held-out runs ("limit: 20 ... requests per day",
    and 5 per minute), so the strong model became Gemini 3.5 Flash-Lite (500 a day). Flash-Lite
    is a weaker model than Hydrogen, the policy thresholds were set with Hydrogen in mind, and
    the earlier runs on Hydrogen are kept in `runs/` but left out of RESULTS.md.
18. **B and Best share one free OpenRouter quota (50 requests a day for the account).** Earlier
    runs that morning used most of it, so B's result measures the quota as much as the model.
19. **A refusal can still end a task.** Pi retries a refused call a few times (olofk passed with
    4 refused calls), and the plugin moves the next call to the other model (rule 11b), but when
    the retries run out on both models the task ends. The pacing counts only its own task's
    calls, so another job on the same Google project can still use up the minute (FAILURES.md
    row 10).
20. **Routing between models was not measured on held-out tasks.** The cheap lane was closed
    for the whole Best run, so the held-out results show the limit handling (rules 10b, 11c),
    not cheap/strong routing. The routing logic ran on real tasks only in the earlier
    `Best-20261212-094755` job (24 Lightning calls, 85% cache hit rate), which RESULTS.md leaves out.
21. **Harbor on Windows crashed reading Pi's log** (`UnicodeDecodeError`, cp1252). Two jobs
    stopped part-way; `scripts/run.ps1` now sets `PYTHONUTF8=1`. Those jobs stay in `runs/` and
    are left out of RESULTS.md.
22. **No fallback when a policy model is missing from Pi's model registry.** The plugin resolves
    each model through Pi's registry; when it is missing, the call fails (seen with Gemini 4
    Hydrogen in job `Best-20261212-092910`, FAILURES.md row 4). Flash-Lite and Lightning are both
    in the registry.
23. **After a refused call, the next switch estimate is too low.** The estimate reads the last
    call's reported usage, and a refused call reports 0 tokens, so the prefix collapses to the new
    tool output alone: at the call 24 switch in job `Best-20261212-094755` the estimate used a
    433-token prefix where the call before had about 15,700.
