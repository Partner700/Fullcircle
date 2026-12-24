-- Second Christmas grant: complimentary entitlement, no fabricated cash payments.
CREATE TABLE IF NOT EXISTS private.fc_christmas_2026_premium_grants (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 granted_at timestamptz NOT NULL DEFAULT now(),
 period_end timestamptz NOT NULL,
 relic_count integer NOT NULL,
 relic_units integer NOT NULL,
 CHECK (period_end > granted_at)
);
ALTER TABLE private.fc_christmas_2026_premium_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_christmas_2026_premium_grants FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.fc_tier(p_user uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO '' AS $function$
 SELECT CASE WHEN NOT private.fc_billing_enabled() THEN 'legacy'
 WHEN EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=p_user AND d.plan_id='international' AND d.period_start<=now() AND d.period_end>now()) THEN 'international'
 WHEN EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=p_user AND d.plan_id='premium' AND d.period_start<=now() AND d.period_end>now())
 OR EXISTS(SELECT 1 FROM private.fc_christmas_2026_premium_grants g WHERE g.user_id=p_user AND g.granted_at<=now() AND g.period_end>now()) THEN 'premium'
 WHEN public.has_current_subscription_access(p_user) THEN 'standard' ELSE 'free' END
$function$;

CREATE OR REPLACE FUNCTION private.fc_grant_monthly_freezers()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE n integer;
BEGIN
 IF NOT private.fc_billing_enabled() THEN RETURN 0; END IF;
 WITH eligible AS (
 SELECT d.user_id FROM public.subscription_payment_deliveries d WHERE d.plan_id IN ('premium','international') AND d.period_start<=now() AND d.period_end>now()
 UNION SELECT g.user_id FROM private.fc_christmas_2026_premium_grants g WHERE g.granted_at<=now() AND g.period_end>now()
 ), granted AS (
 INSERT INTO private.fc_premium_freezer_grants(user_id,grant_month)
 SELECT user_id,date_trunc('month',timezone('Africa/Douala',now()))::date FROM eligible
 ON CONFLICT DO NOTHING RETURNING user_id
 )
 INSERT INTO public.streak_freezers(user_id,freezer_type,source)
 SELECT g.user_id,kind,'payment' FROM granted g CROSS JOIN (VALUES('daily'),('daily'),('daily'),('weekly')) f(kind);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;

WITH catalog AS (
 SELECT id, CASE WHEN coalesce(denarii_cost,money_price_xaf*20,0)>=5000 THEN 1 ELSE 5 END qty
 FROM public.relic_types WHERE is_active
), new_grants AS (
 INSERT INTO private.fc_christmas_2026_premium_grants(user_id,period_end,relic_count,relic_units)
 SELECT p.id,now()+interval '31 days',(SELECT count(*) FROM catalog),(SELECT sum(qty) FROM catalog) FROM public.profiles p
 ON CONFLICT(user_id) DO NOTHING RETURNING user_id
), inventory AS (
 INSERT INTO public.relic_inventory(user_id,relic_type_id,quantity,source_description)
 SELECT g.user_id,c.id,c.qty,'Instructor grant Christmas 2026 Premium' FROM new_grants g CROSS JOIN catalog c
 ON CONFLICT(user_id,relic_type_id) DO UPDATE SET quantity=public.relic_inventory.quantity+excluded.quantity,source_description=excluded.source_description
 RETURNING user_id
), month_grants AS (
 INSERT INTO public.subscriptions(user_id,status,trial_started_at,trial_ends_at,amount,currency)
 SELECT g.user_id,'trial',now(),now()+interval '31 days',0,'XAF' FROM new_grants g
 ON CONFLICT(user_id) DO UPDATE SET
 status=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN 'active' ELSE 'trial' END,
 current_period_end=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.current_period_end+interval '31 days' ELSE public.subscriptions.current_period_end END,
 trial_started_at=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.trial_started_at ELSE now() END,
 trial_ends_at=CASE WHEN public.subscriptions.status IN ('active','grace') AND public.subscriptions.current_period_end>now() THEN public.subscriptions.trial_ends_at ELSE greatest(now(),coalesce(public.subscriptions.trial_ends_at,now()))+interval '31 days' END,
 updated_at=now()
 RETURNING user_id
)
SELECT count(*) FROM month_grants;
SELECT private.fc_grant_monthly_freezers();