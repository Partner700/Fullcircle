# Stability release ledger

## 2026-12-19 06:21 Africa/Douala
- Main and published marker verified at f2122593b2f7e733c320f7962df66400ca8c4fa4.
- Isolated branch stability/notification-isolation-20261219; notification account-keyed remount and stale navigation guards committed at a1624db8a965271ab0c98acc2c630ec2efc4ba90.
- Not merged or deployed. Build and runtime regression tests pending. No production database writes.
- Test gates: switch accounts with pending fetch/read, logout with toast visible, same-account refresh, StrictMode effect replay, notification sound/alarm/payment delivery, audio call navigation.
- Before merge: verify main and published marker again, check active/waiting Arena rooms and upcoming matches, run build and tests. No load testing near matches.
- Remaining: shared reads, background isolation, witness separation, auth/reconnect, safe updates, DB optimization, 45s skip and 15min/human clock, comparable latency/request/availability measurements. All acceptance targets remain unverified.

## 2026-12-19 23:22 Africa/Douala
- Main and published marker aligned at 87cceaa1da9cf35d5782861f24d4181553c292d9. Browser-served revision not independently checked.
- Prior branch commits dc43aa6b80d2455978b627d197702a9cbf97b63e (delayed device notification guard) and 00f25b36343549ea3742de2f150d60c8a6a01c6d (shared in-flight reads); source inspected this run.
- Extracted actual shared-read helper exercised with mocked fetch: six assertions passed (same-account coalescing, account separation, call count, cleanup after success/failure). No React or browser runtime tested.
- Regression script scripts/notification-shared-reads.test.cjs committed at 2a19b36e2ddb8fd4bc1869382801a6553b7edccc; standalone Node execution and CI integration pending.
- Read-only production query: zero nonterminal Arena rooms and zero scheduled matches within +/-2h. Underlying game state not independently cleared. No production writes, deployments or load tests.
- Next: run standalone regression, typecheck/build, browser account-switch and alarm tests; reconcile branch with main; verify Journey/Ludo state and timing before production changes. All production performance targets remain unmeasured.

## 2026-12-20 06:23 Africa/Douala
- Main and published marker aligned at 87cceaa1da9cf35d5782861f24d4181553c292d9; browser revision not independently verified.
- Package build/test gate from 4c8bb90c6e7b89351092f1ae5e58a81593d19e81 inspected; lockfile present.
- Added branch-only, read-permission CI workflow at 55c02687eaf2c27037e8161b8207b4fc044321f5: Node 22, npm ci, notification regression, typecheck and build; no deploy step or production credentials supplied. Execution pending.
- Read-only Arena checks: zero nonterminal rooms, zero scheduled matches within +/-2h, zero scheduled today. Journey/Ludo clearance pending. No production writes or deployments.
- Next: inspect CI result, correct failures, reconcile main, verify timing and browser delivery. All production performance targets remain unmeasured.

## 2026-12-20 07:22 Africa/Douala
- CI run 50585727596 job 156088432110 completed successfully: npm ci, notification regression, typecheck and build all passed. No browser or production performance tests.
- Main and mirror marker verified at 87cceaa1da9cf35d5782861f24d4181553c292d9. Branch diverged 9 ahead / 1 behind before this ledger update.
- Read-only Arena checks: zero nonterminal rooms, zero scheduled matches within +/-2h, zero today. Independent Journey/Ludo clearance and browser-served revision remain outstanding.
- No production writes or deployment. Reconcile main into isolated branch and rerun CI before considering release; browser notification/alarm and gameplay timing tests remain required.

## 2026-12-20 13:17 Africa/Douala
- Fresh main: 558a9a044bfb96925f5734582be00831c03661ef (Bible readability ledger change); mirror marker: 87cceaa1da9cf35d5782861f24d4181553c292d9. Source and mirror no longer identical; reconcile and validate before deployment.
- Fresh read-only Arena counts: zero nonterminal rooms, zero scheduled within +/-2h, zero scheduled today. No independent current Journey/Ludo clearance.
- Earlier reported reconciled CI run 50596286920 passed; not independently rechecked in this batch. Earlier SQL inspection identified 45s awaiting-roll threshold and command locking; runtime behavior and duration remain unverified.
- No production writes, load tests or deployments. Public search did not establish browser-served revision. All performance acceptance targets remain unmeasured.
- Next: reconcile current main, trace Journey deadline initialization, add executable timing/idempotency tests, validate witness isolation and browser delivery before release.
