# Predictions

Probability that each incident happens in my own runs this week (tuning and held-out runs),
caused by my plugin or its setup. Scored on Saturday against FAILURES.md with a Brier score
(Brier 1950). Committed before Wednesday 20:00 UTC and not edited after.

State of my plugin when I wrote this: design done; no Pi or Harbor runs yet. First provider
observations on 9 December 2026 (raw responses in `interim/observed/`, summarised in SOURCES.md).
Pool: Gemini 4 Hydrogen `gemini-4-hydrogen` (strong, Google direct, free tier) and
`google/gemma-4-31b-it:free` (cheap, OpenRouter free tier; backup route: `gemma-4-31b-it` on my
own Gemini key). List prices: $1.50 / $7.50 against $0.20 / $0.40 per 1M tokens, so the strong
model costs at least 7.5 times the cheap one.

| Incident | Probability | Counts as happened if | Reasons |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall`: the cheap lane stalls on rate limits | **0.85** | In a tuning or held-out run, at least one task has cheap-lane calls rejected with 429, and the task waits, retries or is moved to the strong model because of it. Evidence: 429 rows in my JSONL traces. | Observed on 9 December with almost no traffic: 15 of 15 OpenRouter calls to the free Gemma were refused, at 08:19–08:23 UTC and again at 11:06–11:07 UTC (429, "rate-limited upstream", `limit_source` `upstream_provider_shared_pool`, while my key had used nothing), and 2 of 4 calls to the same model on my own Gemini key were refused (429) at one call every 20 seconds with 11k-token prompts. A Pi task makes one model call per agent step with a prompt of this size, and Harbor runs several trials at once; each Pi session is its own process and my plugin has no shared counter, so my parallel runs add to limits that already bite. Not 1.0: I can lower the risk with one trial at a time and backoff, and the shared pool may be quiet on Saturday. I raised this from 0.60 after the observations. |
| 2 `receipts-say-no-cache`: cached tokens recorded as 0 because of a field name | **0.35** | A trace or receipt shows 0 or no cached tokens for a call whose raw provider response reports cached tokens above 0. | The providers name the field differently (OpenRouter `prompt_tokens_details.cached_tokens`; Gemini REST `usageMetadata.cachedContentTokenCount`, while Google's docs name `total_cached_tokens`). Observed: Gemini sends the field only on a cache hit and leaves it out on a miss (hits on 1 of 4 and 1 of 2 successful identical calls). So a reader that defaults a missing field to 0 is right on most calls, and a wrong field name would hide among normal misses. I have not yet seen a successful OpenRouter response, so that side is unverified. Lower than 0.5 because my logger will read the names I observed and keep the raw usage block next to each record. |
| 3 `switches-that-never-paid`: switch estimates use stale prices | **0.10** | A price in my price table differs from the provider's live list price on the day of a run, and a stay/switch decision in my traces would flip with the right price. | My plugin reads a price table I write by hand, not a refresh job. The only dated change I found (Gemini 3.8 Flash, from 1 January 2027) is outside my pool and my runs. Sources already disagree on the cheap model's list price ($0.09 to $0.20 input per 1M), so I record the price and date I used; at any of those prices the strong model is over 7 times dearer, so a stale cheap price is unlikely to flip a decision. |

The spread is deliberate: incident 1 rests on limits I have already hit with almost no traffic;
incident 2 on a field-name mismatch that my logger design guards against but that the
missing-on-miss behaviour would hide; incident 3 needs a price change that would also have to
flip a decision, which the wide price gap makes unlikely.
