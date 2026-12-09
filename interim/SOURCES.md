# Sources

For each mechanism in the world and the three incidents: where it is documented, or where I
observed it in my own runs. Aliases in bold are listed in full at the end.

## Incidents

| Incident | Mechanism | Source | Documented or observed |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall` | OpenRouter's free tier allows 20 requests per minute and 50 per day per account (1000/day after buying 10 credits); every process using the key counts toward it | **OpenRouter limits** | Documented |
| 1 | A rate limiter that counts per process lets N replicas send N times the account limit; the provider rejects the excess (429) and the client retries | **OpenRouter limits** (limit is per account); Sim Hours mechanism `rate-limit-per-process` | Documented |
| 1 | After a rejection OpenRouter may fall back to another upstream, which cannot read the first upstream's cache | **OpenRouter prompt caching** | Documented |
| 1 | OpenRouter tells its two kinds of 429 apart with `limit_source`: `openrouter_free_tier_per_minute` is the account's own cap (the error carries `X-RateLimit-Limit` 20, `X-RateLimit-Remaining` 0 and `X-RateLimit-Reset`), and one per-minute limiter covers all free models on an account; `upstream_provider_shared_pool` is the provider's pool, outside the account's control | **OpenRouter 429 guide**; **OpenRouter limits** (platform-limit 429s carry the `X-RateLimit-*` headers) | Documented |
| 1 | A free model's upstream pool is shared by all free users: when it is full, every request is refused with 429 even if my key has sent nothing | My runs, 9 Dec: 12 of 12 calls at 08:19–08:23 UTC and 3 of 3 at 11:06–11:07 UTC to `google/gemma-4-31b-it:free` returned 429, message "temporarily rate-limited upstream", `provider_name` Google AI Studio, `limit_source` `upstream_provider_shared_pool`; my key showed usage 0 and no limit. Raw: `interim/observed/openrouter_google_gemma-4-31b-it_free_nosession_20261209T081948Z.jsonl`, `..._session_20261209T082142Z.jsonl`, `..._session_20261209T110626Z.jsonl` | **Observed** |
| 1 | The same model on my own Gemini key is also rate-limited at a low call rate with long prompts | My run, 9 Dec 08:33–08:35 UTC: 2 of 4 calls to `gemma-4-31b-it` (11,032 prompt tokens each, 20 s apart) returned 429. Raw: `interim/observed/gemini_gemma-4-31b-it_nosession_20261209T083303Z.jsonl` | **Observed** |
| 2 `receipts-say-no-cache` | Providers report cached tokens under different field names: OpenRouter `prompt_tokens_details.cached_tokens`; Gemini docs `usage.total_cached_tokens` (SDK); Gemini REST `usageMetadata.cachedContentTokenCount` | **OpenRouter prompt caching**; **Gemini caching**; my runs on 9 Dec: Gemini REST returned `usageMetadata.cachedContentTokenCount` only on a cache hit and left it out on a miss (Hydrogen: 9,021 of 11,070 tokens cached on call 5, absent on calls 1, 3, 4; Gemma: 10,227 of 11,032 on call 4, absent on call 1). OpenRouter returned `prompt_tokens_details.cached_tokens` as 0 on a miss and the count on a hit (Nemotron 3.5 Lightning: 0, then 10,560 of 11,047 on calls 2 and 3; Super VL: 0, then 8,672). Raw: `interim/observed/gemini_*_20261209T*.jsonl`, `interim/observed/openrouter_nvidia_*_20261209T125*.jsonl` | Documented + **Observed** for both providers |
| 2 | A reader built against an older schema fills a default (0) for a field the writer renamed, so cost rows show no cache hits | Sim Hours mechanism `renamed-field-read-as-default`; field difference above | Documented |
| 3 `switches-that-never-paid` | Providers change prices; Google lists dated price changes (Gemini 3.8 Flash input $0.75 → $1.50 per 1M from 1 January 2027) | **Gemini pricing** | Documented |
| 3 | A switch makes the next call pay for the whole prefix again; the stay/switch estimate depends on the price sheet | **Prompt caching prices A** (switch-cost example in the Week 1 brief); **Gemini caching** | Documented |
| 3 | A refresh job that answers from its own cache leaves the price sheet stale while every run reports success | Sim Hours mechanism `stale-enrichment-cache` | Documented |

## World

| Part of the world | Behaviour | Source | Documented or observed |
|---|---|---|---|
| Gemini (strong) | Gemini 4 Hydrogen list price: input $1.50, output $7.50, cached input $0.075 per 1M tokens | **Gemini pricing** | Documented |
| Gemini | Implicit caching on by default, hits not guaranteed; in Gemini 4 agent loops the full previous request is cached only if the new request adds at least 2,050 tokens | **Gemini caching** | Documented |
| Gemini | Hits are not guaranteed for identical requests, and the strong model is sometimes overloaded | My run, 9 Dec 08:23–08:26 UTC, 6 identical calls to `gemini-4-hydrogen`: 1 cache hit among 4 successful calls; calls 2 and 6 returned 503. Raw: `interim/observed/gemini_gemini-4-hydrogen_nosession_20261209T082330Z.jsonl` | **Observed** |
| Gemini | Cache lifetime about 3 to 5 minutes; no cache write or storage cost for implicit caching | **OpenRouter prompt caching** | Documented |
| Gemini | Quotas are per Google Cloud project, not per key; daily quotas reset at midnight Pacific | **Gemini rate limits** | Documented |
| OpenRouter (cheap) | Sticky routing keeps a conversation on one upstream; ends after 10 minutes idle, on fallback, and only applies when cache reads are cheaper than prompt prices | **OpenRouter prompt caching** | Documented |
| OpenRouter (cheap) | Nemotron 3.5 Lightning list price $0.08 input, $0.20 output, $0.04 cache read per 1M; provider listings run from $0.02 to $0.10 input. Against Hydrogen's $1.50 / $7.50 the gap is 18.75 times on input and 37.5 times on output, above the 3 times the brief asks for on both. Backup Nemotron 3.5 Super VL: $0.10 / $0.40 | **Lightning pricing**; **Lightning in Pi**; **Super VL pricing** | Documented |
| OpenRouter (cheap) | The free Lightning and Super VL answered 3 of 3 calls each, served by NVIDIA, and cached the repeated prefix from the second call on | My run, 9 Dec 12:52–12:54 UTC. Raw: `interim/observed/openrouter_nvidia_nemotron-3.5-lightning_free_session_20261209T125246Z.jsonl`, `..._super-vl_free_session_20261209T125331Z.jsonl` | **Observed** |
| OpenRouter (cheap) | The tutors' tests on 8 Dec: Gemma 4 returned 429; Nemotron Lightning called the right tool; Pi sent a 38,046-token first request and a later Lightning call reused 38,016 cached tokens | **Tutors' free-keys guide** | Reported by the tutors |
| Cheap-model history | I first picked `google/gemma-4-31b-it:free` (list $0.20 / $0.40) and dropped it after 15 of 15 refusals | **Gemma pricing A**; rows for incident 1 above | **Observed** |
| Cache premiums | Anthropic: cache write 1.25x, cache read 0.05x of base input (5 December 2026); OpenAI: no write premium | **Prompt caching prices A**; **Prompt caching prices B** | Documented |
| Pi | Extensions can change the model (`pi.setModel`) and inspect or replace the outgoing request (`before_provider_request`); compaction raises `session_compact` | **Pi extensions**; **Pi compaction** | Documented |
| Pi | Whether a model change made during a run takes effect at the next LLM call | **Pi extensions**; my own test planned before the final (needs Docker, not yet run) | Documented only; test pending |

## References

All opened on 8 December 2026 unless noted.

- **Brier 1950**: Glenn W. Brier, Verification of forecasts expressed in terms of probability, Monthly Weather Review 78(1):1–3, 1950. Full text not opened.
- **Gemini caching**: Google, Context caching, Gemini API documentation. https://ai.google.dev/gemini-api/docs/caching
- **Gemini pricing**: Google, Gemini API pricing. https://aistudio.google.com/docs/pricing
- **Gemini rate limits**: Google, Rate limits, Gemini API documentation. https://ai.google.dev/gemini-api/docs/rate-limits
- **Lightning pricing**: OpenRouter, NVIDIA: Nemotron 3.5 Lightning. https://openrouter.ai/models/nvidia/nemotron-3.5-lightning (read 9 December 2026)
- **Lightning in Pi**: Pi model catalogue, NVIDIA: Nemotron 3.5 Lightning via OpenRouter (cost input 0.08, output 0.2, cache read 0.04). https://pi.dev/models/openrouter/nvidia-nemotron-3-5-lightning (read 9 December 2026)
- **Super VL pricing**: OpenRouter, NVIDIA: Nemotron 3.5 Super VL. https://openrouter.ai/models/nvidia/nemotron-3.5-super-vl (read 9 December 2026)
- **Tutors' free-keys guide**: 10 Academy tutors, Free API keys for your assignment: the full menu (PDF shared 9 December 2026; their tests dated 8 December 2026).
- **Gemma pricing A**: Pi model catalogue, Google: Gemma 4 31B via OpenRouter. https://pi.dev/models/openrouter/google-gemma-4-31b-it (opened 9 December 2026)
- **Gemma pricing B**: OpenRouter, Gemma 4 31B compared to other models. https://openrouter.ai/compare/google/gemma-4-31b-it (opened 9 December 2026)
- **OpenRouter 429 guide**: OpenRouter, LLM API Rate Limits: How to Fix OpenAI and Claude 429 Errors (blog tutorial). https://openrouter.ai/blog/tutorials/llm-api-rate-limits/ (opened 9 December 2026)
- **OpenRouter limits**: OpenRouter, API rate limits. https://openrouter.ai/docs/api-reference/limits
- **OpenRouter prompt caching**: OpenRouter, Prompt caching. https://openrouter.ai/docs/features/prompt-caching
- **Pi compaction**: Pi, Compaction and branch summarization (`docs/compaction.md`, `@earendil-works/pi-coding-agent`). https://app.unpkg.com/@earendil-works/pi-coding-agent@0.83.0/files/docs/compaction.md
- **Pi extensions**: Pi, Extension API. https://pi.dev/docs/latest/extensions
- **Prompt caching prices A**: Anthropic, Prompt caching, Claude developer documentation. Figures as quoted in the Week 1 brief (5 December 2026).
- **Prompt caching prices B**: OpenAI, Prompt caching, API documentation.
- Sim Hours mechanisms (`rate-limit-per-process`, `renamed-field-read-as-default`, `stale-enrichment-cache`): the engine catalogue shipped in the Sim Hours scenario-author skill, downloaded 8 December 2026.
