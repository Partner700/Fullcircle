# Release 338: tent group and profile access

Production database migration `20261227020503` adds separate editable display names to existing tent and camp identifiers and server-authorized tent group information, requests and review. The group UI uses the production RPC contracts. Existing interactions, role assignments and streak rules are preserved. An Instructor may approve or deny a Sentry removal suggestion; only an approval removes the requested membership. The legacy removal endpoint is now restricted. Database smoke tests used rolled-back transactions, so no actual resident was removed or notified by the tests.

Mobile deployment uses an independently verified immutable release snapshot. The release checks confirm type checking, startup recovery, avatar identity wiring, member controls, and message request popups.
