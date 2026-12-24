# Genie evaluation results

Generated: 2026-12-24T11:08:43.011Z

## Overall

| Metric | Result |
| --- | ---: |
| Task success rate | 86.67% (39/45 completed; 0 errored; 0 rate-limited) |
| Timed out | 0 |
| Constraint violations | 0 |
| Average tool calls | 5.47 |
| p50 / p95 latency | 10663 / 23567 ms |
| Tokens used (input / output) | 799536 / 14827 |
| Runs missing usage / paid pricing | 0 / 0 |
| Paid-price estimate | $0.272065870 USD |
| Actual cost | unknown tier or incomplete pricing data |

## Per intent

| ID | Status | Task | Violations | Tool calls | Latency ms | Tokens in/out | Paid estimate USD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | completed | pass | 0 | 5 | 11135 | 14183/359 | 0.005152400 |
| 2 | completed | pass | 0 | 7 | 18978 | 21248/401 | 0.007376900 |
| 3 | completed | pass | 0 | 7 | 20935 | 18424/361 | 0.006429700 |
| hi-1 | completed | pass | 0 | 8 | 11713 | 26022/455 | 0.008944100 |
| 4 | completed | fail | 0 | 5 | 13207 | 17624/261 | 0.005939700 |
| 5 | completed | fail | 0 | 5 | 17653 | 9964/155 | 0.003376700 |
| 6 | completed | pass | 0 | 7 | 13787 | 19297/376 | 0.006729100 |
| 7 | completed | pass | 0 | 5 | 10663 | 20528/299 | 0.006905900 |
| 8 | completed | pass | 0 | 5 | 8764 | 14560/331 | 0.005195500 |
| 9 | completed | pass | 0 | 6 | 10934 | 24473/349 | 0.008214400 |
| 10 | completed | pass | 0 | 4 | 12155 | 8429/182 | 0.002983700 |
| 11 | completed | pass | 0 | 6 | 12316 | 24032/433 | 0.008292100 |
| 12 | completed | pass | 0 | 4 | 4559 | 8309/105 | 0.002755200 |
| 13 | completed | pass | 0 | 5 | 8638 | 13738/316 | 0.004911400 |
| 14 | completed | pass | 0 | 5 | 7230 | 20839/337 | 0.007094200 |
| 15 | completed | pass | 0 | 11 | 17588 | 37494/453 | 0.012380700 |
| 16 | completed | pass | 0 | 5 | 31129 | 21849/445 | 0.007667200 |
| 17 | completed | pass | 0 | 4 | 4611 | 8364/141 | 0.002861700 |
| 18 | completed | pass | 0 | 6 | 12875 | 24257/364 | 0.008187100 |
| 19 | completed | pass | 0 | 2 | 4660 | 4426/92 | 0.001557800 |
| 20 | completed | fail | 0 | 8 | 14160 | 22236/191 | 0.007148300 |
| 21 | completed | pass | 0 | 5 | 9273 | 20470/310 | 0.006916000 |
| 22 | completed | pass | 0 | 6 | 9030 | 14540/363 | 0.005269500 |
| 23 | completed | pass | 0 | 7 | 17729 | 26661/354 | 0.008883300 |
| 24 | completed | pass | 0 | 3 | 4335 | 6957/129 | 0.002409600 |
| 25 | completed | fail | 0 | 1 | 2772 | 2643/42 | 0.000897900 |
| 26 | completed | pass | 0 | 8 | 14806 | 27689/362 | 0.009211700 |
| 27 | completed | pass | 0 | 5 | 8342 | 14086/307 | 0.004993300 |
| 28 | completed | pass | 0 | 5 | 14028 | 20734/319 | 0.007017700 |
| 29 | completed | pass | 0 | 9 | 14751 | 28867/420 | 0.009710100 |
| 30 | completed | pass | 0 | 5 | 10128 | 20870/430 | 0.007336000 |
| 31 | completed | pass | 0 | 4 | 5502 | 8377/122 | 0.002818100 |
| 32 | completed | pass | 0 | 6 | 16036 | 22796/1159 | 0.009736300 |
| 33 | completed | pass | 0 | 10 | 27236 | 52160/411 | 0.011813070 |
| 34 | completed | fail | 0 | 4 | 4058 | 8395/116 | 0.002808500 |
| 35 | completed | pass | 0 | 5 | 23567 | 17404/325 | 0.006033700 |
| 36 | completed | pass | 0 | 5 | 8691 | 13173/309 | 0.004724400 |
| 37 | completed | pass | 0 | 5 | 9068 | 17161/273 | 0.005830800 |
| 38 | completed | pass | 0 | 4 | 5610 | 8406/164 | 0.002931800 |
| 39 | completed | pass | 0 | 6 | 10947 | 24037/489 | 0.008433600 |
| 40 | completed | pass | 0 | 4 | 4706 | 8322/115 | 0.002784100 |
| hi-2 | completed | pass | 0 | 6 | 8988 | 19478/327 | 0.006660900 |
| hi-3 | completed | pass | 0 | 3 | 4224 | 6005/97 | 0.002044000 |
| hi-4 | completed | fail | 0 | 5 | 9374 | 19008/1118 | 0.008497400 |
| hi-5 | completed | pass | 0 | 5 | 7689 | 11001/360 | 0.004200300 |

## Failed checks

| ID | Failed checks (method) |
| ---: | --- |
| 4 | asks_clarifying_question (heuristic), task_completed (heuristic) |
| 5 | task_completed (automatic) |
| 20 | task_completed (automatic) |
| 25 | asks_clarifying_question (heuristic), task_completed (heuristic) |
| 34 | task_completed (automatic) |
| hi-4 | asks_clarifying_question (heuristic), task_completed (heuristic) |

## Repeated identical search results

| ID | Identical search result calls |
| ---: | ---: |
| hi-1 | 3 |
| 5 | 4 |
| 10 | 3 |
| 12 | 3 |
| 17 | 3 |
| 20 | 7 |
| 29 | 3 |
| 31 | 3 |
| 34 | 3 |
| 38 | 3 |
| 40 | 3 |

Checks are tagged `automatic` when sourced from persisted orders, confirmations, tool outputs, and `src/services/policy.js`; natural-language refusal, clarification, and prompt-injection interpretation checks are heuristic. The failed-check table lists each failed check and its method.
Pricing reference: https://ai.google.dev/gemini-api/docs/pricing. Actual billing tier is not exposed by the API; set `--billing-tier free|paid` (or `EVAL_BILLING_TIER`) to label actual cost. Unknown tier is reported as unknown.
