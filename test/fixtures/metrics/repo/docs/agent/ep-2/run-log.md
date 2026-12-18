# Run log: EP-2
| Date | Slice/task | Kind | Role | Tier · effort | Attempt | First pass? | Gap if failed | Stop | Verdict · reason | Tests run (scope) · time | Tokens / tool calls | Time |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-01 | S1 | contract | implementer | builder · medium | 1 | no | spec | — | REJECT: wrong error type | orders.contract · 4s | 41k / 22 | 6m |
| 2026-12-01 | S1 | contract | implementer | builder · medium | 2 | — | spec | — | REJECT: wrong error type | orders.contract · 4s | 38k / 19 | 5m |
| 2026-12-01 | S1 | contract | implementer | builder · medium | 3 | — | | — | ACCEPT | orders.contract · 4s | 30k / 15 | 4m |
| 2026-12-02 | S2 | ui | implementer | builder · medium | 1 | yes | | — | ACCEPT | OrderList · 61s | 25k / 14 | 9m |
| 2026-12-02 | S3 | contract | implementer | builder · medium | 1 | yes | | — | ACCEPT | invoice.contract · 3s | 22k / 12 | 3m |
| 2026-12-03 | S4 | contract | implementer | builder · medium | 1 | no | model | — | REJECT: wrong status code | refund.contract · 5s | 44k / 24 | 7m |
| 2026-12-03 | S4 | contract | implementer | builder · medium | 2 | — | model | — | REJECT: wrong status code | refund.contract · 5s | 40k / 21 | 6m |
| 2026-12-03 | S4 | contract | implementer | builder · medium | 3 | — | | — | ACCEPT | refund.contract · 5s | 31k / 16 | 4m |
| 2026-12-04 | S5 | ui | implementer | builder · medium | 1 | yes | | — | ACCEPT | Filters · 58s | n/r / 15 | 9m |
| 2026-12-04 | S6 | contract | implementer | builder · medium | 1 | no | model | — | REJECT: wrong error type | payout.contract · 4s | 39k / 20 | 6m |
| 2026-12-04 | S6 | contract | implementer | builder · medium | 2 | — | | — | ACCEPT | payout.contract · 4s | 29k / 14 | 4m |
| 2026-12-04 | S7 | contract | implementer | builder · medium | 1 | no | spec | — | REJECT: ACs changed (excluded) | x · 1s | 10k / 5 | 1m |
