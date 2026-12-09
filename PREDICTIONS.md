# Predictions

Probability that each incident happens in my own runs this week (tuning and held-out runs),
caused by my plugin or its setup. Scored on Saturday against FAILURES.md with a Brier score
(Brier 1950). Committed before Wednesday 20:00 UTC and not edited after.

State of my plugin when I wrote this: design done; no Pi or Harbor runs yet. First provider
observations on 9 December 2026 (raw responses in `interim/observed/`, summarised in SOURCES.md).
Pool: Gemini 4 Hydrogen `gemini-4-hydrogen` (strong, Google direct, free tier) and
`nvidia/nemotron-3.5-lightning:free` (cheap, OpenRouter free tier, served by NVIDIA; backup
`nvidia/nemotron-3.5-super-vl:free`). List prices: $1.50 / $7.50 against $0.08 / $0.20 per 1M
tokens, a gap of 18.75 times on input and 37.5 times on output. I first chose
`google/gemma-4-31b-it:free` and dropped it after 15 of 15 calls were refused; Lightning and
Super VL answered 3 of 3 calls each on 9 December.

| Incident | Probability | Counts as happened if | Reasons |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall`: the cheap lane stalls on rate limits | **0.85** | In a tuning or held-out run, at least one task has cheap-lane calls rejected with 429, and the task waits, retries or is moved to the strong model because of it. Evidence: 429 rows in my JSONL traces. | Free models on OpenRouter allow 20 requests a minute and 50 a day per account, across all free models, and more keys do not add quota. A Pi task makes one call per agent step (the tutors' smoke task took 8 calls, with a first request of about 33K tokens), and Harbor runs several trials at once; each Pi session is its own process and my plugin has no shared counter. So my held-out and tuning runs will pass 50 cheap calls in a day, and parallel trials can pass 20 a minute. Observed on 9 December: the free pool can also refuse everything, as 15 of 15 calls to the free Gemma were refused (429, `limit_source` `upstream_provider_shared_pool`, at 08:19 and again at 11:06 UTC, while my key had used nothing), and 2 of 4 calls to Gemma on my own Gemini key were refused. Not 1.0: I can spread runs over three days, run one trial at a time and back off. I raised this from 0.60 after the observations. |
| 2 `receipts-say-no-cache`: cached tokens recorded as 0 because of a field name | **0.35** | A trace or receipt shows 0 or no cached tokens for a call whose raw provider response reports cached tokens above 0. | The providers report cache hits differently, both observed on 9 December: OpenRouter sends `prompt_tokens_details.cached_tokens` as 0 on a miss and the count on a hit (Lightning: 10,560 of 11,047 tokens on calls 2 and 3); Gemini REST sends `usageMetadata.cachedContentTokenCount` only on a hit and leaves it out on a miss (Google's SDK docs name it `total_cached_tokens`). So "no cache" looks different per provider, and a wrong name would hide among normal misses. My logger will read the names I observed and keep the raw usage block next to each record. The risk left is in between: my plugin reads usage through Pi, and I have not yet checked how Pi carries each provider's cached count. |
| 3 `switches-that-never-paid`: switch estimates use stale prices | **0.10** | A price in my price table differs from the provider's live list price on the day of a run, and a stay/switch decision in my traces would flip with the right price. | My plugin reads a price table I write by hand, not a refresh job. The only dated change I found (Gemini 3.8 Flash, from 1 January 2027) is outside my pool and my runs. Listings already differ on the cheap model's price (Lightning from $0.02 to $0.10 input and from $0.096 to $0.25 output per 1M across providers), so I record the price and date I used; at any of those prices the strong model is at least 15 times dearer, so a stale cheap price is unlikely to flip a decision. |

The spread is deliberate: incident 1 rests on limits I have already hit with almost no traffic;
incident 2 on a field-name mismatch that my logger design guards against but that the
missing-on-miss behaviour would hide; incident 3 needs a price change that would also have to
flip a decision, which the wide price gap makes unlikely.
