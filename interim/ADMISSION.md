# Admission

World: `software/abrham-copperline-routing` 1.0.1 (23 components; uses `software/model-router@1.0.0`)

| Incident | Version | Admission result | Date passed |
|---|---|---|---|
| 1 `heldout-cheap-lane-stall` | 1.0.1 | Admitted | 2026-12-08 |
| 2 `receipts-say-no-cache` | 1.0.2 | Admitted (1.0.1 failed: `symptom_not_observed`, `symptom_resolves_itself`; the fault was injected at t=0, before the schema change it acts on; 1.0.2 injects it after the change) | 2026-12-08 |
| 3 `switches-that-never-paid` | 1.0.1 | Admitted | 2026-12-08 |

Project checklist on 2026-12-08: world compiles, in software, has observability (router-decisions, routing-dashboard), 23 of 6 components, 3 of 3 admitted, every sealed half complete.

Earlier upload attempts and what they taught (kept for the interview):
- A v1 world cannot hold a `software/` id; a software world must be a world v2 with at least one software component.
- `software/copperline-agent-platform` was refused (`content_forbidden`): the id was taken, so the world is `software/abrham-copperline-routing`.
- A dashboard unit was added in 1.0.1 because the observability check did not count a stats board, chat or plain object store.
