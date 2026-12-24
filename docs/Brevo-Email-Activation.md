# Full Circle / Brevo email rollout (staged; not live)
The UI release is independent. Existing authentication SMTP is unchanged.
- Award and bonus messages: new eligible notifications only, separate opt-in; authenticated verified email, profile language, user's stored IANA time zone; private outbox and service-role-only worker. At most 200 attempts over a rolling 24h; no automatic retries on ambiguous delivery.
- Community email: English/French event, update and inactivity campaign content, separate opt-in. The campaign variants deliberately contain Brevo's standard unsubscribe placeholder. Marketing campaigns must be created as drafts with dedicated opted-in contact lists, provider unsubscribe reconciliation and consent rechecking before send. No marketing delivery is implemented or enabled in this branch.
- Settings: opt-in unchecked by default. Members may change their choices without affecting login email.
## Secure activation
1. Verify Supabase dashboard access for project ovusyeqbmtvfcrlflrbf. Create the approved restricted Brevo API key restricted to relevant email, campaigns, contacts resources. Store in Edge Function secrets as BREVO_API_KEY; never in git, client env, SQL history or log.
2. Confirm the verified Brevo sender, set BREVO_SENDER_EMAIL; validate sender domain authentication and daily send allowance. Keep BREVO_SEND_ENABLED false.
3. Review/test migration in staging and deploy worker with verify_jwt=true; then verify using a single owner-approved test recipient, not a bulk send. Review settings and RLS in both apps.
4. Once recipient consent and provider response are verified, set BREVO_SEND_ENABLED=true and configure secure authenticated scheduler to invoke worker; monitor provider accepted deliveries and review queue; leave campaigns disabled until provider opt-out synchronization and recipient targeting verified.
5. Finish campaign scheduling and inactive-user eligibility using actual engagement signals; explicit event-area filtering must respect current physical home/consented region and avoid duplicate notices. Release actual update notices only after a confirmed deployment with approved copy.
Provider docs: https://developers.brevo.com/reference/send-transac-email and https://developers.brevo.com/reference/create-email-campaign.
