# Admission

World: `software/abrham-copperline-routing` 1.0.1 (23 components; uses `software/model-router@1.0.0`)

| Incident | Version | Admission result | Date passed |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall` | 1.0.2 | Admitted (1.0.1 admitted on 2026-12-08) | 2026-12-09 |
| 2 `receipts-say-no-cache` | 1.0.3 | Admitted (1.0.2 admitted on 2026-12-08; 1.0.1 failed `symptom_not_observed` and `symptom_resolves_itself` because the fault was injected at t=0, before the schema change it acts on, and 1.0.2 injects it after the change) | 2026-12-09 |
| 3 `switches-that-never-paid` | 1.0.2 | Admitted (1.0.1 admitted on 2026-12-08) | 2026-12-09 |

What changed on 9 December, after the first grade said the incidents had no real readings and short, linear trails:
- Incident 1: raw OpenRouter 429 replies in the client log (the documented per-minute cap, limit 20, none remaining); a second decoy, the morning's 429s from the provider's shared pool (the message I observed on 9 December); a third milestone.
- Incident 2: Gemini's own usage block, showing cache hits after 09:30 and the field missing on a miss (as observed on 9 December); a wiki page on how each provider reports cached tokens; a third milestone.
- Incident 3: the router's price sheet next to OpenRouter's models API price, a second route to milestone 2.

Project checklist on 2026-12-08 and again on 2026-12-09: world compiles, in software, has observability (router-decisions, routing-dashboard), 23 of 6 components, 3 of 3 admitted, every sealed half complete.

Earlier upload attempts and what they taught (kept for the interview):
- A v1 world cannot hold a `software/` id; a software world must be a world v2 with at least one software component.
- `software/copperline-agent-platform` was refused (`content_forbidden`): the id was taken, so the world is `software/abrham-copperline-routing`.
- A dashboard unit was added in 1.0.1 because the observability check did not count a stats board, chat or plain object store.
