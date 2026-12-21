-- One-off Christmas gift, additive and safe to rerun.
CREATE TABLE IF NOT EXISTS private.fc_christmas_2026_grants (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 granted_at timestamptz NOT NULL DEFAULT now(),
 relic_count integer NOT NULL,
 relic_units integer NOT NULL
);
ALTER TABLE private.fc_christmas_2026_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_christmas_2026_grants FROM PUBLIC, anon, authenticated;
WITH catalog AS (
 SELECT id, CASE WHEN coalesce(denarii_cost,money_price_xaf*20,0)>=5000 THEN 1 ELSE 5 END qty
 FROM public.relic_types WHERE is_active
), new_grants AS (
 INSERT INTO private.fc_christmas_2026_grants(user_id,relic_count,relic_units)
 SELECT p.id,(SELECT count(*) FROM catalog),(SELECT sum(qty) FROM catalog) FROM public.profiles p
 ON CONFLICT(user_id) DO NOTHING RETURNING user_id
), inventory AS (
 INSERT INTO public.relic_inventory(user_id,relic_type_id,quantity,source_description)
 SELECT g.user_id,c.id,c.qty,'Instructor grant Christmas 2026' FROM new_grants g CROSS JOIN catalog c
 ON CONFLICT(user_id,relic_type_id) DO UPDATE SET quantity=public.relic_inventory.quantity+excluded.quantity,source_description=excluded.source_description
 RETURNING user_id
), month_grants AS (
 INSERT INTO public.subscriptions(user_id,status,trial_started_at,trial_ends_at,amount,currency)
 SELECT g.user_id,'trial',now(),now()+interval '1 month',0,'XAF' FROM new_grants g
 ON CONFLICT(user_id) DO UPDATE SET
 status=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN 'active' ELSE 'trial' END,
 current_period_end=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.current_period_end+interval '1 month' ELSE public.subscriptions.current_period_end END,
 trial_started_at=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.trial_started_at ELSE now() END,
 trial_ends_at=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.trial_ends_at ELSE greatest(now(),coalesce(public.subscriptions.trial_ends_at,now()))+interval '1 month' END,
 updated_at=now()
 RETURNING user_id
)
SELECT count(*) FROM month_grants;
