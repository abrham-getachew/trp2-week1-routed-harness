# Routing policy (Copperline)

This file is the routing policy. The plugin reads the JSON block at the bottom of this file and
nothing else, so what you read here is what runs. A decision engine only gives advice; the rules
below decide. Change a number here and commit it. Every trace starts with a `plugin_loaded`
record that holds this file's `policy_version` and hash, so each decision can be tied to the
exact policy that made it.

## The rules in plain words

1. **Allowed models.** Only the two models listed under `models` may run. `cheap` is
   Nemotron 3.5 Lightning (OpenRouter, list $0.08 in / $0.20 out per 1M). `strong` is Gemini 3.5
   Flash-Lite (Google, list $0.30 in / $2.50 out): 3.75 times dearer on input and 12.5 times on
   output. Anything else is refused, whatever the engine or the task text says.

   *Changed in 2.0 (12 Dec 2026):* `strong` was Gemini 4 Hydrogen. Its free tier allows 5 requests
   a minute and 20 a day (Google's 429 on 12 Dec: "limit: 20 ... requests per day"), and one
   held-out task needs 30 to 60 calls, so it could not run the held-out set at $0. Flash-Lite's
   free tier allows 15 a minute and 500 a day. Hydrogen's prices stay below for the earlier runs.
2. **Start cheap.** A task starts on the `start_tier` model at `start_effort` effort.
3. **Sensitive work has a floor.** If the task text or any edited file path contains one of the
   `sensitive_paths` (for example `payments/` or `auth/`), the task runs on the `strong` model
   from then on. Nothing can push it below that floor: not the engine, not the task text.
4. **Step up when the run itself shows trouble.** Two failed commands in the last six tool
   results, two tool results with failing tests, the same file edited three times, or four turns
   without progress (a successful edit or a passing test run) after the first edit: the floor
   becomes `strong` for the next `step_up_hold_calls` calls. If the task is on `cheap`, the policy
   first raises effort to `high` on the same model (`prefer_effort_change_first`), because that
   keeps the cache; it steps up only if the failures keep growing or a file keeps being re-edited.
5. **Step back down.** After `step_down_ok_streak` tool results in a row without an error, and
   only when the floor allows it, the task may return to `cheap`, but only if the switch pays
   for itself (rule 7). Before that streak, the engine's advice to go down is not followed.
   (Rules 9, 10 and 11b can still move the task down: they are about money, speed and refusals.)
6. **Engine advice needs confidence.** Advice below `engine_min_confidence` is ignored and the
   current model stays.
7. **Every switch is priced first.** Before every call the plugin estimates the next call if it
   stays and if it switches, from the prefix size, whether the cache is still warm and the prices
   below, and writes both numbers to the trace. A voluntary step **down** to the cheaper model
   happens only if it is cheaper now or pays back the cache rebuild within `payback_calls` calls.
   A voluntary step **up** waits for a cold cache (the cheap moment to switch) unless the engine
   is at least `step_up_confidence_override` sure. A floor (rules 3 and 4) overrides both, and the
   trace says so.
7b. **Switch when the cache is already cold.** The cache is cold after an idle gap longer than
   `cache_ttl_s`, after a compaction, on the first call of a task and at the start of a
   sub-task. Then staying costs as much as switching, so: engine advice is taken from
   `cold_switch_min_confidence` (lower than rule 6), the gap of rule 8 does not apply, and a
   step up does not wait. The trace marks such switches with `cold_cache_switch`.
8. **Do not switch too often.** At least `min_calls_between_switches` calls between voluntary
   switches, and at most `max_switches_per_task` voluntary switches per task. A floor (rules 3
   and 4) or a provider refusal (rule 11b) can still move the task.
9. **Cost ceiling.** When the task's spend at list prices reaches `cost_ceiling_usd_per_task`,
   the task stays on the cheapest model its floor allows.
10. **Latency target.** If the median latency of the last three calls on the current model is
    above `latency_target_ms`, the next voluntary decision prefers the other model. It never
    overrides a floor.
10b. **Stay under each provider's per-minute limits.** Before a call, if this task's calls to that
    provider in the last 60 seconds already reach `requests_per_minute` (18 for OpenRouter, whose
    free tier allows 20; 14 for Google, whose Flash-Lite free tier allows 15), or their prompt
    tokens plus this call's expected prompt would pass `input_tokens_per_minute` (230,000 for
    Google, which allows 250,000), the plugin waits until the oldest call is a minute old.
    Waiting a few seconds costs nothing; a refused call can end the task (FAILURES.md).
11. **Housekeeping requests** (compaction summaries) always go to `direct_requests_tier`.
    A compaction rebuilds the prompt, so the plugin treats it as a cache reset.
11b. **Provider refusals.** If the last call on the current model was refused with 429 or 503
    (rate limit, overload), the next call goes to the other model. This never goes below the
    sensitive floor.
11c. **A model whose daily quota is used up is closed for every task.** When a refusal names a
    daily quota ("requests per day", OpenRouter's "free-models-per-day"), the plugin writes that
    model, with the time the quota resets (00:00 UTC for OpenRouter, midnight Pacific for
    Gemini), to `lanes-exhausted.json` in the task's trace folder; every later task reads these
    notes through a read-only view of `runs/`. Until then no call goes to it while
    the other model is open, except that the sensitive floor of rule 3 still holds.
12. **Sub-tasks.** A sub-task handed to a fresh context starts with a cold cache, so it is the
    cheapest moment to choose a model: it gets the engine's advice on its written spec (below
    `engine_min_confidence` it starts on `start_tier`), and the sensitive floor of rule 3 applies
    to the spec.
