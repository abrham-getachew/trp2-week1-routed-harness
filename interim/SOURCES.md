# Sources

For each mechanism in the world and the three incidents: where it is documented, or where I
observed it in my own runs. Aliases in bold are listed in full at the end.

## Incidents

| Incident | Mechanism | Source | Documented or observed |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall` | OpenRouter's free tier allows 20 requests per minute and 50 per day per account (1000/day after buying 10 credits); every process using the key counts toward it | **OpenRouter limits** | Documented |
| 1 | A rate limiter that counts per process lets N replicas send N times the account limit; the provider rejects the excess (429) and the client retries | **OpenRouter limits** (limit is per account); Sim Hours mechanism `rate-limit-per-process` | Documented |
| 1 | After a rejection OpenRouter may fall back to another upstream, which cannot read the first upstream's cache | **OpenRouter prompt caching** | Documented |
| 2 `receipts-say-no-cache` | Providers report cached tokens under different field names: OpenRouter `prompt_tokens_details.cached_tokens`; Gemini docs `usage.total_cached_tokens` (SDK); Gemini REST `usageMetadata.cachedContentTokenCount` | **OpenRouter prompt caching**; **Gemini caching**; my run, raw responses in `interim/observed/` [FILL TONIGHT] | Documented + **Observed** [FILL TONIGHT] |
| 2 | A reader built against an older schema fills a default (0) for a field the writer renamed, so cost rows show no cache hits | Sim Hours mechanism `renamed-field-read-as-default`; field difference above | Documented |
| 3 `switches-that-never-paid` | Providers change prices; Google lists dated price changes (Gemini 3.8 Flash input $0.75 → $1.50 per 1M from 1 January 2027) | **Gemini pricing** | Documented |
| 3 | A switch makes the next call pay for the whole prefix again; the stay/switch estimate depends on the price sheet | **Prompt caching prices A** (switch-cost example in the Week 1 brief); **Gemini caching** | Documented |
| 3 | A refresh job that answers from its own cache leaves the price sheet stale while every run reports success | Sim Hours mechanism `stale-enrichment-cache` | Documented |

## World

| Part of the world | Behaviour | Source | Documented or observed |
|---|---|---|---|
| Gemini (strong) | Gemini 4 Hydrogen list price: input $1.50, output $7.50, cached input $0.075 per 1M tokens | **Gemini pricing** | Documented |
| Gemini | Implicit caching on by default, hits not guaranteed; in Gemini 4 agent loops the full previous request is cached only if the new request adds at least 2,050 tokens | **Gemini caching** | Documented |
| Gemini | Cache lifetime about 3 to 5 minutes; no cache write or storage cost for implicit caching | **OpenRouter prompt caching** | Documented |
| Gemini | Quotas are per Google Cloud project, not per key; daily quotas reset at midnight Pacific | **Gemini rate limits** | Documented |
| OpenRouter (cheap) | Sticky routing keeps a conversation on one upstream; ends after 10 minutes idle, on fallback, and only applies when cache reads are cheaper than prompt prices | **OpenRouter prompt caching** | Documented |
| Cache premiums | Anthropic: cache write 1.25x, cache read 0.05x of base input (5 December 2026); OpenAI: no write premium | **Prompt caching prices A**; **Prompt caching prices B** | Documented |
| Pi | Extensions can change the model (`pi.setModel`) and inspect or replace the outgoing request (`before_provider_request`); compaction raises `session_compact` | **Pi extensions**; **Pi compaction** | Documented |
| Pi | Whether a model change made during a run takes effect at the next LLM call | My test [FILL TONIGHT] | **Observed** [FILL TONIGHT] |

## References

All opened on 8 December 2026 unless noted.

- **Brier 1950**: Glenn W. Brier, Verification of forecasts expressed in terms of probability, Monthly Weather Review 78(1):1–3, 1950. Full text not opened.
- **Gemini caching**: Google, Context caching, Gemini API documentation. https://ai.google.dev/gemini-api/docs/caching
- **Gemini pricing**: Google, Gemini API pricing. https://aistudio.google.com/docs/pricing
- **Gemini rate limits**: Google, Rate limits, Gemini API documentation. https://ai.google.dev/gemini-api/docs/rate-limits
- **OpenRouter limits**: OpenRouter, API rate limits. https://openrouter.ai/docs/api-reference/limits
- **OpenRouter prompt caching**: OpenRouter, Prompt caching. https://openrouter.ai/docs/features/prompt-caching
- **Pi compaction**: Pi, Compaction and branch summarization (`docs/compaction.md`, `@earendil-works/pi-coding-agent`). https://app.unpkg.com/@earendil-works/pi-coding-agent@0.83.0/files/docs/compaction.md
- **Pi extensions**: Pi, Extension API. https://pi.dev/docs/latest/extensions
- **Prompt caching prices A**: Anthropic, Prompt caching, Claude developer documentation. Figures as quoted in the Week 1 brief (5 December 2026).
- **Prompt caching prices B**: OpenAI, Prompt caching, API documentation.
- Sim Hours mechanisms (`rate-limit-per-process`, `renamed-field-read-as-default`, `stale-enrichment-cache`): the engine catalogue shipped in the Sim Hours scenario-author skill, downloaded 8 December 2026.
