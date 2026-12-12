| Config | Passed | Paid $/passed: uncached in | cached in | output | List $/passed: uncached in | cached in | output | Cache hit rate | Median latency per call (s) | Median wall-clock per task (min) | Switches (model changes between calls) | Switch decisions (incl. before call 1) | LLM calls | 429/503 errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 0/5 | n/a | n/a | n/a | n/a | n/a | n/a | 80.9% | 1.7 | 2.2 | 0 | 0 | 129 | 5 |
| B | 0/5 | n/a | n/a | n/a | n/a | n/a | n/a | n/a | 0.5 | 0.4 | 0 | 0 | 20 | 16 |
| Best | 2/5 | $0.0000 | $0.0000 | $0.0000 | $0.2209 | $0.1707 | $0.1341 | 88.5% | 2.6 | 15.6 | 0 | 5 | 223 | 7 |

Totals behind the per-passed figures (cost per passed task = total / passed):

| Config | Passed | Paid total | List total: uncached in | cached in | output | Total tokens: uncached in | cached in | output |
|---|---|---|---|---|---|---|---|---|
| A | 0 | $0.0000 | $0.1383 | $0.0587 | $0.1231 | 461,017 | 1,955,043 | 49,247 |
| B | 0 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | 0 | 0 | 0 |
| Best | 2 | $0.0000 | $0.4417 | $0.3414 | $0.2682 | 1,472,474 | 11,380,224 | 107,278 |

Switch estimates checked against reported usage: 223 decisions; median prompt-token error 0.3%; median predicted/reported cost 0.7; predicted warm but 0 cached tokens: 28; predicted cold but cached tokens reported: 0.
