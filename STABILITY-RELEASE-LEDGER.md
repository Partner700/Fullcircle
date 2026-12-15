# Stability and performance release ledger

## 2026-12-14 — isolated validation batch
- Canonical main and published mirror marker: `038b33d8c99925ed3ce6e8b2e681f87c12b05a92`.
- Read-only production query returned no scheduled matches for the Cameroon calendar day in `arena_scheduled_matches`; active rooms and other scheduling sources remain unchecked. No production clearance granted.
- Commit `a6b0f1c212364f9d4869c27a35d8b98d00c6a107` adds `npm run check:stability`, including Journey, auth, mobile, bandwidth, connections and Arena relic regression suites plus typecheck. Existing check/build unchanged. JSON parsing and preservation of existing check verified; full suite not executed.
- No production changes, deployment, load test or expenditure.
- Next: execute isolated suite with dependencies installed, verify 45-second skip and 15-minute-per-human clock, add regression cases as needed, then establish active-match clearance before merging or publishing.
- Acceptance evidence pending: login <3s, gameplay P95 <1s, zero lost/duplicate turns and erroneous forfeitures, 80% unnecessary request reduction, 99.99% availability target. Notification sharing, background isolation, witness separation, auth/reconnection, safe updates and database optimization remain open until verified.

## 2026-12-15 — Journey release gate
- Production mirror marker observed: `6dcc9a30efbc4aaf7c201079a34d4644ed837e87`; main package blob `88e4b8b43e1222cbd3789bb1ce1872519c43f454`. Main head not independently confirmed.
- Isolated commit `eecc7d3eed02485faec1da36eb414121ff7ccf15` adds `npm run test:journey` to standard `npm run check`, preserving all previous checks. JSON parsed and committed configuration read back successfully.
- Full regression execution and CI outcome pending; no runtime acceptance evidence. No production changes or load testing; current Arena clearance not established. Next: run isolated CI and reconcile branch with current main before merge.
