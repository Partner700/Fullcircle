-- Tier-aware web client and checkout have been published.
-- Preserve the one-default-plan constraint; premium is offered via the service-only quote RPC.
UPDATE private.fc_billing_switch SET enabled=true WHERE singleton;