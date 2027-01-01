# Release 352 recovery and Crystal Ball hotfix — 1 January 2027

This is a shell/worker hotfix against the existing verified Release 352 compiled application. The hashed application entry, release manifest, and stylesheet are unchanged, so the release number remains 352.

- GitHub Pages clients can recover the same app through PartnerTAI, and PartnerTAI clients can recover through GitHub Pages. Recovery keeps the original signed-in origin; the alternate direct link is a manual option.
- The worker no longer depends on Promise.any or Promise.allSettled being present in older Android WebViews. Cold first visits defer worker installation until the React app mounts. Explicit recovery downloads startup dependencies again without clearing resident storage or global app caches.
- Added bounded registration/probe deadlines and stopped the automatic repeating offline retry loop.
- The production Crystal Ball RPCs return the server-verified answer and confirmed one-Fig credit in their existing notice field, with idempotent retries. The quiz response cannot be overwritten with a stale wrong draft after an owned Crystal Ball auto-answer. Weekly quiz results retain their original release schedule.
- Existing recent results audit: 32 paid quiz Crystal answers were correct and all 3 affected released quiz totals matched recalculated scores; one recent Daily Game use was also recorded correct with 1 Fig. No historical balance changes were made.
- SQL lives in scripts/crystal-ball-answer-reveal.sql; a synthetic rollback-only production smoke test is in scripts/crystal-ball-rollback-smoke.sql.
- Targeted worker startup regression and existing latest-release mirror test passed. No React bundle rebuild is required for this hotfix.
