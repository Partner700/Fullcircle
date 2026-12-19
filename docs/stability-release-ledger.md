# Stability release ledger

## 2026-12-19 06:21 Africa/Douala
- Main and published marker verified at f2122593b2f7e733c320f7962df66400ca8c4fa4.
- Isolated branch stability/notification-isolation-20261219; notification account-keyed remount and stale navigation guards committed at a1624db8a965271ab0c98acc2c630ec2efc4ba90.
- Not merged or deployed. Build and runtime regression tests pending. No production database writes.
- Test gates: switch accounts with pending fetch/read, logout with toast visible, same-account refresh, StrictMode effect replay, notification sound/alarm/payment delivery, audio call navigation.
- Before merge: verify main and published marker again, check active/waiting Arena rooms and upcoming matches, run build and tests. No load testing near matches.
- Remaining: shared reads, background isolation, witness separation, auth/reconnect, safe updates, DB optimization, 45s skip and 15min/human clock, comparable latency/request/availability measurements. All acceptance targets remain unverified.
