# Load test result: local-full-2min

**PASS** · started 2026-12-18T05:45:43.628Z · 126 s · 10 referees · 250 viewers (25 TV, 225 phone)

| Check                                                                 | Result | Detail                          |
| --------------------------------------------------------------------- | ------ | ------------------------------- |
| LIV-010: taps were sent                                               | pass   | 231 taps sent                   |
| LIV-010: no failed taps                                               | pass   | 0 failed of 231                 |
| LIV-008: 95% of score events reach a subscribed screen within 2000 ms | pass   | p95 12 ms over 13753 deliveries |

## Taps (LIV-010)

- sent 231 (1.83 per second), applied 231, failed 0
- matches started 8 (0 starts refused and retried), sets confirmed 8, matches finished 0, other actions failed 0

## Tap to screen (LIV-008)

- deliveries: 13753 arrived, 0 missed, 0 not counted (screen hidden on purpose), over 231 taps
- p50 8 ms · p95 12 ms · p99 16 ms · max 27 ms
- within 2000 ms: 100.00 % · p95 of each tap's slowest screen: 12 ms

## Viewers

- connect failures 0, unexpected closes 0, hidden-tab reconnects 62, failed page loads 0
- load generator event-loop lag p99: 21 ms