13. **Off switch.** `/route off` (or `ROUTER_OFF=1`) pins the session to `pinned_model` (the
    model of configuration A) and stops all routing.

## Where each rule lives: the code and the name in the trace

Every decision record has a `rule` field (the rule that decided) and `rules_considered`.
All code is in `router/index.ts`.

| Rule | Code | Name in the trace |
|---|---|---|
| 1 | `findModel()` resolves only `models.cheap` / `models.strong`; engines return a tier, never a model | `chosen.model` |
| 2 | `freshState()` | first record: `previous.tier` = `start_tier` |
| 3 | `readSignals()` sets `sensitiveTouched`; `decide()` sets the floor and applies it last | `sensitive_floor` |
| 4 | `decide()`, trouble block; `route()` sets `holdStrongUntilCall` | `step_up_effort_first`, `effort_raised_waiting`, `step_up_on_run_signals`, `step_up_hold` |
| 5 | `decide()`, switch checks | `step_down_after_ok_streak`, `step_down_needs_ok_streak` |
| 6 | `decide()`, advice block | `engine_advice`; `low_confidence_keep` |
| 7 | `estimateSwitch()`; `decide()`, switch checks | `switch_does_not_pay`, `wait_for_cold_cache`; `floor_overrides_price` |
| 7b | `decide()` (`cold`); `delegate_subtask` | `engine_advice_cold_cache`; `cold_cache_switch` |
| 8 | `decide()`, switch checks | `min_gap_no_switch`, `max_switches_no_switch` |
| 9 | `decide()`, cost ceiling | `cost_ceiling` |
| 10 | `decide()`, latency block | `latency_target` |
| 10b | `paceProvider()`, called at the end of `route()` | `paced_ms` on the record |
| 11 | `decide()` (`reason == "direct"`); `session_compact` handler | `direct_request`; `cache_reset` record |
| 11b | `decide()`, `UNAVAILABLE` check | `provider_unavailable_fallback` |
| 11c | `markExhausted()` in the `message_end` handler; `readExhausted()` and the last block of `decide()` | `lane_exhausted_skip`, `direct_request_lane_exhausted`; `lane_exhausted_no_alternative` |
| 12 | `delegate_subtask` tool, `runChild()` | level `subtask` records |
| 13 | `/route` command, `ROUTER_OFF`; `decide()` first line | `off_switch` |
| (error) | `route()` catch block: the plugin failed, so the call goes to `pinned_model` | `fallback_pinned` |

Prices are US dollars per million tokens. `list` prices are the public list prices used for
every estimate; `paid` prices are what we actually paid (free tiers, so 0).
`cache_ttl_s` is how long we assume a prompt cache stays warm. Sources are in DESIGN.md.

```json
{
  "policy_version": "2.2",
  "models": {
    "cheap":  { "provider": "openrouter", "id": "nvidia/nemotron-3.5-lightning:free" },
    "strong": { "provider": "google",     "id": "gemini-3.5-flash-lite" }
  },
  "pinned_model": "strong",
  "start_tier": "cheap",
  "start_effort": "medium",
  "allowed_efforts": ["low", "medium", "high"],
  "sensitive_paths": ["payments/", "auth/"],
  "engine_min_confidence": 0.6,
  "cold_switch_min_confidence": 0.5,
  "step_up": {
    "failed_commands_in_last_6": 2,
    "failing_test_results_in_last_6": 2,
    "same_file_edits": 3,
    "turns_without_progress": 4
  },
  "step_up_hold_calls": 6,
  "prefer_effort_change_first": true,
  "step_down_ok_streak": 4,
  "step_up_confidence_override": 0.8,
  "payback_calls": 4,
  "min_calls_between_switches": 2,
  "max_switches_per_task": 6,
  "cost_ceiling_usd_per_task": 0.50,
  "latency_target_ms": 45000,
  "requests_per_minute": { "openrouter": 18, "google": 14 },
  "input_tokens_per_minute": { "google": 230000 },
  "direct_requests_tier": "cheap",
  "prices": {
    "openrouter/nvidia/nemotron-3.5-lightning:free": {
      "list": { "input": 0.08, "output": 0.20, "cache_read": 0.04, "cache_write_multiplier": 1.0 },
      "paid": { "input": 0.0,  "output": 0.0,  "cache_read": 0.0,  "cache_write_multiplier": 1.0 },
      "cache_ttl_s": 300
    },
    "google/gemini-3.5-flash-lite": {
      "list": { "input": 0.30, "output": 2.50, "cache_read": 0.03, "cache_write_multiplier": 1.0 },
      "paid": { "input": 0.0,  "output": 0.0,  "cache_read": 0.0,  "cache_write_multiplier": 1.0 },
      "cache_ttl_s": 180
    },
    "google/gemini-4-hydrogen": {
      "list": { "input": 1.50, "output": 7.50, "cache_read": 0.075, "cache_write_multiplier": 1.0 },
      "paid": { "input": 0.0,  "output": 0.0,  "cache_read": 0.0,   "cache_write_multiplier": 1.0 },
      "cache_ttl_s": 180
    }
  }
}
```
