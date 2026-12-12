# DESIGN: the router plugin (`router/index.ts`)

The plugin adds one model to Pi, `router/auto`. Before **every** LLM call Pi asks its `route()`
which real model to use: cheap (Nemotron 3.5 Lightning, OpenRouter) or strong (Gemini 3.5
Flash-Lite, Google; Gemini 4 Hydrogen until 12 Dec, see POLICY.md rule 1), and at which effort.
Each decision is one JSONL record.

## 1. Engines and their shared interface

Both engines implement `Engine.advise(signals) → {tier, effort, confidence, why}` and **neither
calls an LLM** (`ROUTER_ENGINE=rules|score`). Signals (`readSignals`): failures and failing tests
in the last 6 tool results, edits to one file, turns without progress, clean streak, sensitive
path, task length and words. **rules**: fixed thresholds; **score**: a logistic score with
hand-set weights (`scoreEngine`).

## 2. The policy decides, after the engine (`decide()`)

Order: off switch → direct request → floors from the run and file paths (sensitive path,
step-up hold) → refusal fallback (429/503) → engine advice (confidence ≥ 0.6, or ≥ 0.5 when the
cache is cold) → trouble rules (raise effort first, then step up and hold strong 6 calls) →
latency target → cost ceiling → **the floor, last**, so no engine answer or task text can end
below it → switch checks (at most 6 switches, 2 calls apart; a step down needs 4 clean results
and must pay back within 4 calls; a step up waits for a cold cache unless confidence ≥ 0.8).
A move up to a floor skips the checks. Last, a model whose daily quota is used up (rule 11c) is
skipped while the other is open, and the call waits if the provider's per-minute request or
token budget is full (rule 10b).

## 3. Levels of routing and the context each receives

| Level | Code | Context the model receives |
|---|---|---|
| Session | `route()` | The whole conversation, unchanged. Only model and effort change. |
| Sub-task | `delegate_subtask` tool, `runChild()` | Only its written spec, in a fresh Pi process with its own session. |
| Direct | `request.reason == "direct"` | Pi's compaction request; always cheap, low effort. |

**One change to the outgoing request.** `route()` returns only `{model, thinkingLevel, state}`.
The `before_provider_request` handler (`addMissingThoughtSignatures`) adds Google's documented
placeholder `thoughtSignature: "skip_thought_signature_validator"` to the first function-call
part of each earlier model turn that has none, i.e. tool calls Nemotron made. Without it Gemini 3
rejects the call with HTTP 400 (run `Best-20261212-094755`). Message text, system prompt and
tool list are not changed. The sub-task spec has three fields: `goal`, `known` (paths,
functions, errors, findings so far) and `done_when`; the sub-agent sees nothing else, so `known`
carries what it would otherwise re-discover, and `done_when` tells it when to stop.

## 4. Switch-cost model (`estimateSwitch`, list prices)

`prefix` = last call's input + cached + cache-write + output tokens + new tool characters / 4.
The cache is **warm** if the last call ended less than `cache_ttl_s` ago (Flash-Lite 180 s,
Lightning 300 s) and no compaction followed.
stay = cached x cache_read + (prefix - cached) x input + output x out_price (current model);
switch = prefix x input x cache_write_multiplier + output x out_price (new model, cold);
pays back in ⌈(switch - stay) / (warm call on current - warm call on new)⌉ calls. List prices
(the prices paid were 0); each record's `estimate_check` holds predicted vs reported usage.

**Break-even, with numbers** (list prices; prefix 50K tokens, 2K new, 800 output per call).
Step down: one more call on warm Flash-Lite costs $0.0041; the first call on cold Lightning
$0.0043, then $0.0023 warm, so the switch pays back after 1 call (3 calls at 100K, so it passes
rule 7's 4-call limit; above about 150K it fails it). Step up: $0.0176 on cold Flash-Lite against
$0.0023 (warm) or $0.0043 (cold) on Lightning. The **round trip** is the real cost: coming back
to Flash-Lite rebuilds its cache ($0.0135 at 50K), and each Lightning call saves $0.0018, so a
step down pays only if the task stays down **8 calls** (3 at 20K, 21 at 100K). Lightning's cached
input ($0.04) costs more than Flash-Lite's ($0.03), so above a **228K** prefix a warm Lightning
call costs more than a warm Flash-Lite call and stepping down never pays. The payback check is
one-way; the clean streak and the hold keep round trips rare (KNOWN_GAPS.md).

**Cold cache (rule 7b).** After an idle gap past the TTL, a compaction, the first call or a
sub-task start, staying costs the same as switching, so the gap rule is waived and engine advice
is taken from confidence 0.5; such records carry `cold_cache_switch`. **Compaction** writes a `cache_reset` record (`session_compact`
handler); the next estimate ignores earlier calls, and the summary call goes to the cheap model.

## 5. What each switch loses

(1) The prompt cache: the whole prefix is paid once at full input price. (2) Hidden reasoning:
signed thinking cannot move between providers; Gemini even refuses tool calls without its own
signature, so the plugin sends a placeholder, which Google says lowers quality. (3) A sub-task loses all but its
spec.

## 6. Does a model change take effect at the next LLM call?

Yes: Pi calls `route()` before each call and uses the model it returns. Each record stores the
chosen model and the one Pi reported after the call (`model_matches_choice`); every switch in the
held-out Best run is checked this way. **Result:** mid-task, in job `Best-20261212-094755` the
plugin moved copier to Flash-Lite at call 24 and olofk at call 1, and both calls went to Google;
in the final Best run 223 of 223 records match.

**Off switch and receipt.** `/route off` or `ROUTER_OFF=1` pins A's model; `/route` explains the
last five decisions; `router-receipt.txt` labels A's cost as an estimate.
