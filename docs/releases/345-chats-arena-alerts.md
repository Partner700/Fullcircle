# Release 345 — Chats and Arena alerts

- Five equal resident and sentry shortcuts: Home, Reading, Games, Chats, Boards.
- Chats inbox with existing private conversations, pinned Tent, existing Tent message requests (accept/decline), and tagged Scripture insight/question replies.
- Tent and direct conversations use full-height embedded pages, with back navigation and existing member/trophy/call controls.
- Live Arena notices offer Witness and Challenge. Challenge opens the existing game-call player selection and confirmation. Native notification action buttons depend on platform support.
- Preserves subscription checks and existing messaging permissions. No database migration.
- Source build: 7fed4971a4068a2f230733fede278cad9158191f
- Immutable CDN snapshot: cde31cc5d27e48b27d1427621bc09add08577c5f
- Type check and production build succeeded. Targeted navigation and chat tests passed; corrected the legacy navigation assertions. The separately configured GitHub Pages workflow failed because Pages is not enabled/configured for that repository.
