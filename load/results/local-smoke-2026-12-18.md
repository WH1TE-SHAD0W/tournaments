# Load test result: smoke

**PASS** · started 2026-12-18T05:44:09.543Z · 63 s · 2 referees · 20 viewers (2 TV, 18 phone)

| Check                                                                 | Result | Detail                        |
| --------------------------------------------------------------------- | ------ | ----------------------------- |
| LIV-010: taps were sent                                               | pass   | 101 taps sent                 |
| LIV-010: no failed taps                                               | pass   | 0 failed of 101               |
| LIV-008: 95% of score events reach a subscribed screen within 2000 ms | pass   | p95 12 ms over 390 deliveries |

## Taps (LIV-010)

- sent 101 (1.6 per second), applied 101, failed 0
- matches started 4 (0 starts refused and retried), sets confirmed 8, matches finished 4, other actions failed 0

## Tap to screen (LIV-008)

- deliveries: 390 arrived, 0 missed, 0 not counted (screen hidden on purpose), over 101 taps
- p50 8 ms · p95 12 ms · p99 14 ms · max 14 ms
- within 2000 ms: 100.00 % · p95 of each tap's slowest screen: 12 ms

## Viewers

- connect failures 0, unexpected closes 0, hidden-tab reconnects 39, failed page loads 0
- load generator event-loop lag p99: 21 ms
