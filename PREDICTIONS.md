# Predictions

Probability that each incident happens in my own runs this week (tuning and held-out runs),
caused by my plugin or its setup. Scored on Saturday against FAILURES.md with a Brier score
(Brier 1950). Committed before Wednesday 20:00 UTC and not edited after.

State of my plugin when I wrote this: design done, first runs on [FILL TONIGHT: date]. Pool:
Gemini 4 Hydrogen (strong, Google direct) and [FILL: cheap model id] (OpenRouter free tier).

| Incident | Probability | Reasons |
|---|---|---|
| 1 `heldout-cheap-lane-stall`: parallel runs overrun the cheap lane's rate limit | **0.60** | My cheap model is on OpenRouter's free tier: 20 requests/minute and 50/day per account. Harbor runs several trials at once, and each Pi session is its own process: my plugin has no shared counter across sessions, so parallel held-out runs will send more than 20 a minute on one key. The 50/day cap makes 429s even more likely unless I buy credits. [FILL TONIGHT: calls one task used.] |
| 2 `receipts-say-no-cache`: cached tokens recorded as 0 because of a field name | **0.35** | My traces read cached tokens from two providers whose usage fields have different names (OpenRouter `prompt_tokens_details.cached_tokens`; Gemini REST `cachedContentTokenCount`, while Google's docs name `total_cached_tokens`). If my logger reads the wrong name for one provider, it records 0 and my cache hit rate and switch estimates are wrong. Lower than 1 because I will check the raw responses tonight [FILL TONIGHT: what they showed]. |
| 3 `switches-that-never-paid`: switch estimates use stale prices | **0.10** | My plugin reads a price table I write by hand, not a refresh job. It goes stale only if a provider changes a price during the week; the only dated change I found (Gemini 3.8 Flash) starts on 1 January 2027, outside my pool and my runs. The risk left is that I copy a price wrong, which a run would show as estimate drift. |

The spread is deliberate: incident 1 rests on a hard free-tier limit that my parallel runs will
meet; incident 2 on a field-name mismatch I can catch tonight; incident 3 needs a price change
that is unlikely within this week.
