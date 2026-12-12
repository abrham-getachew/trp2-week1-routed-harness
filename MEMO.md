# MEMO: should Copperline route Pi between a cheap and a strong model?

To: VP of Engineering. From: Abrham Getachew. 12 December 2026.

**Recommendation: do not turn on cost routing yet. Do adopt the plugin's rate-limit guard now
(it waits at a provider's per-minute limit and stops calling a model whose daily quota is gone),
and test routing again once the cheap model has a paid quota.**

**What I ran.** Pi on the five held-out SWE-rebench tasks, three ways, at $0 on free tiers:
A, pinned to Gemini 3.5 Flash-Lite; B, pinned to Nemotron 3.5 Lightning; Best, with my router
plugin choosing between the two before every call.

**What happened** (RESULTS.md):

| | Passed | Cost at list prices | Median time per task |
|---|---|---|---|
| A | 0 of 5 | $0.32 | 2.2 min |
| B | 0 of 5 | $0.00 | 0.4 min |
| Best | **2 of 5** | $1.05 ($0.53 per passed task) | 15.6 min |

**Why Best won, and why that is not a case for routing.** A and Best ran every call on the
same model. A stopped each task the first time Google refused a call for going over its
per-minute limit. Best waited before 108 of its 223 calls and kept going, so it finished two
tasks. B never started: OpenRouter's free daily quota was already used up, and for the same
reason the plugin kept Best off the cheap model for the whole run. So these runs show the value
of handling limits, and nothing about the savings from sending easy calls to a cheap model.

**What routing would need.** A cheap lane with real quota (on OpenRouter, buying $10 of credits
raises the free limit from 50 to 1,000 requests a day), then the same three runs again. The
arithmetic in DESIGN.md says a step down to the cheap model pays back within one call, but a
trip down and back up only pays if the task stays down about 8 calls, so the policy holds the
strong model while a task is in trouble. One more risk: Gemini rejects a conversation whose
earlier tool calls came from another model unless a placeholder signature is added, and Google
says that placeholder lowers answer quality. The plugin adds it, but it was never exercised in
these runs.

**Limits of this evidence.** Five tasks, one run each. Two of Best's three failures (nesquena,
sigma67) were the model not solving the task; the third (copier) was my scheduling error. Every claim and its confidence is in
CLAIMS.md, and every known gap in KNOWN_GAPS.md.

**Decision needed:** approve the rate-limit guard for our Pi runs now, and either approve a
paid cheap-model quota for a routing re-test, or close the routing question for this quarter.
