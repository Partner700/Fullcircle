# Release 326 — city communities and International subscription (DRAFT)

This branch and SQL are staging work, **not deployed**. Use a reviewed Supabase migration for production, not an unreviewed script. Production Release 325 remains active.

- City key comprises country and normalized city. Home location is distinct from the selected community. Free/Standard (2,000 CFA): home; Premium (5,000 CFA): one city at a time nationally; International (10,000 CFA): one city at a time globally.
- Preserve user account, tent, earned balance, streaks and existing records. Users without confirmed cities need to confirm; do not guess from a continent zone. Existing private tent duties and admin workflows remain subject to their separate permissions.
- International: one shirt once, one personal FCX ticket per paid period subject to capacity, unlimited eligible personal Denarii spending (not transfers, stakes, gifting or earned leaderboard value), 75% off eligible personal cash purchases, including all Premium benefits. Existing cheaper Premium items stay free. Payment provider checkout minimum still applies.
- SQL compiled and core city/pricing/board checks executed inside a rollback transaction against the current schema. No production migration or real payment was committed. Before release: verify paid tier lifecycle, actual payment/FCX fulfillment, legacy Arena guest and share/notification routes, all RLS paths with multiple test users and device regression, and home-city confirmation rollout. No automatic deployment from this branch.
