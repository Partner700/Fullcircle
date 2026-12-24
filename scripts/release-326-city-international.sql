-- Release 326: city context and International tier. Existing financial and social history is preserved.
-- Verified in rollback transactions against the current production schema; apply once using a tracked migration.
INSERT INTO public.subscription_plans(id,name,amount_xaf,duration_days,is_active,demo_amount_xaf)
VALUES ('international','Full Circle International',10000,31,false,25)
ON CONFLICT(id) DO NOTHING;
CREATE OR REPLACE FUNCTION private.fc_tier(p_user uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN NOT private.fc_billing_enabled() THEN 'legacy'
 WHEN EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=p_user AND d.plan_id='international' AND d.period_start<=now() AND d.period_end>now()) THEN 'international'
 WHEN EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=p_user AND d.plan_id='premium' AND d.period_start<=now() AND d.period_end>now()) THEN 'premium'
 WHEN public.has_current_subscription_access(p_user) THEN 'standard' ELSE 'free' END
$$;
CREATE OR REPLACE FUNCTION private.fc_price(p_tier text,p_base numeric,p_expensive boolean,p_cash boolean,p_gift boolean DEFAULT false)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_base IS NULL OR p_base<=0 THEN NULL
 WHEN p_gift OR p_tier NOT IN ('standard','premium','international') THEN ceil(p_base)::int
 WHEN p_tier='international' AND NOT p_cash THEN 0
 WHEN p_tier IN ('premium','international') AND NOT p_expensive THEN 0
 ELSE CASE WHEN p_cash AND p_tier='international' THEN ceil(p_base/4)::int WHEN p_cash THEN least(ceil(p_base),greatest(100,ceil(p_base/(CASE WHEN p_tier IN ('premium','international') THEN 4 ELSE 2 END))))::int
 ELSE ceil(p_base/(CASE WHEN p_tier IN ('premium','international') THEN 4 ELSE 2 END))::int END END
$$;
-- International paid renewal queues behind existing International periods; upgrade from a lower tier starts now.
CREATE OR REPLACE FUNCTION public.finalize_subscription_payment(p_payment_id uuid, p_provider_reference text, p_verified_amount numeric, p_verified_currency text, p_verification jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_payment public.mobile_money_payments%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_delivery public.subscription_payment_deliveries%ROWTYPE;
  v_existing_end timestamptz;
  v_trial_end timestamptz;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_delivery_inserted boolean := false;
  v_subscription_repaired boolean := false;
  v_currency text := upper(trim(coalesce(p_verified_currency, '')));
  v_plan_id text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'CamPay confirmation is service-only.';
  END IF;
  IF p_verified_amount IS NULL OR p_verified_amount <= 0 THEN
    RAISE EXCEPTION 'CamPay did not provide a valid verified amount.';
  END IF;
  IF v_currency <> 'XAF' THEN
    RAISE EXCEPTION 'Unexpected CamPay currency: %', coalesce(nullif(v_currency, ''), 'missing');
  END IF;

  SELECT * INTO v_payment
  FROM public.mobile_money_payments
  WHERE id = p_payment_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found.'; END IF;
  IF v_payment.purchase_kind <> 'subscription' THEN
    RAISE EXCEPTION 'Payment is not a subscription checkout.';
  END IF;

  /* Serialize subscription deliveries per account so simultaneous confirmed
     payments extend one after another instead of sharing the same end date. */
  PERFORM pg_advisory_xact_lock(hashtextextended(v_payment.user_id::text, 0));

  IF lower(v_payment.status) IN ('failed', 'cancelled', 'canceled', 'expired') THEN
    RAISE EXCEPTION 'A failed payment cannot be confirmed.';
  END IF;
  IF lower(v_payment.status) = 'rejected'
     AND coalesce(v_payment.rejection_reason, '') <> 'Payment was not confirmed within 35 seconds.' THEN
    RAISE EXCEPTION 'A rejected payment cannot be confirmed.';
  END IF;
  IF upper(coalesce(v_payment.currency_code, '')) <> v_currency THEN
    RAISE EXCEPTION 'Verified currency does not match the checkout.';
  END IF;
  IF round(v_payment.amount_local, 2) <> round(p_verified_amount, 2) THEN
    RAISE EXCEPTION 'Verified amount does not match the checkout.';
  END IF;
  IF v_payment.provider_reference IS NOT NULL
     AND p_provider_reference IS NOT NULL
     AND v_payment.provider_reference <> p_provider_reference THEN
    RAISE EXCEPTION 'Verified provider reference does not match the checkout.';
  END IF;

  v_plan_id := coalesce(nullif(v_payment.purchase_metadata->>'plan_id', ''), 'monthly');
  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = v_plan_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription plan not found.'; END IF;

  SELECT current_period_end, trial_ends_at INTO v_existing_end,v_trial_end
  FROM public.subscriptions
  WHERE user_id = v_payment.user_id
  FOR UPDATE;
  IF v_plan.id IN ('premium','international') THEN
    SELECT greatest(now(),coalesce(max(d.period_end),now())) INTO v_period_start FROM public.subscription_payment_deliveries d WHERE d.user_id=v_payment.user_id AND d.plan_id=v_plan.id;
  ELSE v_period_start := greatest(now(),coalesce(v_existing_end,now()),coalesce(v_trial_end,now())); END IF;
  v_period_end := v_period_start + make_interval(days => v_plan.duration_days);

  INSERT INTO public.subscription_payment_deliveries(
    payment_id, user_id, plan_id, period_start, period_end
  ) VALUES (
    v_payment.id, v_payment.user_id, v_plan.id, v_period_start, v_period_end
  )
  ON CONFLICT (payment_id) DO NOTHING
  RETURNING * INTO v_delivery;
  v_delivery_inserted := FOUND;

  IF NOT v_delivery_inserted THEN
    SELECT * INTO v_delivery
    FROM public.subscription_payment_deliveries
    WHERE payment_id = v_payment.id;
  END IF;

  IF v_delivery_inserted OR NOT EXISTS (
    SELECT 1 FROM public.subscriptions subscription
    WHERE subscription.user_id = v_payment.user_id
      AND subscription.status = 'active'
      AND subscription.current_period_end >= v_delivery.period_end
  ) THEN
    INSERT INTO public.subscriptions(
      user_id, status, trial_started_at, trial_ends_at, current_period_end,
      payment_method, payment_reference, amount, currency
    ) VALUES (
      v_payment.user_id, 'active', now(), now(), greatest(v_delivery.period_end,coalesce(v_trial_end,now())),
      v_payment.payment_method, v_payment.reference, v_payment.amount_local, v_currency
    )
    ON CONFLICT (user_id) DO UPDATE
    SET status = 'active',
        current_period_end = greatest(
          coalesce(public.subscriptions.current_period_end, EXCLUDED.current_period_end),
          EXCLUDED.current_period_end
        ),
        payment_method = EXCLUDED.payment_method,
        payment_reference = EXCLUDED.payment_reference,
        amount = EXCLUDED.amount,
        currency = EXCLUDED.currency,
        updated_at = now();
    v_subscription_repaired := true;
  END IF;

  UPDATE public.mobile_money_payments
  SET status = 'confirmed',
      confirmed_by = NULL,
      confirmed_at = coalesce(confirmed_at, now()),
      relic_granted_at = coalesce(relic_granted_at, now()),
      provider_reference = coalesce(provider_reference, nullif(trim(p_provider_reference), '')),
      verified_amount_local = p_verified_amount,
      verified_currency_code = v_currency,
      provider_verification = coalesce(p_verification, '{}'::jsonb),
      rejection_reason = NULL
  WHERE id = p_payment_id;

  IF v_delivery_inserted THEN
    PERFORM public.notify_user(
      v_payment.user_id,
      NULL,
      'payment',
      'Subscription active',
      'Your Full Circle subscription is active through '
        || to_char(v_delivery.period_end AT TIME ZONE 'Africa/Douala', 'Mon DD, YYYY') || '.',
      'subscribe',
      jsonb_build_object(
        'status', 'confirmed',
        'payment_id', v_payment.id,
        'period_end', v_delivery.period_end
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'payment_id', p_payment_id,
    'status', 'confirmed',
    'newly_granted', v_delivery_inserted OR v_subscription_repaired,
    'period_end', v_delivery.period_end
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fc_subscription_plan_quote(p_plan_id text)
 RETURNS SETOF subscription_plans
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT p.* FROM public.subscription_plans p WHERE p.id=p_plan_id AND (p.is_active OR (p.id IN ('premium','international') AND private.fc_billing_enabled())) AND auth.role()='service_role'
$function$;

CREATE OR REPLACE FUNCTION private.fc_own_fcx_price(p_user uuid, p_base integer)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT CASE WHEN private.fc_tier(p_user) IN ('premium','international') THEN 2500 ELSE p_base END $function$;

CREATE OR REPLACE FUNCTION private.fc_grant_monthly_freezers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE n integer;
BEGIN
 IF NOT private.fc_billing_enabled() THEN RETURN 0; END IF;
 WITH granted AS (
 INSERT INTO private.fc_premium_freezer_grants(user_id,grant_month)
 SELECT DISTINCT d.user_id,date_trunc('month',timezone('Africa/Douala',now()))::date FROM public.subscription_payment_deliveries d
 WHERE d.plan_id IN ('premium','international') AND d.period_start<=now() AND d.period_end>now()
 ON CONFLICT DO NOTHING RETURNING user_id
 )
 INSERT INTO public.streak_freezers(user_id,freezer_type,source)
 SELECT g.user_id,kind,'payment' FROM granted g CROSS JOIN (VALUES('daily'),('daily'),('daily'),('weekly')) f(kind);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $function$;

CREATE TABLE private.fc_international_shirts (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 first_payment_id uuid NOT NULL REFERENCES public.subscription_payment_deliveries(payment_id),
 created_at timestamptz NOT NULL DEFAULT now(), size text CHECK(size IN ('XS','S','M','L','XL','XXL','XXXL')),
 requested_at timestamptz, fulfilled_at timestamptz, fulfilled_by uuid REFERENCES public.profiles(id)
);
CREATE TABLE private.fc_international_fcx_claims (
 payment_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 event_id uuid NOT NULL REFERENCES public.fcx_events(id), claimed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.fc_international_shirts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.fc_international_fcx_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_international_shirts,private.fc_international_fcx_claims FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_after_premium_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.plan_id IN ('premium','international') THEN PERFORM private.fc_grant_monthly_freezers(); END IF;
 IF NEW.plan_id='international' THEN
   INSERT INTO private.fc_international_shirts(user_id,first_payment_id) VALUES(NEW.user_id,NEW.payment_id) ON CONFLICT(user_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.get_my_international_benefits() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('tier',private.fc_tier(auth.uid()),
 'shirt', (SELECT jsonb_build_object('size',s.size,'requested_at',s.requested_at,'fulfilled_at',s.fulfilled_at) FROM private.fc_international_shirts s WHERE s.user_id=auth.uid()),
 'fcx_ticket_available',EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=auth.uid() AND d.plan_id='international' AND d.period_start<=now() AND d.period_end>now() AND NOT EXISTS(SELECT 1 FROM private.fc_international_fcx_claims c WHERE c.payment_id=d.payment_id))) WHERE auth.uid() IS NOT NULL
$$;
CREATE OR REPLACE FUNCTION public.request_international_shirt(p_size text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); v_size text:=upper(trim(p_size));
BEGIN
 IF actor IS NULL OR v_size NOT IN ('XS','S','M','L','XL','XXL','XXXL') THEN RAISE EXCEPTION 'Choose your T-shirt size.'; END IF;
 UPDATE private.fc_international_shirts SET size=v_size,requested_at=coalesce(requested_at,now()) WHERE user_id=actor AND fulfilled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'No unfulfilled International T-shirt entitlement.'; END IF;
 RETURN public.get_my_international_benefits();
END $$;
CREATE OR REPLACE FUNCTION public.get_international_shirt_orders() RETURNS TABLE(user_id uuid,display_name text,size text,requested_at timestamptz,fulfilled_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT camp_management.is_admin() THEN RAISE EXCEPTION 'Administrator access required.'; END IF;
 RETURN QUERY SELECT s.user_id,p.display_name,s.size,s.requested_at,s.fulfilled_at FROM private.fc_international_shirts s JOIN public.profiles p ON p.id=s.user_id WHERE s.requested_at IS NOT NULL ORDER BY s.fulfilled_at NULLS FIRST,s.requested_at;
END $$;
CREATE OR REPLACE FUNCTION public.fulfill_international_shirt(p_user_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT camp_management.is_admin() THEN RAISE EXCEPTION 'Administrator access required.'; END IF;
 UPDATE private.fc_international_shirts SET fulfilled_at=now(),fulfilled_by=auth.uid() WHERE user_id=p_user_id AND requested_at IS NOT NULL AND fulfilled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'No pending T-shirt order.'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.claim_international_fcx_ticket(p_event_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); event public.fcx_events%ROWTYPE; delivery uuid; registration uuid;
BEGIN
 IF actor IS NULL OR private.fc_tier(actor)<>'international' THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: International subscription for included FCX ticket'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,0));
 SELECT id INTO registration FROM public.fcx_registrations WHERE event_id=p_event_id AND user_id=actor;
 IF FOUND THEN RETURN jsonb_build_object('registration_id',registration,'already_registered',true,'cost',0); END IF;
 SELECT payment_id INTO delivery FROM public.subscription_payment_deliveries d WHERE user_id=actor AND plan_id='international' AND period_start<=now() AND period_end>now()
 AND NOT EXISTS(SELECT 1 FROM private.fc_international_fcx_claims c WHERE c.payment_id=d.payment_id) ORDER BY period_start LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Your included FCX ticket has already been used for this subscription period.'; END IF;
 SELECT * INTO event FROM public.fcx_events WHERE id=p_event_id AND is_active FOR UPDATE;
 IF NOT FOUND OR event.event_date IS NULL OR event.event_date < timezone('Africa/Douala',now())::date THEN RAISE EXCEPTION 'This FCX edition is no longer open.'; END IF;
 IF (SELECT count(*) FROM public.fcx_registrations WHERE event_id=event.id)+public.fcx_pending_paid_spots(event.id)>=event.capacity THEN RAISE EXCEPTION 'All FCX places are booked or held by pending payments.'; END IF;
 IF EXISTS(SELECT 1 FROM public.mobile_money_payments m WHERE m.status='pending' AND m.user_id=actor AND m.purchase_metadata->>'event_id'=event.id::text AND (m.purchase_kind='fcx_ticket' OR coalesce(m.purchase_metadata->>'attendee_id',actor::text)=actor::text)) THEN RAISE EXCEPTION 'Resolve your pending FCX payment before claiming your ticket.'; END IF;
 INSERT INTO public.fcx_registrations(event_id,user_id,payment_source,added_by) VALUES(event.id,actor,'app',actor) RETURNING id INTO registration;
 INSERT INTO private.fc_international_fcx_claims(payment_id,user_id,event_id) VALUES(delivery,actor,event.id);
 RETURN jsonb_build_object('registration_id',registration,'already_registered',false,'cost',0);
END $$;
REVOKE ALL ON FUNCTION public.get_my_international_benefits() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_my_international_benefits() TO authenticated;
REVOKE ALL ON FUNCTION public.request_international_shirt(text) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.request_international_shirt(text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_international_shirt_orders() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_international_shirt_orders() TO authenticated;
REVOKE ALL ON FUNCTION public.fulfill_international_shirt(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.fulfill_international_shirt(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.claim_international_fcx_ticket(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.claim_international_fcx_ticket(uuid) TO authenticated;

-- Do not place fictitious currency in the ledger or allow included stock to fund gifts.
ALTER TABLE public.relic_inventory ADD COLUMN personal_only_quantity integer NOT NULL DEFAULT 0 CHECK(personal_only_quantity>=0 AND personal_only_quantity<=quantity);
ALTER TABLE public.streak_freezers ADD COLUMN personal_only boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION private.fc_clamp_personal_relics() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.quantity<OLD.quantity THEN NEW.personal_only_quantity:=least(OLD.personal_only_quantity,NEW.quantity); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fc_clamp_personal_relics BEFORE UPDATE OF quantity ON public.relic_inventory FOR EACH ROW EXECUTE FUNCTION private.fc_clamp_personal_relics();
REVOKE ALL ON FUNCTION private.fc_clamp_personal_relics() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.claim_premium_market_relic(p_slug text, p_pack_size integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=auth.uid(); r public.relic_types%ROWTYPE; n integer;
BEGIN
 IF actor IS NULL OR private.fc_tier(actor) NOT IN ('premium','international') THEN RAISE EXCEPTION 'Premium membership required'; END IF;
 SELECT * INTO r FROM public.relic_types WHERE slug=p_slug AND is_active;
 IF NOT FOUND OR private.fc_relic_expensive(r.denarii_cost,r.money_price_xaf,r.money_price_usd) THEN RAISE EXCEPTION 'This relic is not a free Premium offer'; END IF;
 n:=coalesce(p_pack_size,1);
 IF n<1 OR n>100 OR (n=1 AND coalesce(r.denarii_cost,0)<=0 AND coalesce(r.money_price_xaf,0)<=0 AND coalesce(r.money_price_usd,0)<=0) OR (n>1 AND coalesce((r.cash_bundles->>n::text)::numeric,0)<=0) THEN RAISE EXCEPTION 'Offer unavailable'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
 INSERT INTO public.relic_inventory(user_id,relic_type_id,quantity,source_description,personal_only_quantity) VALUES(actor,r.id,n,'Premium self purchase',CASE WHEN private.fc_tier(actor)='international' THEN n ELSE 0 END)
 ON CONFLICT(user_id,relic_type_id) DO UPDATE SET quantity=public.relic_inventory.quantity+excluded.quantity,source_description=excluded.source_description,personal_only_quantity=public.relic_inventory.personal_only_quantity+excluded.personal_only_quantity;
 RETURN jsonb_build_object('success',true,'quantity',n);
END $function$;
CREATE OR REPLACE FUNCTION public.purchase_relic(p_user_id uuid, p_relic_slug text, p_currency text DEFAULT 'denarii'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_relic public.relic_types%ROWTYPE;
  v_balance bigint;
  v_cost integer;
  v_service_request boolean := coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role';
BEGIN
  IF NOT v_service_request AND (auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id) THEN
    RAISE EXCEPTION 'You can only purchase relics for your own account.';
  END IF;
  IF p_currency NOT IN ('denarii', 'money', 'campay') THEN
    RAISE EXCEPTION 'Unsupported payment method.';
  END IF;
  IF p_currency <> 'denarii' AND NOT v_service_request THEN
    RAISE EXCEPTION 'Real-money relics are granted only after verified payment.';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User account not found.'; END IF;

  SELECT * INTO v_relic FROM public.relic_types WHERE slug = p_relic_slug AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Relic not found.'; END IF;

  IF p_currency = 'denarii' THEN
    IF v_relic.denarii_cost IS NULL OR v_relic.denarii_cost <= 0 THEN
      RAISE EXCEPTION '% cannot be bought with denarii.', v_relic.name;
    END IF;
    v_cost := private.fc_price(private.fc_tier(p_user_id),v_relic.denarii_cost,private.fc_relic_expensive(v_relic.denarii_cost,v_relic.money_price_xaf,v_relic.money_price_usd),false,false);
    SELECT coalesce(sum(amount), 0) INTO v_balance
    FROM public.denarii_ledger_entries WHERE user_id = p_user_id;
    IF v_balance < v_cost THEN
      RAISE EXCEPTION 'Insufficient denarii. You need % but have %.', v_cost, v_balance;
    END IF;
    IF v_cost>0 THEN INSERT INTO public.denarii_ledger_entries (
      user_id, amount, source_type, description
    ) VALUES (
      p_user_id, -v_cost, 'relic_purchase', 'Purchased ' || v_relic.name
    ); END IF;
  ELSIF v_relic.money_price_xaf IS NULL OR v_relic.money_price_xaf <= 0 THEN
    RAISE EXCEPTION '% cannot be bought with real money.', v_relic.name;
  END IF;

  INSERT INTO public.relic_inventory (
    user_id, relic_type_id, quantity, source_description, personal_only_quantity
  ) VALUES (
    p_user_id, v_relic.id, 1, 'Purchased with ' || p_currency, CASE WHEN p_currency='denarii' AND private.fc_tier(p_user_id)='international' THEN 1 ELSE 0 END
  )
  ON CONFLICT (user_id, relic_type_id) DO UPDATE
  SET quantity = public.relic_inventory.quantity + 1,
      source_description = EXCLUDED.source_description,
      personal_only_quantity = public.relic_inventory.personal_only_quantity + EXCLUDED.personal_only_quantity;

  RETURN jsonb_build_object(
    'success', true,
    'method', p_currency,
    'relic_id', v_relic.id,
    'relic_slug', v_relic.slug
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.purchase_daily_freezer_secure()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user_id uuid := auth.uid(); v_cost integer := 6000; v_balance bigint; v_freezer_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  v_cost:=private.fc_price(private.fc_tier(v_user_id),v_cost,v_cost>=5000,false,false);
  PERFORM 1 FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  SELECT coalesce(sum(amount), 0) INTO v_balance FROM public.denarii_ledger_entries WHERE user_id = v_user_id;
  IF v_balance < v_cost THEN RAISE EXCEPTION 'Insufficient denarii. You need % but have %.', v_cost, v_balance; END IF;
  IF v_cost>0 THEN INSERT INTO public.denarii_ledger_entries(user_id, amount, source_type, description)
  VALUES (v_user_id, -v_cost, 'freezer_daily', 'Daily streak freezer purchased'); END IF;
  INSERT INTO public.streak_freezers(user_id, freezer_type, source, personal_only)
  VALUES (v_user_id, 'daily', 'denarii',private.fc_tier(v_user_id)='international') RETURNING id INTO v_freezer_id;
  INSERT INTO public.denarii_purchases(user_id, purchase_type, amount, reference_id)
  VALUES (v_user_id, 'freezer_daily', v_cost, v_freezer_id::text);
  RETURN jsonb_build_object('success', true, 'freezer_id', v_freezer_id, 'cost', v_cost);
END;
$function$;
CREATE OR REPLACE FUNCTION public.purchase_weekly_freezer_secure()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user_id uuid := auth.uid(); v_cost integer := 18000; v_balance bigint; v_freezer_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  v_cost:=private.fc_price(private.fc_tier(v_user_id),v_cost,v_cost>=5000,false,false);
  PERFORM 1 FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  SELECT coalesce(sum(amount), 0) INTO v_balance FROM public.denarii_ledger_entries WHERE user_id = v_user_id;
  IF v_balance < v_cost THEN RAISE EXCEPTION 'Insufficient denarii. You need % but have %.', v_cost, v_balance; END IF;
  IF v_cost>0 THEN INSERT INTO public.denarii_ledger_entries(user_id, amount, source_type, description)
  VALUES (v_user_id, -v_cost, 'freezer_weekly', 'Weekly streak freezer purchased'); END IF;
  INSERT INTO public.streak_freezers(user_id, freezer_type, source, personal_only)
  VALUES (v_user_id, 'weekly', 'denarii',private.fc_tier(v_user_id)='international') RETURNING id INTO v_freezer_id;
  INSERT INTO public.denarii_purchases(user_id, purchase_type, amount, reference_id)
  VALUES (v_user_id, 'freezer_weekly', v_cost, v_freezer_id::text);
  RETURN jsonb_build_object('success', true, 'freezer_id', v_freezer_id, 'cost', v_cost);
END;
$function$;
CREATE OR REPLACE FUNCTION public.purchase_game_assist(p_narrative_date date, p_level integer, p_assist_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_cost integer;
  v_source text;
  v_balance bigint;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF p_level NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'Invalid game level.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.daily_narratives WHERE narrative_date = p_narrative_date) THEN
    RAISE EXCEPTION 'Narrative not found.';
  END IF;

  IF p_assist_type = 'hint' THEN
    v_cost := 50;
    v_source := 'hint_purchase';
  ELSIF p_assist_type = 'answer_reveal' THEN
    v_cost := 100;
    v_source := 'answer_reveal';
  ELSE
    RAISE EXCEPTION 'Unsupported game assist.';
  END IF;

  IF private.fc_tier(v_user_id)='international' THEN v_cost:=0; END IF;
  PERFORM 1 FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  SELECT coalesce(sum(amount), 0) INTO v_balance
  FROM public.denarii_ledger_entries WHERE user_id = v_user_id;
  IF v_balance < v_cost THEN RAISE EXCEPTION 'Insufficient denarii.'; END IF;

  IF v_cost>0 THEN INSERT INTO public.denarii_ledger_entries (
    user_id, amount, source_type, source_reference, description
  ) VALUES (
    v_user_id, -v_cost, v_source,
    p_narrative_date::text || ':level:' || p_level,
    CASE WHEN p_assist_type = 'hint' THEN 'Game hint' ELSE 'Game answer reveal' END
      || ' on Level ' || p_level
  ); END IF;
  INSERT INTO public.denarii_purchases (user_id, purchase_type, amount, reference_id)
  VALUES (
    v_user_id,
    CASE WHEN p_assist_type = 'hint' THEN 'hint' ELSE 'answer_reveal' END,
    v_cost,
    p_narrative_date::text || ':level:' || p_level
  );
  RETURN jsonb_build_object('success', true, 'cost', v_cost, 'balance', v_balance - v_cost);
END;
$function$;
CREATE OR REPLACE FUNCTION public.create_hidden_challenge(p_item_type text, p_target_ids uuid[], p_difficulty text, p_placement text, p_reference_key text DEFAULT NULL::text, p_message_body text DEFAULT NULL::text, p_reward_denarii integer DEFAULT 0, p_reward_relic_type_id uuid DEFAULT NULL::uuid, p_reward_relic_quantity integer DEFAULT 0, p_reward_freezer_type text DEFAULT NULL::text, p_reward_freezer_quantity integer DEFAULT 0, p_mine_penalty_denarii integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_token public.hidden_item_tokens%ROWTYPE;
  v_challenge_id uuid;
  v_claim_id uuid;
  v_message_id uuid;
  v_target uuid;
  v_target_ids uuid[] := ARRAY[]::uuid[];
  v_target_count integer;
  v_balance bigint := 0;
  v_escrow_denarii bigint := 0;
  v_needed integer := 0;
  v_available integer := 0;
  v_relic_name text;
  v_target_name text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT public.has_current_subscription_access(v_actor) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your subscription or free trial has expired.';
  END IF;
  IF p_item_type NOT IN ('treasure', 'mine') THEN
    RAISE EXCEPTION 'Choose a Treasure Box or a Mine.';
  END IF;
  IF p_difficulty NOT IN ('easy', 'moderate', 'hard') THEN
    RAISE EXCEPTION 'Choose an easy, moderate, or hard question.';
  END IF;
  IF p_placement NOT IN (
    'direct_message', 'verse', 'todays_reading', 'app_open',
    'daily_trivia', 'daily_games'
  ) THEN
    RAISE EXCEPTION 'Choose a supported hiding place.';
  END IF;
  IF p_item_type = 'treasure' AND p_placement NOT IN ('direct_message', 'verse') THEN
    RAISE EXCEPTION 'Treasure Boxes can be hidden in a direct message or a verse insight.';
  END IF;
  IF p_placement IN ('verse', 'todays_reading', 'daily_trivia', 'daily_games')
     AND NULLIF(btrim(coalesce(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Choose where this item will be hidden.';
  END IF;
  IF length(btrim(coalesce(p_message_body, ''))) > 2000 THEN
    RAISE EXCEPTION 'A hidden message or insight cannot exceed 2000 characters.';
  END IF;
  IF coalesce(p_reward_denarii, -1) NOT BETWEEN 0 AND 100000000
     OR coalesce(p_reward_relic_quantity, -1) NOT BETWEEN 0 AND 100
     OR coalesce(p_reward_freezer_quantity, -1) NOT BETWEEN 0 AND 100
     OR coalesce(p_mine_penalty_denarii, -1) NOT BETWEEN 0 AND 100000000 THEN
    RAISE EXCEPTION 'Enter valid whole-number amounts.';
  END IF;
  IF p_reward_relic_quantity > 0 AND p_reward_relic_type_id IS NULL THEN
    RAISE EXCEPTION 'Choose the relic placed inside the box.';
  END IF;
  IF p_reward_relic_quantity = 0 AND p_reward_relic_type_id IS NOT NULL THEN
    p_reward_relic_type_id := NULL;
  END IF;
  IF p_reward_freezer_quantity > 0 AND p_reward_freezer_type NOT IN ('daily', 'weekly') THEN
    RAISE EXCEPTION 'Choose the freezer placed inside the box.';
  END IF;
  IF p_reward_freezer_quantity = 0 THEN
    p_reward_freezer_type := NULL;
  END IF;
  IF p_item_type = 'mine' AND p_mine_penalty_denarii < 1 THEN
    RAISE EXCEPTION 'Set the Denarii amount the Mine can collect.';
  END IF;
  IF p_item_type = 'treasure' AND p_mine_penalty_denarii <> 0 THEN
    RAISE EXCEPTION 'A Treasure Box cannot charge a Mine penalty.';
  END IF;
  IF p_item_type = 'mine' AND (
    p_reward_denarii <> 0 OR p_reward_relic_quantity <> 0 OR p_reward_freezer_quantity <> 0
  ) THEN
    RAISE EXCEPTION 'A Mine cannot contain Treasure rewards.';
  END IF;

  SELECT coalesce(array_agg(candidate.user_id ORDER BY candidate.ordinality), ARRAY[]::uuid[])
  INTO v_target_ids
  FROM (
    SELECT DISTINCT ON (target.user_id) target.user_id, target.ordinality
    FROM unnest(coalesce(p_target_ids, ARRAY[]::uuid[])) WITH ORDINALITY AS target(user_id, ordinality)
    WHERE target.user_id IS NOT NULL AND target.user_id <> v_actor
    ORDER BY target.user_id, target.ordinality
  ) candidate;

  v_target_count := cardinality(v_target_ids);
  IF v_target_count NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'Tag between one and three people.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(v_target_ids) target(user_id)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.role_assignments assignment
      WHERE assignment.user_id = target.user_id
        AND assignment.status IN ('active', 'approved')
    )
  ) THEN
    RAISE EXCEPTION 'Every tagged person must be an active camp member.';
  END IF;

  SELECT token.*
  INTO v_token
  FROM public.hidden_item_tokens token
  WHERE token.owner_id = v_actor
    AND token.item_type = p_item_type
    AND token.status = 'available'
  ORDER BY token.purchased_at, token.id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Buy a % in the Market before hiding one.',
      CASE p_item_type WHEN 'treasure' THEN 'Treasure Box' ELSE 'Mine' END;
  END IF;

  INSERT INTO public.hidden_challenges(
    creator_id,
    token_id,
    item_type,
    difficulty,
    message_body,
    reward_denarii,
    reward_relic_type_id,
    reward_relic_quantity,
    reward_freezer_type,
    reward_freezer_quantity,
    mine_penalty_denarii
  ) VALUES (
    v_actor,
    v_token.id,
    p_item_type,
    p_difficulty,
    NULLIF(btrim(coalesce(p_message_body, '')), ''),
    CASE WHEN p_item_type = 'treasure' THEN p_reward_denarii ELSE 0 END,
    CASE WHEN p_item_type = 'treasure' THEN p_reward_relic_type_id ELSE NULL END,
    CASE WHEN p_item_type = 'treasure' THEN p_reward_relic_quantity ELSE 0 END,
    CASE WHEN p_item_type = 'treasure' THEN p_reward_freezer_type ELSE NULL END,
    CASE WHEN p_item_type = 'treasure' THEN p_reward_freezer_quantity ELSE 0 END,
    CASE WHEN p_item_type = 'mine' THEN p_mine_penalty_denarii ELSE 0 END
  )
  RETURNING id INTO v_challenge_id;

  IF p_item_type = 'treasure' AND p_reward_denarii > 0 THEN
    v_escrow_denarii := p_reward_denarii::bigint * v_target_count::bigint;
    PERFORM pg_advisory_xact_lock(hashtextextended('full-circle-wallet:' || v_actor::text, 0));
    SELECT coalesce(sum(entry.amount), 0)::bigint
    INTO v_balance
    FROM public.denarii_ledger_entries entry
    WHERE entry.user_id = v_actor;

    IF v_balance < v_escrow_denarii THEN
      RAISE EXCEPTION 'You need % Denarii to fund this box for % recipient(s). Your balance is %.',
        v_escrow_denarii, v_target_count, v_balance;
    END IF;

    INSERT INTO public.denarii_ledger_entries(
      user_id, amount, source_type, source_reference, description
    ) VALUES (
      v_actor,
      -v_escrow_denarii,
      'treasure_escrow',
      v_challenge_id::text,
      'Treasure escrow for ' || v_target_count::text || ' recipient(s)'
    );
  END IF;

  IF p_item_type = 'treasure' AND p_reward_relic_quantity > 0 THEN
    v_needed := p_reward_relic_quantity * v_target_count;
    SELECT relic.name INTO v_relic_name
    FROM public.relic_types relic
    WHERE relic.id = p_reward_relic_type_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The selected relic no longer exists.';
    END IF;

    SELECT inventory.quantity-inventory.personal_only_quantity
    INTO v_available
    FROM public.relic_inventory inventory
    WHERE inventory.user_id = v_actor
      AND inventory.relic_type_id = p_reward_relic_type_id
    FOR UPDATE;

    IF coalesce(v_available, 0) < v_needed THEN
      RAISE EXCEPTION 'You need % copies of % to fund every tagged box.', v_needed, v_relic_name;
    END IF;

    UPDATE public.relic_inventory
    SET quantity = quantity - v_needed,
        source_description = 'Reserved inside a Treasure Box'
    WHERE user_id = v_actor
      AND relic_type_id = p_reward_relic_type_id;
  END IF;

  IF p_item_type = 'treasure' AND p_reward_freezer_quantity > 0 THEN
    v_needed := p_reward_freezer_quantity * v_target_count;
    SELECT count(*)::integer
    INTO v_available
    FROM public.streak_freezers freezer
    WHERE freezer.user_id = v_actor
      AND freezer.freezer_type = p_reward_freezer_type
      AND NOT freezer.personal_only
      AND freezer.used_at IS NULL
      AND freezer.applied_to_date IS NULL
      AND freezer.activated_at IS NULL;

    IF v_available < v_needed THEN
      RAISE EXCEPTION 'You need % unused % freezer(s) to fund every tagged box.',
        v_needed, p_reward_freezer_type;
    END IF;

    DELETE FROM public.streak_freezers freezer
    WHERE freezer.id IN (
      SELECT available.id
      FROM public.streak_freezers available
      WHERE available.user_id = v_actor
        AND available.freezer_type = p_reward_freezer_type
        AND NOT available.personal_only
        AND available.used_at IS NULL
        AND available.applied_to_date IS NULL
        AND available.activated_at IS NULL
      ORDER BY available.purchased_at, available.id
      LIMIT v_needed
    );
  END IF;

  UPDATE public.hidden_item_tokens
  SET status = 'used', used_at = now()
  WHERE id = v_token.id;

  FOREACH v_target IN ARRAY v_target_ids
  LOOP
    INSERT INTO public.hidden_challenge_claims(
      challenge_id,
      original_target_id,
      current_target_id,
      placement,
      reference_key
    ) VALUES (
      v_challenge_id,
      v_target,
      v_target,
      p_placement,
      NULLIF(btrim(coalesce(p_reference_key, '')), '')
    )
    RETURNING id INTO v_claim_id;

    IF p_placement = 'direct_message' THEN
      INSERT INTO public.direct_messages(
        sender_id,
        recipient_id,
        body,
        hidden_challenge_claim_id
      ) VALUES (
        v_actor,
        v_target,
        coalesce(
          NULLIF(btrim(coalesce(p_message_body, '')), ''),
          CASE p_item_type
            WHEN 'treasure' THEN 'I left something for you in this message.'
            ELSE 'There is something hidden in this message.'
          END
        ),
        v_claim_id
      )
      RETURNING id INTO v_message_id;

      UPDATE public.hidden_challenge_claims
      SET reference_key = v_message_id::text
      WHERE id = v_claim_id;
    ELSIF p_item_type = 'treasure' THEN
      PERFORM public.notify_user(
        v_target,
        v_actor,
        'treasure',
        'A Treasure Box was hidden for you',
        'Open the matching verse insights to find it.',
        public.hidden_challenge_action_key(p_placement),
        jsonb_build_object(
          'hidden_challenge_claim_id', v_claim_id,
          'placement', p_placement,
          'reference_key', p_reference_key,
          'narrative_id', split_part(coalesce(p_reference_key, ''), '|', 1),
          'verse_reference', split_part(coalesce(p_reference_key, ''), '|', 2)
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'challenge_id', v_challenge_id,
    'item_type', p_item_type,
    'recipient_count', v_target_count,
    'escrow_denarii', v_escrow_denarii
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.use_daily_game_question_aid(p_run_id uuid, p_question_id uuid, p_aid_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_run public.daily_game_runs%ROWTYPE;
  v_question public.custom_questions%ROWTYPE;
  v_relic public.relic_types%ROWTYPE;
  v_inventory public.relic_inventory%ROWTYPE;
  v_cost integer := 0;
  v_wrong_options jsonb := '[]'::jsonb;
  v_result jsonb := '{}'::jsonb;
  v_submit_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  SELECT * INTO v_run FROM public.daily_game_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_run.user_id IS DISTINCT FROM v_user_id OR v_run.status <> 'in_progress' THEN
    RAISE EXCEPTION 'This game run is not active for your account.';
  END IF;
  IF NOT (v_run.question_ids ? p_question_id::text) THEN RAISE EXCEPTION 'Question is not part of this run.'; END IF;
  IF EXISTS (SELECT 1 FROM public.daily_game_responses WHERE run_id = p_run_id AND question_id = p_question_id) THEN
    RAISE EXCEPTION 'This question has already been answered.';
  END IF;
  SELECT * INTO v_question FROM public.custom_questions WHERE id = p_question_id;

  IF p_aid_type = 'reveal-reference' AND EXISTS (
    SELECT 1 FROM public.daily_game_question_aids
    WHERE run_id = p_run_id AND question_id = p_question_id AND aid_type = 'relic:reveal-reference'
  ) THEN
    -- The already-spent reference remains available on the same question.
    -- Neither inventory nor Fig scoring changes for a repeated display.
    RETURN jsonb_build_object(
      'reference',nullif(v_question.scripture_reference,''),
      'reused',true,'notice','Reference restored. No additional relic was consumed.'
    );
  END IF;

  IF p_aid_type = 'paid-hint' THEN
    v_cost := 50;
  ELSIF p_aid_type = 'paid-reveal' THEN
    v_cost := 100;
  ELSE
    SELECT * INTO v_relic FROM public.relic_types WHERE slug = p_aid_type;
    IF NOT FOUND THEN RAISE EXCEPTION 'Relic not found.'; END IF;
    SELECT * INTO v_inventory FROM public.relic_inventory
    WHERE user_id = v_user_id AND relic_type_id = v_relic.id AND quantity > 0 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'You do not own this relic.'; END IF;
    INSERT INTO public.daily_game_question_aids(run_id, question_id, aid_type)
    VALUES (p_run_id, p_question_id, 'relic:' || p_aid_type)
    ON CONFLICT DO NOTHING;
    UPDATE public.relic_inventory SET quantity = quantity - 1 WHERE id = v_inventory.id;
    INSERT INTO public.relic_usage_log(user_id, relic_type_id, effect_applied)
    VALUES (v_user_id, v_relic.id, 'daily_game_question:' || p_question_id::text);
  END IF;

  IF private.fc_tier(v_user_id)='international' THEN v_cost:=0; END IF;
  IF v_cost > 0 THEN
    INSERT INTO public.denarii_ledger_entries(user_id, amount, source_type, source_reference, description)
    VALUES (
      v_user_id, -v_cost,
      CASE WHEN p_aid_type = 'paid-hint' THEN 'hint_purchase' ELSE 'answer_reveal' END,
      p_run_id::text || ':' || p_question_id::text,
      CASE WHEN p_aid_type = 'paid-hint' THEN 'Daily game hint' ELSE 'Daily game answer reveal' END
    );
    INSERT INTO public.denarii_purchases(user_id, purchase_type, amount, reference_id)
    VALUES (v_user_id, CASE WHEN p_aid_type = 'paid-hint' THEN 'hint' ELSE 'answer_reveal' END, v_cost, p_run_id::text);
  END IF;

  IF p_aid_type IN ('paid-reveal', 'witch-ball-endor') THEN
    v_submit_result := public.submit_daily_game_answer(
      p_run_id,
      p_question_id,
      public.build_daily_game_question_payload(p_question_id, true)->>'correct_answer'
    );
    RETURN v_submit_result || jsonb_build_object('auto_answered', true, 'cost', v_cost);
  ELSIF p_aid_type = 'skip' THEN
    v_submit_result := public.submit_daily_game_answer(p_run_id, p_question_id, '');
    RETURN v_submit_result || jsonb_build_object('skipped', true);
  ELSIF p_aid_type = 'talking-donkey' THEN
    INSERT INTO public.daily_game_question_aids(run_id, question_id, aid_type)
    VALUES (p_run_id, p_question_id, p_aid_type)
    ON CONFLICT (run_id, question_id, aid_type) DO UPDATE SET consumed_at = NULL, created_at = now();
    RETURN jsonb_build_object('donkey_active', true, 'notice', 'The Talking Donkey will stop one wrong answer.');
  ELSIF p_aid_type = 'freeze-timer' THEN
    RETURN jsonb_build_object('extra_seconds', 60, 'notice', 'Your current round received 60 extra seconds.');
  ELSIF p_aid_type = 'reveal-reference' THEN
    RETURN jsonb_build_object('reference', nullif(v_question.scripture_reference,''));
  ELSIF p_aid_type = 'eliminate' THEN
    SELECT coalesce(jsonb_agg(value), '[]'::jsonb) INTO v_wrong_options
    FROM (
      SELECT value FROM jsonb_array_elements_text(coalesce(v_question.options, '[]'::jsonb)) option(value)
      WHERE lower(btrim(value)) <> lower(btrim(v_question.correct_answer))
      ORDER BY random() LIMIT 2
    ) wrong;
    RETURN jsonb_build_object('eliminated_options', v_wrong_options, 'notice', 'Wrong options have been removed.');
  END IF;

  v_result := jsonb_build_object(
    'hint', coalesce(nullif(v_question.explanation, ''), 'Read the question and passage again for the detail that changes the answer.'),
    'cost', v_cost
  );
  RETURN v_result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.submit_dove_question_answer(p_question_id uuid, p_answer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_question public.dove_questions%ROWTYPE;
  v_target public.dove_question_targets%ROWTYPE;
  v_existing public.dove_question_answers%ROWTYPE;
  v_normalized_answer text;
  v_is_correct boolean := false;
  v_balance bigint := 0;
  v_cost_paid integer := 0;
  v_cost_waived boolean := false;
  v_reward_paid integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_question_id IS NULL OR NULLIF(btrim(coalesce(p_answer, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Choose or enter an answer first.';
  END IF;

  SELECT * INTO v_target
  FROM public.dove_question_targets
  WHERE question_id = p_question_id
    AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Dove Question was not sent to your account.';
  END IF;

  SELECT * INTO v_question
  FROM public.dove_questions
  WHERE id = p_question_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Dove Question is no longer available.';
  END IF;

  SELECT * INTO v_existing
  FROM public.dove_question_answers
  WHERE question_id = p_question_id
    AND user_id = v_user_id;

  IF FOUND THEN
    SELECT coalesce(sum(entry.amount), 0)::bigint INTO v_balance
    FROM public.denarii_ledger_entries entry
    WHERE entry.user_id = v_user_id;

    RETURN jsonb_build_object(
      'question_id', p_question_id,
      'submitted_answer', v_existing.submitted_answer,
      'is_correct', v_existing.is_correct,
      'correct_answer', v_question.correct_answer,
      'explanation', v_question.explanation,
      'cost_paid', v_existing.cost_paid,
      'cost_waived', v_existing.cost_waived,
      'reward_paid', v_existing.reward_paid,
      'wallet_denarii', v_balance,
      'already_answered', true
    );
  END IF;

  IF v_target.status <> 'pending' THEN
    RAISE EXCEPTION 'This Dove Question has already been settled.';
  END IF;
  IF v_question.status <> 'active'
     OR (v_question.expires_at IS NOT NULL AND v_question.expires_at <= now()) THEN
    RAISE EXCEPTION 'This Dove Question has closed.';
  END IF;

  v_normalized_answer := public.normalize_dove_question_answer(p_answer);
  v_is_correct := v_normalized_answer = public.normalize_dove_question_answer(v_question.correct_answer)
    OR EXISTS (
      SELECT 1
      FROM unnest(v_question.accepted_answers) AS accepted_answer
      WHERE v_normalized_answer = public.normalize_dove_question_answer(accepted_answer)
    );

  PERFORM pg_advisory_xact_lock(
    hashtextextended('full-circle-wallet:' || v_user_id::text, 0)
  );

  SELECT coalesce(sum(entry.amount), 0)::bigint
  INTO v_balance
  FROM public.denarii_ledger_entries entry
  WHERE entry.user_id = v_user_id;

  IF v_question.entry_cost_denarii > 0 THEN
    IF private.fc_tier(v_user_id)='international' THEN v_cost_waived:=true;
    ELSIF v_balance >= v_question.entry_cost_denarii THEN
      v_cost_paid := v_question.entry_cost_denarii;
      INSERT INTO public.denarii_ledger_entries (
        user_id, amount, source_type, source_reference, description
      ) VALUES (
        v_user_id,
        -v_cost_paid,
        'dove_question_cost',
        v_question.id::text,
        'Dove Question entry cost'
      );
      v_balance := v_balance - v_cost_paid;
    ELSIF v_question.delivery_mode = 'required' THEN
      /* A mandatory question must never lock a low-balance user out forever. */
      v_cost_waived := true;
    ELSE
      RAISE EXCEPTION 'You need % Denarii to answer this question. Your balance is %.',
        v_question.entry_cost_denarii,
        v_balance;
    END IF;
  END IF;

  IF v_is_correct AND v_question.reward_denarii > 0 THEN
    v_reward_paid := v_question.reward_denarii;
    INSERT INTO public.denarii_ledger_entries (
      user_id, amount, source_type, source_reference, description
    ) VALUES (
      v_user_id,
      v_reward_paid,
      'dove_question_reward',
      v_question.id::text,
      'Correct Dove Question answer'
    );
    v_balance := v_balance + v_reward_paid;
  END IF;

  INSERT INTO public.dove_question_answers (
    question_id,
    user_id,
    submitted_answer,
    is_correct,
    cost_paid,
    cost_waived,
    reward_paid
  ) VALUES (
    v_question.id,
    v_user_id,
    btrim(p_answer),
    v_is_correct,
    v_cost_paid,
    v_cost_waived,
    v_reward_paid
  );

  INSERT INTO public.dove_question_participants (question_id, user_id)
  VALUES (v_question.id, v_user_id)
  ON CONFLICT (question_id, user_id) DO NOTHING;

  UPDATE public.dove_question_targets
  SET status = 'answered',
      answered_at = now()
  WHERE question_id = v_question.id
    AND user_id = v_user_id;

  UPDATE public.user_notifications
  SET read_at = coalesce(read_at, now())
  WHERE recipient_id = v_user_id
    AND notification_type = 'dove_question'
    AND metadata->>'dove_question_id' = v_question.id::text;

  RETURN jsonb_build_object(
    'question_id', v_question.id,
    'submitted_answer', btrim(p_answer),
    'is_correct', v_is_correct,
    'correct_answer', v_question.correct_answer,
    'explanation', v_question.explanation,
    'cost_paid', v_cost_paid,
    'cost_waived', v_cost_waived,
    'reward_paid', v_reward_paid,
    'wallet_denarii', v_balance,
    'already_answered', false
  );
END;
$function$;

-- City contexts are separate from permanent residence and camp/tent assignments.
CREATE TABLE private.fc_selected_regions (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 region_id uuid NOT NULL REFERENCES private.fc_regions(id),
 selected_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.fc_selected_regions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_selected_regions FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS fc_region_members_region_idx ON private.fc_region_members(region_id);
CREATE OR REPLACE FUNCTION private.fc_city_key(p_city text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT translate(lower(regexp_replace(trim(p_city),'[[:space:]]+',' ','g')),'àáâãäåèéêëìíîïòóôõöùúûüçñýÿ','aaaaaaeeeeiiiiooooouuuucnyy')
$$;
CREATE OR REPLACE FUNCTION private.fc_home_region(p_user uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT region_id FROM private.fc_region_members WHERE user_id=p_user
$$;
CREATE OR REPLACE FUNCTION private.fc_active_region(p_user uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN s.region_id IS NULL OR s.region_id=h.region_id THEN h.region_id
  WHEN private.fc_tier(p_user)='international' THEN s.region_id
  WHEN private.fc_tier(p_user)='premium' AND destination.country_code=home.country_code THEN s.region_id
  ELSE h.region_id END
 FROM private.fc_region_members h JOIN private.fc_regions home ON home.id=h.region_id
 LEFT JOIN private.fc_selected_regions s ON s.user_id=h.user_id LEFT JOIN private.fc_regions destination ON destination.id=s.region_id
 WHERE h.user_id=p_user
$$;
CREATE OR REPLACE FUNCTION public.fc_current_region_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT private.fc_active_region(auth.uid()) WHERE auth.uid() IS NOT NULL
$$;
-- Public policy helpers always use the authenticated actor, not a supplied viewer ID.
CREATE OR REPLACE FUNCTION public.fc_region_member_visible(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND (p_user=auth.uid() OR (private.fc_active_region(auth.uid()) IS NOT NULL
   AND (private.fc_home_region(p_user)=private.fc_active_region(auth.uid()) OR private.fc_active_region(p_user)=private.fc_active_region(auth.uid())))),false)
$$;
CREATE OR REPLACE FUNCTION public.fc_region_resident_visible(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND private.fc_active_region(auth.uid())=private.fc_home_region(p_user),false)
$$;
CREATE OR REPLACE FUNCTION public.fc_region_record_visible(p_region uuid,p_owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND private.fc_active_region(auth.uid())=coalesce(p_region,private.fc_home_region(p_owner)),false)
$$;
CREATE OR REPLACE VIEW private.fc_effective_regional_members AS
 SELECT m.user_id,r.country_code,r.id::text AS region_key,r.city AS region_name,NULL::text AS zone_code
 FROM private.fc_region_members m JOIN private.fc_regions r ON r.id=m.region_id;
CREATE OR REPLACE FUNCTION public.get_my_region() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',active.id,'country_code',active.country_code,'city',active.city,'home_id',home.id,'home_country_code',home.country_code,'home_city',home.city,'tier',private.fc_tier(auth.uid()))
 FROM private.fc_region_members m JOIN private.fc_regions home ON home.id=m.region_id
 JOIN private.fc_regions active ON active.id=private.fc_active_region(m.user_id) WHERE m.user_id=auth.uid() AND auth.uid() IS NOT NULL
$$;
CREATE OR REPLACE FUNCTION public.confirm_my_region(p_country text,p_city text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); country text:=upper(trim(p_country)); city_name text:=regexp_replace(trim(p_city),'[[:space:]]+',' ','g'); region uuid;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to select your region.'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.role_assignments WHERE user_id=actor AND status IN ('active','approved') AND role IN ('cadet','sentry','instructor')) THEN RAISE EXCEPTION 'An active resident account is required.'; END IF;
 IF country IS NULL OR country NOT IN ('AD','AE','AF','AG','AI','AL','AM','AO','AQ','AR','AS','AT','AU','AW','AX','AZ','BA','BB','BD','BE','BF','BG','BH','BI','BJ','BL','BM','BN','BO','BQ','BR','BS','BT','BV','BW','BY','BZ','CA','CC','CD','CF','CG','CH','CI','CK','CL','CM','CN','CO','CR','CU','CV','CW','CX','CY','CZ','DE','DJ','DK','DM','DO','DZ','EC','EE','EG','EH','ER','ES','ET','FI','FJ','FK','FM','FO','FR','GA','GB','GD','GE','GF','GG','GH','GI','GL','GM','GN','GP','GQ','GR','GS','GT','GU','GW','GY','HK','HM','HN','HR','HT','HU','ID','IE','IL','IM','IN','IO','IQ','IR','IS','IT','JE','JM','JO','JP','KE','KG','KH','KI','KM','KN','KP','KR','KW','KY','KZ','LA','LB','LC','LI','LK','LR','LS','LT','LU','LV','LY','MA','MC','MD','ME','MF','MG','MH','MK','ML','MM','MN','MO','MP','MQ','MR','MS','MT','MU','MV','MW','MX','MY','MZ','NA','NC','NE','NF','NG','NI','NL','NO','NP','NR','NU','NZ','OM','PA','PE','PF','PG','PH','PK','PL','PM','PN','PR','PS','PT','PW','PY','QA','RE','RO','RS','RU','RW','SA','SB','SC','SD','SE','SG','SH','SI','SJ','SK','SL','SM','SN','SO','SR','SS','ST','SV','SX','SY','SZ','TC','TD','TF','TG','TH','TJ','TK','TL','TM','TN','TO','TR','TT','TV','TW','TZ','UA','UG','UM','US','UY','UZ','VA','VC','VE','VG','VI','VN','VU','WF','WS','YE','YT','ZA','ZM','ZW') OR char_length(coalesce(city_name,'')) NOT BETWEEN 2 AND 100 OR city_name ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Choose your country and city.'; END IF;
 IF EXISTS(SELECT 1 FROM private.fc_region_members WHERE user_id=actor) THEN RAISE EXCEPTION 'Your home city is already confirmed. Contact support to move permanently.'; END IF;
 INSERT INTO private.fc_regions(country_code,city,city_key) VALUES(country,city_name,private.fc_city_key(city_name)) ON CONFLICT(country_code,city_key) DO NOTHING;
 SELECT id INTO region FROM private.fc_regions WHERE country_code=country AND city_key=private.fc_city_key(city_name);
 INSERT INTO private.fc_region_members(user_id,region_id) VALUES(actor,region);
 RETURN public.get_my_region();
END $$;
CREATE OR REPLACE FUNCTION public.list_community_regions() RETURNS TABLE(id uuid,country_code text,city text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT r.id,r.country_code,r.city FROM private.fc_regions r WHERE auth.uid() IS NOT NULL AND private.fc_home_region(auth.uid()) IS NOT NULL ORDER BY r.country_code,r.city
$$;
CREATE OR REPLACE FUNCTION public.switch_my_region(p_country text,p_city text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); home private.fc_regions%ROWTYPE; country text:=upper(trim(p_country)); city_name text:=regexp_replace(trim(p_city),'[[:space:]]+',' ','g'); destination uuid; tier text;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
 SELECT r.* INTO home FROM private.fc_regions r WHERE r.id=private.fc_home_region(actor);
 IF NOT FOUND THEN RAISE EXCEPTION 'Confirm your permanent home city first.'; END IF;
 IF country IS NULL OR country !~ '^[A-Z]{2}$' OR char_length(coalesce(city_name,'')) NOT BETWEEN 2 AND 100 OR city_name ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Choose a country and city.'; END IF;
 tier:=private.fc_tier(actor);
 IF country=home.country_code AND private.fc_city_key(city_name)=home.city_key THEN
   DELETE FROM private.fc_selected_regions WHERE user_id=actor;
   RETURN public.get_my_region();
 END IF;
 IF country<>home.country_code AND tier<>'international' THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: International subscription to switch countries'; END IF;
 IF country=home.country_code AND tier NOT IN ('premium','international') THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Premium subscription to switch cities nationally'; END IF;
 INSERT INTO private.fc_regions(country_code,city,city_key) VALUES(country,city_name,private.fc_city_key(city_name)) ON CONFLICT(country_code,city_key) DO NOTHING;
 SELECT r.id INTO destination FROM private.fc_regions r WHERE r.country_code=country AND r.city_key=private.fc_city_key(city_name);
 INSERT INTO private.fc_selected_regions(user_id,region_id) VALUES(actor,destination) ON CONFLICT(user_id) DO UPDATE SET region_id=excluded.region_id,selected_at=now();
 RETURN public.get_my_region();
END $$;
CREATE OR REPLACE FUNCTION public.get_regional_challenge_board(p_metric text, p_audience text DEFAULT 'cadet'::text)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, score numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); region text;
begin
  if actor is null then raise exception 'Sign in to view regional rankings.'; end if;
  if not exists(select 1 from public.role_assignments where role_assignments.user_id=actor and status in ('active','approved') and role in ('cadet','sentry','instructor')) then raise exception 'An active resident account is required.'; end if;
  if p_metric is null or p_metric not in ('streak','figs','denarii','rhudes','command','rite','marks') or p_audience is null or p_audience not in ('cadet','sentry') then raise exception 'Invalid board.'; end if;
  if p_audience='sentry' and p_metric='denarii' or p_audience='cadet' and p_metric in ('command','rite') then raise exception 'Invalid board for this audience.'; end if;
  region:=private.fc_active_region(actor)::text;
  if region is null then return; end if;
  return query select p.id,p.display_name,p.avatar_url,coalesce(case p_metric
    when 'streak' then (select s.current_streak::numeric from public.get_authoritative_streak(p.id) s limit 1)
    when 'figs' then public.get_user_lifetime_figs(p.id,null)
    when 'denarii' then (select sum(d.amount)::numeric from public.denarii_ledger_entries d where d.user_id=p.id)
    when 'marks' then public.calculate_normalized_marks(public.get_lifetime_qualifying_streak_days(p.id,NULL), public.get_qualifying_denarii_total(p.id,NULL),(select count(*) from public.arena_rooms ar where ar.winner_id=p.id and ar.status='completed'),public.get_user_lifetime_figs(p.id,NULL))
    when 'rhudes' then (select count(*)::numeric from public.arena_rooms a where a.winner_id=p.id and a.status='completed')
    when 'command' then (select count(distinct h.cadet_id)::numeric from private.leadership_memberships h where h.sentry_id=p.id and h.started_on<=timezone('Africa/Douala',now())::date and h.ended_on is null and public.streak_requirement_met(h.cadet_id,timezone('Africa/Douala',now())::date))
    when 'rite' then (select count(*)::numeric from private.rite_developments d where d.sentry_id=p.id)
  end,0) from private.fc_effective_regional_members m join public.profiles p on p.id=m.user_id
  where m.region_key=region and exists(select 1 from public.role_assignments a where a.user_id=p.id and a.role=p_audience and a.status in ('active','approved'))
  order by 4 desc,p.id;
end; $function$;
REVOKE ALL ON FUNCTION private.fc_city_key(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.fc_home_region(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.fc_active_region(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.fc_current_region_id() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.fc_current_region_id() TO authenticated;
REVOKE ALL ON FUNCTION public.fc_region_member_visible(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.fc_region_member_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.fc_region_resident_visible(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.fc_region_resident_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.fc_region_record_visible(uuid,uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.fc_region_record_visible(uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_region() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_my_region() TO authenticated;
REVOKE ALL ON FUNCTION public.confirm_my_region(text,text) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.confirm_my_region(text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.list_community_regions() FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.list_community_regions() TO authenticated;
REVOKE ALL ON FUNCTION public.switch_my_region(text,text) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.switch_my_region(text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_regional_challenge_board(text,text) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_regional_challenge_board(text,text) TO authenticated;

-- Region-scoped interaction rows are immutable as to their city; visitors may contribute to the city selected at creation.
CREATE TABLE private.fc_region_visits(user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,region_id uuid NOT NULL REFERENCES private.fc_regions(id),first_visited_at timestamptz DEFAULT now(),PRIMARY KEY(user_id,region_id));
ALTER TABLE private.fc_region_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_region_visits FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_record_visit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN INSERT INTO private.fc_region_visits(user_id,region_id) VALUES(NEW.user_id,NEW.region_id) ON CONFLICT DO NOTHING; RETURN NEW; END $$;
CREATE TRIGGER fc_record_visit AFTER INSERT OR UPDATE OF region_id ON private.fc_selected_regions FOR EACH ROW EXECUTE FUNCTION private.fc_record_visit();
REVOKE ALL ON FUNCTION private.fc_record_visit() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.fc_profile_visible(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (
 public.fc_region_member_visible(p_user) OR
 EXISTS(SELECT 1 FROM private.fc_region_visits v WHERE v.user_id=p_user AND v.region_id=private.fc_active_region(auth.uid())) OR
 camp_management.is_admin() OR
 (public.is_instructor(auth.uid()) AND camp_management.member_camp(auth.uid())=camp_management.member_camp(p_user)) OR
 EXISTS(SELECT 1 FROM public.tent_members a JOIN public.tent_members b ON b.tent_id=a.tent_id WHERE a.user_id=auth.uid() AND b.user_id=p_user)
 )
$$;
REVOKE ALL ON FUNCTION public.fc_profile_visible(uuid) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.fc_profile_visible(uuid) TO authenticated,anon;
CREATE POLICY fc_city_profile_visibility ON public.profiles AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_profile_visible(id));
ALTER TABLE public.daily_verse_comments ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_daily_verse_comments_region_idx ON public.daily_verse_comments(region_id);
ALTER TABLE public.daily_verse_reactions ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_daily_verse_reactions_region_idx ON public.daily_verse_reactions(region_id);
ALTER TABLE public.scripture_verse_insights ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_scripture_verse_insights_region_idx ON public.scripture_verse_insights(region_id);
ALTER TABLE public.direct_messages ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_direct_messages_region_idx ON public.direct_messages(region_id);
ALTER TABLE public.quiz_waiting_messages ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_quiz_waiting_messages_region_idx ON public.quiz_waiting_messages(region_id);
ALTER TABLE public.arena_rooms ADD COLUMN region_id uuid REFERENCES private.fc_regions(id);
CREATE INDEX fc_arena_rooms_region_idx ON public.arena_rooms(region_id);

-- Preserve historical data. Rows from residents who have not yet confirmed a city resolve to that city once confirmed.

-- An insight's discussion and reactions belong to the same city as its original post.
CREATE OR REPLACE FUNCTION private.fc_insight_region(p_id uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(region_id,private.fc_home_region(user_id)) FROM public.scripture_verse_insights WHERE id=p_id
$$;
CREATE OR REPLACE FUNCTION public.fc_insight_visible(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND private.fc_active_region(auth.uid())=private.fc_insight_region(p_id),false)
$$;
CREATE OR REPLACE FUNCTION public.fc_room_visible(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.arena_rooms r WHERE id=p_id
 AND (private.fc_active_region(auth.uid())=coalesce(r.region_id,private.fc_home_region(r.creator_id))
 OR (r.creator_id=auth.uid() AND r.play_mode='machine'))),false)
$$;
CREATE OR REPLACE FUNCTION private.fc_region_stamp() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); owner_id uuid; current_city uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.region_id IS DISTINCT FROM OLD.region_id AND actor IS NOT NULL THEN RAISE EXCEPTION 'The original city cannot be changed.'; END IF;
   RETURN NEW;
 END IF;
 CASE TG_TABLE_NAME
 WHEN 'scripture_verse_insights' THEN owner_id:=NEW.user_id;
 WHEN 'daily_verse_comments' THEN owner_id:=NEW.commenter_user_id;
 WHEN 'daily_verse_reactions' THEN owner_id:=NEW.reactor_user_id;
 WHEN 'direct_messages' THEN owner_id:=NEW.sender_id;
 WHEN 'quiz_waiting_messages' THEN owner_id:=NEW.sender_id;
 WHEN 'arena_rooms' THEN owner_id:=NEW.creator_id;
 ELSE RAISE EXCEPTION 'Unsupported region row.';
 END CASE;
 IF actor IS NULL THEN NEW.region_id:=private.fc_home_region(owner_id); RETURN NEW; END IF;
 IF actor IS DISTINCT FROM owner_id THEN
   IF TG_TABLE_NAME='arena_rooms' AND public.is_instructor(actor) THEN NEW.region_id:=private.fc_active_region(actor); RETURN NEW; END IF;
   RAISE EXCEPTION 'This interaction must use your own account.';
 END IF;
 current_city:=private.fc_active_region(actor);
 IF TG_TABLE_NAME='arena_rooms' AND (to_jsonb(NEW)->>'play_mode'='machine' OR public.is_instructor(actor)) THEN NEW.region_id:=current_city; RETURN NEW; END IF;
 IF current_city IS NULL THEN RAISE EXCEPTION 'Confirm your home city to interact with your community.'; END IF;
 IF TG_TABLE_NAME='direct_messages' AND NOT public.fc_region_member_visible((to_jsonb(NEW)->>'recipient_id')::uuid) THEN RAISE EXCEPTION 'Choose the member''s city before messaging them.'; END IF;
 IF TG_TABLE_NAME='daily_verse_comments' AND nullif(to_jsonb(NEW)->>'parent_comment_id','') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM public.daily_verse_comments c WHERE c.id=(to_jsonb(NEW)->>'parent_comment_id')::uuid AND coalesce(c.region_id,private.fc_home_region(c.commenter_user_id))=current_city) THEN RAISE EXCEPTION 'The reply belongs to another city.'; END IF;
 IF TG_TABLE_NAME='arena_rooms' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(NEW)->'tagged_user_ids')='array' THEN to_jsonb(NEW)->'tagged_user_ids' ELSE '[]'::jsonb END) t WHERE NOT public.fc_region_member_visible(t::uuid)) THEN RAISE EXCEPTION 'Choose players in your active city.'; END IF;
 NEW.region_id:=current_city; RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION private.fc_check_regional_target() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL THEN RETURN NEW; END IF;
 -- Referential-integrity cleanup must not make deleting a parent comment impossible.
 IF TG_OP='UPDATE' AND to_jsonb(NEW)-'parent_comment_id' = to_jsonb(OLD)-'parent_comment_id' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME IN ('daily_quote_comments','daily_quote_reactions') THEN
   IF NOT public.fc_region_resident_visible((to_jsonb(NEW)->>'quote_user_id')::uuid) THEN RAISE EXCEPTION 'This quote belongs to a different city.'; END IF;
 ELSIF TG_TABLE_NAME IN ('scripture_insight_comments','scripture_insight_reactions') THEN
   IF NOT public.fc_insight_visible((to_jsonb(NEW)->>'insight_id')::uuid) THEN RAISE EXCEPTION 'This discussion belongs to a different city.'; END IF;
 ELSIF TG_TABLE_NAME IN ('arena_participants','arena_viewers','arena_room_messages','arena_room_invites') THEN
   IF NOT public.fc_room_visible((to_jsonb(NEW)->>'room_id')::uuid) AND NOT public.is_instructor(actor) THEN RAISE EXCEPTION 'This Arena room belongs to a different city.'; END IF;
   IF TG_TABLE_NAME='arena_room_invites' AND NOT public.is_instructor(actor) AND NOT public.fc_region_member_visible((to_jsonb(NEW)->>'invitee_id')::uuid) THEN RAISE EXCEPTION 'Invite players in your active city.'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.fc_insight_region(uuid),private.fc_region_stamp(),private.fc_check_regional_target() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.fc_insight_visible(uuid),public.fc_room_visible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fc_insight_visible(uuid),public.fc_room_visible(uuid) TO authenticated,anon;
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.daily_verse_comments FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.daily_verse_comments AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_record_visible(region_id,commenter_user_id));
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.daily_verse_reactions FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.daily_verse_reactions AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_record_visible(region_id,reactor_user_id));
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.scripture_verse_insights FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.scripture_verse_insights AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_record_visible(region_id,user_id));
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.direct_messages FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.direct_messages AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_record_visible(region_id,sender_id));
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.quiz_waiting_messages FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.quiz_waiting_messages AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_record_visible(region_id,sender_id));
CREATE TRIGGER fc_region_stamp BEFORE INSERT OR UPDATE OF region_id ON public.arena_rooms FOR EACH ROW EXECUTE FUNCTION private.fc_region_stamp();
CREATE POLICY fc_region_read ON public.arena_rooms AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(id));
CREATE TRIGGER fc_regional_target BEFORE INSERT OR UPDATE ON public.daily_quote_comments FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.daily_quote_comments AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_resident_visible(quote_user_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT OR UPDATE ON public.daily_quote_reactions FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.daily_quote_reactions AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_resident_visible(quote_user_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT OR UPDATE ON public.scripture_insight_comments FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.scripture_insight_comments AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_insight_visible(insight_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT OR UPDATE ON public.scripture_insight_reactions FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.scripture_insight_reactions AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_insight_visible(insight_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT ON public.arena_participants FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.arena_participants AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT ON public.arena_viewers FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.arena_viewers AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT ON public.arena_room_messages FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.arena_room_messages AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE TRIGGER fc_regional_target BEFORE INSERT ON public.arena_room_invites FOR EACH ROW EXECUTE FUNCTION private.fc_check_regional_target();
CREATE POLICY fc_region_read ON public.arena_room_invites AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
GRANT EXECUTE ON FUNCTION public.fc_region_record_visible(uuid,uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.fc_region_resident_visible(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.fc_region_member_visible(uuid) TO anon;
-- Regional interactions may only be edited in their original city. Author-only deletion stays in place.
CREATE POLICY fc_region_reaction_insert ON public.scripture_insight_reactions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(public.fc_insight_visible(insight_id) AND reactor_user_id=auth.uid());
CREATE POLICY fc_region_reaction_update ON public.scripture_insight_reactions AS RESTRICTIVE FOR UPDATE TO authenticated USING(public.fc_insight_visible(insight_id) AND reactor_user_id=auth.uid()) WITH CHECK(public.fc_insight_visible(insight_id) AND reactor_user_id=auth.uid());
CREATE POLICY fc_region_reaction_delete ON public.scripture_insight_reactions AS RESTRICTIVE FOR DELETE TO authenticated USING(public.fc_insight_visible(insight_id) AND reactor_user_id=auth.uid());

ALTER TABLE public.daily_verse_reactions DROP CONSTRAINT daily_verse_reactions_narrative_date_reactor_user_id_reacti_key;
CREATE UNIQUE INDEX fc_daily_verse_reactions_city_unique ON public.daily_verse_reactions(narrative_date,reactor_user_id,reaction_type,region_id) NULLS NOT DISTINCT;
DROP INDEX public.scripture_daily_insight_unique;
CREATE UNIQUE INDEX scripture_daily_insight_city_unique ON public.scripture_verse_insights(narrative_id,user_id,verse_reference,region_id) NULLS NOT DISTINCT WHERE NOT is_question;
CREATE OR REPLACE FUNCTION public.react_to_daily_verse(p_narrative_date date, p_reactor_user_id uuid, p_reaction_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_deleted integer := 0;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_reactor_user_id THEN RAISE EXCEPTION 'You can only react as yourself.'; END IF;
  IF p_reaction_type NOT IN ('amen', 'spark', 'thoughtful') THEN RAISE EXCEPTION 'Unsupported reaction type.'; END IF;
  IF public.fc_current_region_id() IS NULL THEN RAISE EXCEPTION 'Confirm your home city first.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_reactor_user_id::text,0));
  DELETE FROM public.daily_verse_reactions
  WHERE narrative_date = p_narrative_date AND reactor_user_id = p_reactor_user_id AND reaction_type = p_reaction_type AND public.fc_region_record_visible(region_id,reactor_user_id);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    INSERT INTO public.daily_verse_reactions(narrative_date, reactor_user_id, reaction_type)
    VALUES (p_narrative_date, p_reactor_user_id, p_reaction_type);
  END IF;
  RETURN jsonb_build_object('success', true, 'reacted', v_deleted = 0);
END;
$function$;
CREATE OR REPLACE FUNCTION public.react_to_daily_quote(p_quote_user_id uuid, p_quote_record_date date, p_reactor_user_id uuid, p_reaction_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_reactor_id uuid := auth.uid(); v_deleted integer := 0; v_reactor_name text;
BEGIN
  IF v_reactor_id IS NULL OR v_reactor_id IS DISTINCT FROM p_reactor_user_id THEN RAISE EXCEPTION 'You can only react as yourself.'; END IF;
  IF p_reaction_type NOT IN ('amen', 'spark', 'thoughtful') THEN RAISE EXCEPTION 'Unsupported reaction type.'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.daily_records
    WHERE user_id = p_quote_user_id AND record_date = p_quote_record_date
      AND nullif(btrim(coalesce(daily_quote, '')), '') IS NOT NULL
  ) THEN RAISE EXCEPTION 'Quote not found.'; END IF;
  IF NOT public.fc_region_resident_visible(p_quote_user_id) THEN RAISE EXCEPTION 'This quote belongs to a different city.'; END IF;
  DELETE FROM public.daily_quote_reactions
  WHERE quote_user_id = p_quote_user_id AND quote_record_date = p_quote_record_date
    AND reactor_user_id = v_reactor_id AND reaction_type = p_reaction_type;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    INSERT INTO public.daily_quote_reactions(quote_user_id, quote_record_date, reactor_user_id, reaction_type)
    VALUES (p_quote_user_id, p_quote_record_date, v_reactor_id, p_reaction_type);
    IF p_quote_user_id <> v_reactor_id THEN
      SELECT display_name INTO v_reactor_name FROM public.profiles WHERE id = v_reactor_id;
      PERFORM public.notify_user(
        p_quote_user_id, v_reactor_id, 'social', 'Quote reaction',
        coalesce(v_reactor_name, 'Someone') || ' reacted to your quote.', 'dashboard',
        jsonb_build_object('quote_record_date', p_quote_record_date, 'reaction_type', p_reaction_type)
      );
    END IF;
  END IF;
  RETURN jsonb_build_object('success', true, 'reacted', v_deleted = 0);
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_daily_quote_comments(p_quote_user_id uuid, p_quote_record_date date)
 RETURNS TABLE(id uuid, body text, created_at timestamp with time zone, commenter_user_id uuid, parent_comment_id uuid, mentioned_user_ids uuid[], display_name text, avatar_url text, rank_label text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    c.id,
    c.body,
    c.created_at,
    c.commenter_user_id,
    c.parent_comment_id,
    c.mentioned_user_ids,
    p.display_name,
    p.avatar_url,
    initcap(COALESCE((
      SELECT ra.role
      FROM public.role_assignments ra
      WHERE ra.user_id = c.commenter_user_id
        AND ra.status = 'active'
      ORDER BY ra.created_at DESC
      LIMIT 1
    ), 'cadet')) AS rank_label
  FROM public.daily_quote_comments c
  JOIN public.profiles p ON p.id = c.commenter_user_id
  WHERE c.quote_user_id = p_quote_user_id
    AND c.quote_record_date = p_quote_record_date AND public.fc_region_resident_visible(c.quote_user_id)
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT 60;
$function$;
CREATE OR REPLACE FUNCTION public.get_daily_quote_feed(p_limit integer DEFAULT 100)
 RETURNS TABLE(record_date date, daily_quote text, user_id uuid, display_name text, avatar_url text, current_streak integer, total_figs integer, rhudes integer, role text, tent_house_id text, tent_name text, released_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH clock AS (
    SELECT
      timezone('Africa/Douala', now())::date AS today,
      extract(isodow FROM timezone('Africa/Douala', now()))::integer AS iso_day,
      date_trunc('week', timezone('Africa/Douala', now()))::date AS week_start
  ),
  candidates AS MATERIALIZED (
    SELECT
      record.record_date,
      record.daily_quote,
      record.user_id,
      record.meditation_submitted_at,
      clock.iso_day
    FROM public.daily_records record
    CROSS JOIN clock
    WHERE record.meditation_submitted = true AND public.fc_region_resident_visible(record.user_id)
      AND NULLIF(btrim(record.daily_quote), '') IS NOT NULL
      AND (
        (clock.iso_day IN (6, 7) AND record.record_date BETWEEN clock.week_start AND clock.today)
        OR (clock.iso_day NOT IN (6, 7) AND record.record_date = clock.today)
      )
  ),
  candidate_users AS MATERIALIZED (
    SELECT DISTINCT candidate.user_id
    FROM candidates candidate
  ),
  author_totals AS MATERIALIZED (
    SELECT
      author.user_id,
      COALESCE(public.get_user_lifetime_figs(author.user_id, NULL), 0)::integer AS total_figs,
      (
        SELECT count(*)::integer
        FROM public.arena_rooms room
        WHERE room.winner_id = author.user_id
          AND room.status = 'completed'
      ) AS rhudes
    FROM candidate_users author
  )
  SELECT
    candidate.record_date,
    candidate.daily_quote,
    candidate.user_id,
    profile.display_name,
    profile.avatar_url,
    COALESCE(streak.current_streak, 0)::integer,
    COALESCE(author_totals.total_figs, 0)::integer,
    COALESCE(author_totals.rhudes, 0)::integer,
    COALESCE(active_role.role, 'cadet')::text,
    active_tent.tent_house_id,
    active_tent.tent_name,
    candidate.meditation_submitted_at
  FROM candidates candidate
  JOIN public.profiles profile ON profile.id = candidate.user_id
  LEFT JOIN author_totals ON author_totals.user_id = candidate.user_id
  -- The quote feed must be read-only: computing a fresh authoritative streak
  -- per author here writes many historical state rows on every feed request.
  -- A participant's streak remains calculated authoritatively by existing
  -- meditation and streak actions.
  LEFT JOIN LATERAL (
    SELECT current_streak
    FROM public.streak_forward_daily_states state
    WHERE state.user_id = candidate.user_id
      AND state.record_date <= timezone('Africa/Douala', now())::date
    ORDER BY state.record_date DESC
    LIMIT 1
  ) streak ON true
  LEFT JOIN LATERAL (
    SELECT assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.user_id = candidate.user_id
      AND assignment.status IN ('active', 'approved')
    ORDER BY
      CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
      CASE assignment.status WHEN 'active' THEN 1 ELSE 2 END,
      assignment.start_date DESC NULLS LAST,
      assignment.created_at DESC
    LIMIT 1
  ) active_role ON true
  LEFT JOIN LATERAL (
    SELECT tent.tent_house_id, tent.name AS tent_name
    FROM public.tent_members member
    JOIN public.tents tent ON tent.id = member.tent_id
    WHERE member.user_id = candidate.user_id
    ORDER BY member.joined_at DESC
    LIMIT 1
  ) active_tent ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS reaction_count
    FROM public.daily_quote_reactions reaction
    WHERE reaction.quote_user_id = candidate.user_id
      AND reaction.quote_record_date = candidate.record_date
  ) reactions ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::integer AS comment_count
    FROM public.daily_quote_comments comment
    WHERE comment.quote_user_id = candidate.user_id
      AND comment.quote_record_date = candidate.record_date
  ) comments ON true
  ORDER BY
    CASE WHEN candidate.iso_day IN (6, 7)
      THEN COALESCE(reactions.reaction_count, 0) + COALESCE(comments.comment_count, 0)
    END DESC,
    CASE WHEN candidate.iso_day IN (6, 7) THEN candidate.record_date END DESC,
    candidate.meditation_submitted_at DESC NULLS LAST,
    profile.display_name ASC
  LIMIT CASE
    WHEN (SELECT iso_day FROM clock) IN (6, 7) THEN 3
    ELSE LEAST(GREATEST(COALESCE(p_limit, 100), 1), 250)
  END;
$function$;
CREATE OR REPLACE FUNCTION public.get_daily_quote_interaction_summary(p_limit integer DEFAULT 50)
 RETURNS TABLE(quote_user_id uuid, quote_record_date date, daily_quote text, display_name text, avatar_url text, reaction_count bigint, comment_count bigint, interaction_count bigint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH quotes AS (
    SELECT dr.user_id, dr.record_date, dr.daily_quote, p.display_name, p.avatar_url
    FROM public.daily_records dr
    JOIN public.profiles p ON p.id = dr.user_id
    WHERE public.fc_region_resident_visible(dr.user_id) AND NULLIF(btrim(COALESCE(dr.daily_quote, '')), '') IS NOT NULL
    ORDER BY dr.record_date DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
  )
  SELECT
    q.user_id AS quote_user_id,
    q.record_date AS quote_record_date,
    q.daily_quote,
    q.display_name,
    q.avatar_url,
    COALESCE(r.reaction_count, 0) AS reaction_count,
    COALESCE(c.comment_count, 0) AS comment_count,
    COALESCE(r.reaction_count, 0) + COALESCE(c.comment_count, 0) AS interaction_count
  FROM quotes q
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS reaction_count
    FROM public.daily_quote_reactions r
    WHERE r.quote_user_id = q.user_id AND r.quote_record_date = q.record_date
  ) r ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS comment_count
    FROM public.daily_quote_comments c
    WHERE c.quote_user_id = q.user_id AND c.quote_record_date = q.record_date
  ) c ON true
  ORDER BY interaction_count DESC, q.record_date DESC;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_daily_quotes(p_record_date date, p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'record_date', quote.record_date,
        'daily_quote', quote.daily_quote,
        'user_id', quote.user_id,
        'display_name', quote.display_name,
        'avatar_url', quote.avatar_url,
        'current_streak', COALESCE(streak.current_streak, 0),
        'has_public_meditation', quote.has_public_meditation,
        'released_at', quote.meditation_submitted_at
      )
      ORDER BY quote.meditation_submitted_at DESC NULLS LAST
    ),
    '[]'::jsonb
  )
  FROM (
    SELECT
      record.record_date,
      record.daily_quote,
      record.user_id,
      profile.display_name,
      profile.avatar_url,
      (
        record.meditation_public
        AND NULLIF(btrim(record.meditation_text), '') IS NOT NULL
      ) AS has_public_meditation,
      record.meditation_submitted_at
    FROM public.daily_records record
    JOIN public.profiles profile ON profile.id = record.user_id
    WHERE (auth.uid() IS NULL OR public.fc_region_resident_visible(record.user_id)) AND record.record_date = p_record_date
      AND record.meditation_submitted = true
      AND NULLIF(btrim(record.daily_quote), '') IS NOT NULL
    ORDER BY record.meditation_submitted_at DESC NULLS LAST
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 30)
  ) quote
  LEFT JOIN LATERAL public.get_authoritative_streak(quote.user_id) streak ON true;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_meditation(p_user_id uuid, p_record_date date)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT meditation_text FROM public.daily_records
  WHERE (auth.uid() IS NULL OR public.fc_region_resident_visible(p_user_id)) AND user_id = p_user_id AND record_date = p_record_date
    AND meditation_submitted = true AND meditation_public = true
  LIMIT 1;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_meditation_view(p_user_id uuid, p_record_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN auth.uid() IS NULL THEN NULL ELSE jsonb_build_object(
    'meditation_text', record.meditation_text,
    'best_verse', record.best_verse,
    'daily_quote', record.daily_quote,
    'record_date', record.record_date
  ) END
  FROM public.daily_records record
  WHERE public.fc_region_resident_visible(record.user_id) AND record.user_id = p_user_id
    AND record.record_date = p_record_date
    AND record.meditation_submitted = true
    AND record.meditation_public = true
  LIMIT 1;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_quote_streak(p_user_id uuid)
 RETURNS TABLE(current_streak integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(streak.current_streak, 0)::integer
  FROM public.get_authoritative_streak(p_user_id) streak WHERE auth.uid() IS NULL OR public.fc_profile_visible(p_user_id)
  LIMIT 1;
$function$;
CREATE OR REPLACE FUNCTION public.get_scripture_insight_reaction_summaries(p_insight_ids uuid[])
 RETURNS TABLE(insight_id uuid, reaction_type text, reaction_count bigint, reacted boolean, actors jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH actor_rows AS (
    SELECT
      reaction.insight_id,
      reaction.reaction_type,
      reactor.id::text AS user_id,
      reactor.display_name,
      reactor.avatar_url,
      false AS is_guest,
      reaction.reactor_user_id = auth.uid() AS reacted_by_me,
      reaction.created_at
    FROM public.scripture_insight_reactions reaction
    JOIN public.profiles reactor ON reactor.id = reaction.reactor_user_id
    WHERE public.fc_insight_visible(reaction.insight_id) AND reaction.insight_id = ANY(coalesce(p_insight_ids, ARRAY[]::uuid[]))

    UNION ALL

    SELECT
      reaction.insight_id,
      reaction.reaction_type,
      'guest:' || left(reaction.guest_key_hash, 16),
      'Guest reader',
      NULL::text,
      true,
      false,
      reaction.created_at
    FROM public.public_scripture_insight_reactions reaction
    WHERE public.fc_insight_visible(reaction.insight_id) AND reaction.insight_id = ANY(coalesce(p_insight_ids, ARRAY[]::uuid[]))
  )
  SELECT
    actor.insight_id,
    actor.reaction_type,
    count(*) AS reaction_count,
    bool_or(actor.reacted_by_me) AS reacted,
    jsonb_agg(jsonb_build_object(
      'user_id', actor.user_id,
      'display_name', actor.display_name,
      'avatar_url', actor.avatar_url,
      'is_guest', actor.is_guest,
      'is_current_guest', false
    ) ORDER BY actor.created_at DESC) AS actors
  FROM actor_rows actor WHERE public.has_current_subscription_access(auth.uid())
  GROUP BY actor.insight_id, actor.reaction_type;
$function$;
CREATE OR REPLACE FUNCTION public.public_reading_insight_threads(p_narrative_ids uuid[], p_guest_key_hash text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN NOT public.has_current_subscription_access(auth.uid()) THEN '[]'::jsonb ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', insight.id, 'narrative_id', insight.narrative_id, 'verse_reference', insight.verse_reference,
      'body', insight.body, 'created_at', insight.created_at, 'user_id', insight.user_id,
      'profiles', jsonb_build_object('display_name', author.display_name, 'avatar_url', author.avatar_url),
      'comments', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', comment.id, 'insight_id', comment.insight_id, 'user_id', comment.user_id,
        'parent_comment_id', comment.parent_comment_id, 'body', comment.body, 'created_at', comment.created_at,
        'profile', jsonb_build_object('display_name', commenter.display_name, 'avatar_url', commenter.avatar_url)
      ) ORDER BY comment.created_at DESC) FROM public.scripture_insight_comments comment
        JOIN public.profiles commenter ON commenter.id = comment.user_id WHERE comment.insight_id = insight.id), '[]'::jsonb),
      'reactions', jsonb_build_object(
        'heart', jsonb_build_object('count',
          (SELECT count(*) FROM public.scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.reaction_type = 'heart')
          + (SELECT count(*) FROM public.public_scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.reaction_type = 'heart'),
          'reacted', p_guest_key_hash IS NOT NULL AND EXISTS (SELECT 1 FROM public.public_scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.guest_key_hash = p_guest_key_hash AND r.reaction_type = 'heart'), 'actors', '[]'::jsonb),
        'lightbulb', jsonb_build_object('count',
          (SELECT count(*) FROM public.scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.reaction_type = 'lightbulb')
          + (SELECT count(*) FROM public.public_scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.reaction_type = 'lightbulb'),
          'reacted', p_guest_key_hash IS NOT NULL AND EXISTS (SELECT 1 FROM public.public_scripture_insight_reactions r WHERE r.insight_id = insight.id AND r.guest_key_hash = p_guest_key_hash AND r.reaction_type = 'lightbulb'), 'actors', '[]'::jsonb)
      )
    ) ORDER BY insight.created_at DESC)
    FROM public.scripture_verse_insights insight JOIN public.profiles author ON author.id = insight.user_id
    WHERE public.fc_insight_visible(insight.id) AND insight.narrative_id = ANY(coalesce(p_narrative_ids, ARRAY[]::uuid[]))
  ), '[]'::jsonb) || coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', guest.id, 'narrative_id', guest.narrative_id, 'verse_reference', guest.verse_reference,
      'body', guest.body, 'created_at', guest.created_at, 'user_id', guest.id,
      'profiles', jsonb_build_object('display_name', 'Guest reader', 'avatar_url', NULL),
      'comments', '[]'::jsonb,
      'reactions', jsonb_build_object(
        'heart', jsonb_build_object('count', 0, 'reacted', false, 'actors', '[]'::jsonb),
        'lightbulb', jsonb_build_object('count', 0, 'reacted', false, 'actors', '[]'::jsonb)
      )
    ) ORDER BY guest.created_at DESC)
    FROM public.public_scripture_guest_insights guest
    WHERE false AND guest.narrative_id = ANY(coalesce(p_narrative_ids, ARRAY[]::uuid[]))
  ), '[]'::jsonb) END;
$function$;
CREATE OR REPLACE FUNCTION public.get_camp_mention_candidates()
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    profile.id,
    coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'),
    profile.avatar_url,
    CASE WHEN instructor.user_id IS NOT NULL THEN 'instructor' ELSE active_role.role END
  FROM public.profiles profile
  LEFT JOIN camp_management.instructors instructor ON instructor.user_id = profile.id
  LEFT JOIN LATERAL (
    SELECT assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.user_id = profile.id
      AND assignment.status IN ('active', 'approved')
    ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END
    LIMIT 1
  ) active_role ON true
  WHERE (active_role.role IS NOT NULL OR instructor.user_id IS NOT NULL)
    AND public.fc_region_member_visible(profile.id) AND public.fc_current_region_id() IS NOT NULL
  ORDER BY lower(coalesce(nullif(btrim(profile.display_name), ''), 'Camp member'));
$function$;
CREATE OR REPLACE FUNCTION public.get_arena_invitees()
 RETURNS TABLE(role_assignment_id uuid, user_id uuid, role text, status text, start_date date, end_date date, approver_id uuid, created_at timestamp with time zone, display_name text, avatar_url text, profile_created_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT ON (assignment.user_id)
    assignment.user_id AS role_assignment_id,
    assignment.user_id,
    assignment.role,
    assignment.status,
    assignment.start_date,
    assignment.end_date,
    assignment.approver_id,
    assignment.created_at,
    profile.display_name,
    profile.avatar_url,
    profile.created_at
  FROM public.role_assignments assignment
  JOIN public.profiles profile ON profile.id = assignment.user_id
  WHERE assignment.role IN ('cadet', 'sentry')
    AND assignment.status IN ('active', 'approved') AND public.fc_region_member_visible(assignment.user_id) AND public.fc_current_region_id() IS NOT NULL
  ORDER BY assignment.user_id,
    CASE assignment.role WHEN 'sentry' THEN 0 ELSE 1 END,
    assignment.created_at DESC;
$function$;
CREATE OR REPLACE FUNCTION public.get_arena_matchups(p_room_ids uuid[])
 RETURNS TABLE(room_id uuid, players jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT data.room_id, journey_private.add_journey_scores(data.room_id,data.players)
  FROM journey_private.get_arena_matchups(p_room_ids) data WHERE public.fc_room_visible(data.room_id);
$function$;
CREATE OR REPLACE FUNCTION public.get_arena_tournaments()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to view tournaments.'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id', tournament.id, 'title', tournament.title, 'game_type', tournament.game_type,
    'journey_character_slug', tournament.journey_character_slug,
    'journey_character_name', (SELECT character.display_name FROM public.arena_journey_characters character WHERE character.slug = tournament.journey_character_slug),
    'status', tournament.status, 'created_by', tournament.created_by,
    'has_group_stage', tournament.has_group_stage,
    'bracket_size', power(2, tournament.knockout_rounds)::integer * CASE WHEN tournament.has_group_stage THEN 2 ELSE 1 END,
    'champion_id', tournament.champion_id,
    'players', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', profile.id, 'display_name', profile.display_name, 'avatar_url', profile.avatar_url)
      ORDER BY selected.ordinal), '[]'::jsonb)
      FROM unnest(tournament.player_ids) WITH ORDINALITY selected(id, ordinal)
      JOIN public.profiles profile ON profile.id = selected.id),
    'games', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', game.id, 'round_number', game.round_number, 'match_number', game.match_number,
      'planned_at', game.planned_at, 'room_id', game.room_id,
      'room_status', room.status, 'starts_at', scheduled.starts_at,
      'left_player_id', coalesce(game.left_override_id, game.left_player_id),
      'right_player_id', coalesce(game.right_override_id, game.right_player_id),
      'automatic_left_player_id', game.left_player_id, 'automatic_right_player_id', game.right_player_id,
      'left_override_id', game.left_override_id, 'right_override_id', game.right_override_id,
      'third_player_id', game.third_player_id, 'fourth_player_id', game.fourth_player_id,
      'player_ids', public.arena_tournament_players(game),
      'can_edit_players', tournament.created_by = auth.uid() AND tournament.status NOT IN ('completed', 'cancelled')
        AND EXISTS (SELECT 1 FROM public.role_assignments assignment WHERE assignment.user_id = auth.uid()
          AND assignment.role = 'instructor' AND assignment.status IN ('active', 'approved'))
        AND game.winner_id IS NULL AND (game.room_id IS NULL OR (room.status = 'waiting' AND room.expires_at > now()
          AND NOT EXISTS (SELECT 1 FROM public.arena_participants participant WHERE participant.room_id = game.room_id))),
      'winner_id', game.winner_id) ORDER BY game.round_number, game.match_number), '[]'::jsonb)
      FROM public.arena_tournament_games game
      LEFT JOIN public.arena_rooms room ON room.id = game.room_id
      LEFT JOIN public.arena_scheduled_matches scheduled ON scheduled.room_id = game.room_id
      WHERE game.tournament_id = tournament.id)
  ) ORDER BY tournament.created_at DESC)
  FROM (SELECT * FROM public.arena_tournaments t WHERE public.fc_region_resident_visible(t.created_by) ORDER BY created_at DESC LIMIT 12) tournament), '[]'::jsonb);
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_profile_cv(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_result jsonb;
  v_full boolean;
  v_figs numeric;
  v_rhudes bigint;
  v_current integer;
  v_longest integer;
BEGIN
  IF v_caller IS NULL OR v_target IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- Only established signed-in members may view a community profile.
  IF auth.role() IS DISTINCT FROM 'service_role' AND
     (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) OR
      NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_caller)) THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT public.fc_profile_visible(v_target) THEN RAISE EXCEPTION 'This profile belongs to another city.'; END IF;
  v_full := coalesce(auth.role() = 'service_role', false)
     OR v_caller = v_target
     OR public.is_instructor(v_caller)
     OR EXISTS (
       SELECT 1 FROM public.tents tent
       JOIN public.tent_members member ON member.tent_id = tent.id
       WHERE tent.sentry_id = v_caller AND member.user_id = v_target
     );

  IF NOT v_full THEN
    -- The member profile exposes only the requested aggregate profile statistics.
    -- Contact details, transaction records, payment data and account metadata remain excluded.
    SELECT s.current_streak, s.longest_streak INTO v_current, v_longest FROM public.get_authoritative_streak(v_target) s LIMIT 1;
    v_figs := public.get_user_lifetime_figs(v_target, NULL);
    SELECT count(*) INTO v_rhudes FROM public.arena_rooms r WHERE r.winner_id = v_target AND r.status = 'completed';
    SELECT jsonb_build_object(
      'user_id', profile.id,
      'display_name', profile.display_name,
      'avatar_url', profile.avatar_url,
      'role', coalesce(active_role.role, 'cadet'),
      'tent_id', home_tent.id,
      'tent_name', home_tent.name,
      'tent_house_id', home_tent.tent_house_id,
      'member_since', profile.created_at,
      'player_number', profile.player_number,
      'stats_visible', true,
      'wallet_visible', true,
      'total_denarii', (SELECT coalesce(sum(e.amount), 0)::bigint FROM public.denarii_ledger_entries e WHERE e.user_id = profile.id),
      'current_streak', v_current,
      'longest_streak', v_longest,
      'total_figs', v_figs,
      'rhudes', v_rhudes,
      'marks', public.calculate_normalized_marks(
        public.get_lifetime_qualifying_streak_days(profile.id, NULL),
        public.get_qualifying_denarii_total(profile.id, NULL),
        v_rhudes,
        v_figs),
      'completed_challenges', (SELECT count(*) FROM public.challenge_submissions c WHERE c.user_id = profile.id AND c.status = 'approved'),
      'awards_count', (SELECT count(*) FROM public.awards a WHERE a.award_target_type IS DISTINCT FROM 'tent' AND (a.user_id = profile.id OR a.award_target_id = profile.id))
    ) INTO v_result
    FROM public.profiles profile
    LEFT JOIN LATERAL (
      SELECT assignment.role FROM public.role_assignments assignment
      WHERE assignment.user_id = profile.id
        AND assignment.status IN ('active', 'approved', 'promoted')
        AND (assignment.end_date IS NULL OR assignment.end_date >= timezone('Africa/Douala', now())::date)
      ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END, assignment.created_at DESC LIMIT 1
    ) active_role ON true
    LEFT JOIN LATERAL (
      SELECT tent.id, tent.name, tent.tent_house_id FROM public.tents tent
      LEFT JOIN public.tent_members member ON member.tent_id = tent.id AND member.user_id = profile.id
      WHERE member.user_id IS NOT NULL OR tent.sentry_id = profile.id
      ORDER BY coalesce(member.joined_at, tent.created_at) DESC LIMIT 1
    ) home_tent ON true
    WHERE profile.id = v_target;
    IF v_result IS NULL THEN RAISE EXCEPTION 'This Full Circle profile does not exist.'; END IF;
    RETURN v_result;
  END IF;

  PERFORM private.release_expired_player_numbers(v_target);

  SELECT jsonb_build_object(
    'stats_visible', true,
    'wallet_visible', true,
    'user_id', profile.id,
    'display_name', profile.display_name,
    'avatar_url', profile.avatar_url,
    'role', coalesce(active_role.role, 'cadet'),
    'tent_id', home_tent.id,
    'tent_name', home_tent.name,
    'tent_house_id', home_tent.tent_house_id,
    'member_since', profile.created_at,
    'player_number', profile.player_number,
    'player_number_grace_until', profile.player_number_grace_until,
    'total_denarii', stats.total_denarii,
    'current_streak', stats.current_streak,
    'longest_streak', stats.longest_streak,
    'total_figs', stats.total_figs,
    'rhudes', stats.rhudes,
    'marks', stats.marks,
    'awards_count', (SELECT count(*) FROM public.awards a WHERE a.award_target_type IS DISTINCT FROM 'tent' AND (a.user_id = profile.id OR a.award_target_id = profile.id)),
    'completed_challenges', (SELECT count(*) FROM public.challenge_submissions challenge
      WHERE challenge.user_id = profile.id AND challenge.status = 'approved')
  )
  INTO v_result
  FROM public.profiles profile
  CROSS JOIN LATERAL public.get_user_live_stats(profile.id) stats
  LEFT JOIN LATERAL (
    SELECT assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.user_id = profile.id
      AND assignment.status IN ('active', 'approved', 'promoted')
      AND (assignment.end_date IS NULL OR assignment.end_date >= timezone('Africa/Douala', now())::date)
    ORDER BY CASE assignment.role WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
             assignment.created_at DESC
    LIMIT 1
  ) active_role ON true
  LEFT JOIN LATERAL (
    SELECT tent.id, tent.name, tent.tent_house_id
    FROM public.tents tent
    LEFT JOIN public.tent_members member
      ON member.tent_id = tent.id
     AND member.user_id = profile.id
    WHERE member.user_id IS NOT NULL OR tent.sentry_id = profile.id
    ORDER BY coalesce(member.joined_at, tent.created_at) DESC
    LIMIT 1
  ) home_tent ON true
  WHERE profile.id = v_target;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'This Full Circle profile does not exist.';
  END IF;
  RETURN v_result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.edit_daily_verse_comment(p_comment_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Comment must be between 1 and 500 characters'; END IF;
  UPDATE public.daily_verse_comments SET body = btrim(p_body), edited_at = now()
  WHERE id = p_comment_id AND commenter_user_id = auth.uid() AND public.fc_region_record_visible(region_id,commenter_user_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only edit your own comment.'; END IF;
  RETURN true;
END; $function$;
CREATE OR REPLACE FUNCTION public.edit_scripture_verse_insight(p_insight_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 3000 THEN RAISE EXCEPTION 'Insight must be between 1 and 3000 characters'; END IF;
  UPDATE public.scripture_verse_insights SET body = btrim(p_body), edited_at = now(), updated_at = now()
  WHERE id = p_insight_id AND user_id = auth.uid() AND public.fc_insight_visible(id) AND (NOT is_question OR public.has_current_subscription_access(auth.uid()));
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only edit your own insight.'; END IF;
  RETURN true;
END; $function$;
CREATE OR REPLACE FUNCTION public.edit_direct_message(p_message_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Message must be between 1 and 2000 characters'; END IF;
  UPDATE public.direct_messages SET body = btrim(p_body), edited_at = now()
  WHERE id = p_message_id AND sender_id = auth.uid() AND public.fc_region_record_visible(region_id,sender_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'You can only edit your own message.'; END IF;
  RETURN true;
END; $function$;
CREATE OR REPLACE FUNCTION public.toggle_scripture_insight_reaction(p_insight_id uuid, p_reaction_type text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN IF NOT public.has_current_subscription_access(auth.uid()) THEN RAISE EXCEPTION 'This feature requires a subscription.' USING ERRCODE = '42501'; END IF;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_reaction_type NOT IN ('heart', 'lightbulb') THEN
    RAISE EXCEPTION 'Unsupported insight reaction.';
  END IF;

  IF NOT public.fc_insight_visible(p_insight_id) THEN RAISE EXCEPTION 'This discussion belongs to another city.'; END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.scripture_verse_insights insight
    WHERE insight.id = p_insight_id
  ) THEN
    RAISE EXCEPTION 'Insight not found.';
  END IF;

  DELETE FROM public.scripture_insight_reactions reaction
  WHERE reaction.insight_id = p_insight_id
    AND reaction.reactor_user_id = v_user_id
    AND reaction.reaction_type = p_reaction_type;

  IF FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.scripture_insight_reactions (
    insight_id,
    reactor_user_id,
    reaction_type
  ) VALUES (
    p_insight_id,
    v_user_id,
    p_reaction_type
  )
  ON CONFLICT (insight_id, reactor_user_id, reaction_type) DO NOTHING;

  RETURN true;
END;
$function$;
CREATE OR REPLACE FUNCTION public.save_scripture_verse_insight_secure(p_narrative_id uuid, p_verse_reference text, p_body text, p_mentioned_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_insight_id uuid;
  v_previous_mentions uuid[] := '{}'::uuid[];
  v_mentions uuid[];
  v_recipient uuid;
  v_actor_name text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF nullif(btrim(coalesce(p_body, '')), '') IS NULL THEN RAISE EXCEPTION 'Insight text is required.'; END IF;
  IF char_length(btrim(p_body)) > 3000 THEN RAISE EXCEPTION 'Insight is too long.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.daily_narratives narrative WHERE narrative.id = p_narrative_id) THEN
    RAISE EXCEPTION 'Reading not found.';
  END IF;

  IF public.fc_current_region_id() IS NULL THEN RAISE EXCEPTION 'Confirm your home city first.'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=v_user_id FOR UPDATE;
  IF cardinality(coalesce(p_mentioned_user_ids,'{}'::uuid[]))>0 AND NOT public.has_current_subscription_access(v_user_id) THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Tagging people requires a subscription'; END IF;
  SELECT insight.id, insight.mentioned_user_ids
  INTO v_insight_id, v_previous_mentions
  FROM public.scripture_verse_insights insight
  WHERE insight.narrative_id = p_narrative_id
    AND insight.user_id = v_user_id
    AND insight.verse_reference = btrim(p_verse_reference) AND NOT insight.is_question AND public.fc_insight_visible(insight.id)
  FOR UPDATE;

  SELECT coalesce(array_agg(DISTINCT candidate.id), '{}'::uuid[])
  INTO v_mentions
  FROM public.profiles candidate
  WHERE candidate.id = ANY(coalesce(p_mentioned_user_ids, '{}'::uuid[]))
    AND candidate.id <> v_user_id AND public.fc_region_member_visible(candidate.id);

  IF v_insight_id IS NULL THEN
    INSERT INTO public.scripture_verse_insights(narrative_id,user_id,verse_reference,body,mentioned_user_ids,updated_at) VALUES(p_narrative_id,v_user_id,btrim(p_verse_reference),btrim(p_body),v_mentions,now()) RETURNING id INTO v_insight_id;
  ELSE
    UPDATE public.scripture_verse_insights SET body=btrim(p_body),mentioned_user_ids=v_mentions,updated_at=now() WHERE id=v_insight_id;
  END IF;

  SELECT coalesce(nullif(btrim(profile.display_name), ''), 'A reader')
  INTO v_actor_name FROM public.profiles profile WHERE profile.id = v_user_id;

  FOR v_recipient IN
    SELECT unnest(v_mentions)
    EXCEPT
    SELECT unnest(coalesce(v_previous_mentions, '{}'::uuid[]))
  LOOP
    INSERT INTO public.user_notifications (
      recipient_id, actor_id, notification_type, title, body, action_key, metadata
    ) VALUES (
      v_recipient,
      v_user_id,
      'scripture_insight_mention',
      'You were mentioned in Today''s Reading',
      v_actor_name || ' mentioned you in an insight on ' || btrim(p_verse_reference) || '.',
      'narrative',
      jsonb_build_object('insight_id', v_insight_id, 'narrative_id', p_narrative_id, 'verse_reference', btrim(p_verse_reference))
    );
  END LOOP;

  RETURN v_insight_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.notify_text_message_mentions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_body text := btrim(coalesce(v_row ->> 'body', ''));
  v_actor_id uuid;
  v_actor_name text;
  v_action_key text;
  v_context_label text;
  v_metadata jsonb;
  v_mentions_all boolean;
  v_quote_user_id uuid;
  v_parent_author_id uuid;
  v_recipient record;
BEGIN
  IF v_body = '' OR (strpos(v_body, '@') = 0 AND NOT (TG_TABLE_NAME = 'daily_verse_comments' AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL)) THEN
    RETURN NEW;
  END IF;

  v_mentions_all := v_body ~* '(^|[^[:alnum:]_])@all([^[:alnum:]_]|$)';
  v_actor_id := coalesce(
    nullif(v_row ->> 'sender_id', '')::uuid,
    nullif(v_row ->> 'commenter_user_id', '')::uuid,
    nullif(v_row ->> 'user_id', '')::uuid
  );
  IF v_actor_id IS NULL THEN RETURN NEW; END IF;

  SELECT coalesce(nullif(btrim(profile.display_name), ''), 'Someone')
  INTO v_actor_name
  FROM public.profiles profile
  WHERE profile.id = v_actor_id;

  CASE TG_TABLE_NAME
    WHEN 'tent_messages' THEN
      v_action_key := 'tent';
      v_context_label := 'a tent message';
    WHEN 'direct_messages' THEN
      v_action_key := 'tent';
      v_context_label := 'a direct message';
    WHEN 'arena_room_messages' THEN
      v_action_key := 'arena';
      v_context_label := 'Arena chat';
    WHEN 'quiz_waiting_messages' THEN
      v_action_key := 'quiz';
      v_context_label := 'quiz waiting-room chat';
    WHEN 'daily_quote_comments' THEN
      v_action_key := 'dashboard';
      v_context_label := 'a quote comment';
    WHEN 'daily_verse_comments' THEN
      v_action_key := 'dashboard';
      v_context_label := 'a verse comment';
    ELSE
      RETURN NEW;
  END CASE;

  v_quote_user_id := nullif(v_row ->> 'quote_user_id', '')::uuid;
  IF TG_TABLE_NAME = 'daily_quote_comments'
     AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL
  THEN
    SELECT comment.commenter_user_id INTO v_parent_author_id
    FROM public.daily_quote_comments comment
    WHERE comment.id = (v_row ->> 'parent_comment_id')::uuid;
  END IF;

  v_metadata := jsonb_strip_nulls(jsonb_build_object(
    'source_table', TG_TABLE_NAME,
    'message_id', v_row ->> 'id',
    'tent_id', v_row ->> 'tent_id',
    'room_id', v_row ->> 'room_id',
    'quiz_session_id', v_row ->> 'quiz_session_id',
    'narrative_date', v_row ->> 'narrative_date',
    'quote_user_id', v_row ->> 'quote_user_id',
    'quote_record_date', v_row ->> 'quote_record_date',
    'mention_all', v_mentions_all
  ));

  -- Comment tags are stored as validated user IDs. Avoid display-name collisions
  -- and duplicate direct notifications from the quote-comment RPC.
  IF TG_TABLE_NAME IN ('daily_quote_comments', 'daily_verse_comments') AND NOT v_mentions_all THEN
    IF TG_TABLE_NAME = 'daily_verse_comments' AND nullif(v_row ->> 'parent_comment_id', '') IS NOT NULL THEN
      SELECT commenter_user_id INTO v_parent_author_id FROM public.daily_verse_comments
      WHERE id = (v_row ->> 'parent_comment_id')::uuid;
      IF v_parent_author_id IS NOT NULL AND v_parent_author_id <> v_actor_id THEN
        PERFORM public.notify_user(v_parent_author_id, v_actor_id, 'social', 'Verse reply',
          v_actor_name || ' replied to your scripture comment.', v_action_key, v_metadata);
      END IF;
    END IF;
    FOR v_recipient IN SELECT DISTINCT value::uuid AS id
      FROM jsonb_array_elements_text(coalesce(v_row -> 'mentioned_user_ids', '[]'::jsonb))
      WHERE value::uuid <> v_actor_id
        AND value::uuid IS DISTINCT FROM v_quote_user_id
        AND value::uuid IS DISTINCT FROM v_parent_author_id
    LOOP
      PERFORM public.notify_user(v_recipient.id, v_actor_id, 'message_mention', 'You were mentioned',
        v_actor_name || ' mentioned you in ' || v_context_label || '.', v_action_key, v_metadata);
    END LOOP;
    RETURN NEW;
  END IF;

  FOR v_recipient IN
    SELECT DISTINCT mentioned.id
    FROM (
      -- Existing display-name mentions continue to work in every supported
      -- message context.
      SELECT profile.id
      FROM public.profiles profile
      CROSS JOIN LATERAL (
        SELECT strpos(lower(v_body), '@' || lower(btrim(profile.display_name))) AS mention_position
      ) match
      WHERE profile.id <> v_actor_id
        AND nullif(btrim(profile.display_name), '') IS NOT NULL
        AND match.mention_position > 0
        AND (
          match.mention_position + char_length(btrim(profile.display_name)) >= char_length(v_body)
          OR substring(
            v_body
            FROM match.mention_position + char_length(btrim(profile.display_name)) + 1
            FOR 1
          ) !~ '[[:alnum:]_]'
        )
        AND EXISTS (
          SELECT 1
          FROM public.role_assignments assignment
          WHERE assignment.user_id = profile.id
            AND assignment.status IN ('active', 'approved', 'promoted')
        )

      UNION ALL

      -- @all is limited to people who can actually open the shared context.
      SELECT profile.id
      FROM public.profiles profile
      WHERE v_mentions_all
        AND profile.id <> v_actor_id
        AND EXISTS (
          SELECT 1
          FROM public.role_assignments assignment
          WHERE assignment.user_id = profile.id
            AND assignment.status IN ('active', 'approved', 'promoted')
        )
        AND (
          TG_TABLE_NAME IN ('daily_quote_comments', 'daily_verse_comments', 'quiz_waiting_messages')
          OR (
            TG_TABLE_NAME = 'arena_room_messages'
            AND EXISTS (
              SELECT 1
              FROM public.arena_participants participant
              WHERE participant.room_id = nullif(v_row ->> 'room_id', '')::uuid
                AND participant.user_id = profile.id
            )
          )
        )
        -- Quote authors and replied-to authors receive the normal contextual
        -- notification from comment_on_daily_quote, so do not duplicate it.
        AND profile.id IS DISTINCT FROM v_quote_user_id
        AND profile.id IS DISTINCT FROM v_parent_author_id
    ) mentioned
    WHERE CASE WHEN TG_TABLE_NAME='tent_messages' THEN EXISTS(SELECT 1 FROM public.tent_members m WHERE m.user_id=mentioned.id AND m.tent_id=(v_row->>'tent_id')::uuid)
      WHEN TG_TABLE_NAME='direct_messages' THEN mentioned.id=(v_row->>'recipient_id')::uuid
      ELSE public.fc_region_member_visible(mentioned.id) END
  LOOP
    PERFORM public.notify_user(
      v_recipient.id,
      v_actor_id,
      'message_mention',
      CASE WHEN v_mentions_all THEN 'Everyone was mentioned' ELSE 'You were mentioned' END,
      coalesce(v_actor_name, 'Someone')
        || CASE WHEN v_mentions_all THEN ' mentioned everyone in ' ELSE ' mentioned you in ' END
        || v_context_label || '.',
      v_action_key,
      v_metadata
    );
  END LOOP;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_leaderboard_live()
 RETURNS TABLE(user_id uuid, display_name text, role text, tent_id uuid, tent_name text, tent_house_id text, total_denarii bigint, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH active_cadets AS (
    SELECT DISTINCT ON (ra.user_id)
      ra.user_id
    FROM public.role_assignments ra
    WHERE ra.role = 'cadet' AND (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id)))
      AND ra.status IN ('active', 'approved')
    ORDER BY ra.user_id, ra.created_at DESC
  ),
  totals AS (
    SELECT
      ac.user_id,
      p.display_name,
      'cadet'::text AS role,
      tm.tent_id,
      t.name AS tent_name,
      t.tent_house_id,
      public.get_user_denarii_total(ac.user_id)::bigint AS total_denarii
    FROM active_cadets ac
    JOIN public.profiles p ON p.id = ac.user_id
    LEFT JOIN LATERAL (
      SELECT tm2.tent_id
      FROM public.tent_members tm2
      WHERE tm2.user_id = ac.user_id
        AND tm2.role = 'cadet'
      ORDER BY tm2.joined_at DESC
      LIMIT 1
    ) tm ON true
    LEFT JOIN public.tents t ON t.id = tm.tent_id
  )
  SELECT
    totals.user_id,
    totals.display_name,
    totals.role,
    totals.tent_id,
    totals.tent_name,
    totals.tent_house_id,
    totals.total_denarii,
    RANK() OVER (ORDER BY totals.total_denarii DESC, totals.display_name ASC)::integer AS rank
  FROM totals
  ORDER BY total_denarii DESC, display_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_leaderboard_live_for_role(p_role text)
 RETURNS TABLE(user_id uuid, display_name text, role text, tent_id uuid, tent_name text, tent_house_id text, total_denarii bigint, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH people AS (
    SELECT DISTINCT ON (ra.user_id) ra.user_id, ra.role
    FROM public.role_assignments ra
    WHERE ra.role = p_role AND (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id))) AND ra.status IN ('active', 'approved')
    ORDER BY ra.user_id, ra.created_at DESC
  ), totals AS (
    SELECT people.user_id, profile.display_name, people.role,
      member.tent_id, tent.name AS tent_name, tent.tent_house_id,
      public.get_user_denarii_total(people.user_id)::bigint AS total_denarii
    FROM people
    JOIN public.profiles profile ON profile.id = people.user_id
    LEFT JOIN LATERAL (
      SELECT tm.tent_id FROM public.tent_members tm
      WHERE tm.user_id = people.user_id AND (tm.role = p_role OR p_role = 'instructor')
      ORDER BY tm.joined_at DESC NULLS LAST LIMIT 1
    ) member ON true
    LEFT JOIN public.tents tent ON tent.id = member.tent_id
  )
  SELECT totals.user_id, totals.display_name, totals.role, totals.tent_id,
    totals.tent_name, totals.tent_house_id, totals.total_denarii,
    rank() OVER (ORDER BY totals.total_denarii DESC, totals.display_name)::integer
  FROM totals
  ORDER BY totals.total_denarii DESC, totals.display_name;
$function$;
CREATE OR REPLACE FUNCTION public.get_marks_board_live()
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text, tent_id uuid, tent_name text, tent_house_id text, total_denarii bigint, total_figs numeric, current_streak integer, rhudes bigint, marks numeric, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    member.user_id,
    member.display_name,
    member.avatar_url,
    member.role,
    member.tent_id,
    member.tent_name,
    member.tent_house_id,
    member.wallet_denarii AS total_denarii,
    member.total_figs,
    member.current_streak,
    member.rhudes,
    member.marks,
    rank() OVER (
      ORDER BY member.marks DESC, member.rhudes DESC, member.total_figs DESC, member.display_name ASC
    )::integer AS rank
  FROM public.get_member_mark_components() member
  WHERE member.marks > 0 AND (public.fc_region_resident_visible(member.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(member.user_id)))
  ORDER BY rank ASC, member.display_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_rhude_board_live()
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text, tent_id uuid, tent_name text, tent_house_id text, rhudes bigint, latest_victory_at timestamp with time zone, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH active_roles AS (
    SELECT DISTINCT ON (assignment.user_id)
      assignment.user_id,
      assignment.role
    FROM public.role_assignments assignment
    WHERE assignment.role IN ('cadet', 'sentry') AND (public.fc_region_resident_visible(assignment.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(assignment.user_id)))
      AND assignment.status IN ('active', 'approved')
    ORDER BY assignment.user_id,
      CASE assignment.role WHEN 'sentry' THEN 1 ELSE 2 END,
      assignment.created_at DESC NULLS LAST
  ),
  latest_tent AS (
    SELECT DISTINCT ON (tm.user_id)
      tm.user_id,
      tm.tent_id,
      t.name AS tent_name,
      t.tent_house_id
    FROM public.tent_members tm
    LEFT JOIN public.tents t ON t.id = tm.tent_id
    ORDER BY tm.user_id, tm.joined_at DESC NULLS LAST
  ),
  victories AS (
    SELECT
      room.winner_id AS user_id,
      COUNT(*)::bigint AS rhudes,
      MAX(room.completed_at) AS latest_victory_at
    FROM public.arena_rooms room
    WHERE room.status = 'completed'
      AND room.winner_id IS NOT NULL
    GROUP BY room.winner_id
  ),
  rows AS (
    SELECT
      ar.user_id,
      p.display_name,
      p.avatar_url,
      ar.role,
      lt.tent_id,
      lt.tent_name,
      lt.tent_house_id,
      COALESCE(v.rhudes, 0)::bigint AS rhudes,
      v.latest_victory_at
    FROM active_roles ar
    JOIN public.profiles p ON p.id = ar.user_id
    LEFT JOIN latest_tent lt ON lt.user_id = ar.user_id
    LEFT JOIN victories v ON v.user_id = ar.user_id
  )
  SELECT
    rows.*,
    RANK() OVER (ORDER BY rows.rhudes DESC, rows.latest_victory_at ASC NULLS LAST, rows.display_name ASC)::integer AS rank
  FROM rows
  WHERE rows.rhudes > 0
  ORDER BY rank ASC, rows.display_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_fast_streakboard_for_role(p_role text)
 RETURNS TABLE(id uuid, snapshot_date date, user_id uuid, role text, tent_id uuid, tent_house_id text, volume integer, consistency integer, improvement numeric, current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer, rank integer, profiles jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH active_people AS (
    SELECT DISTINCT ON (assignment.user_id)
      assignment.user_id,
      assignment.role
    FROM public.role_assignments assignment
    WHERE (public.fc_region_resident_visible(assignment.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(assignment.user_id)))
      AND assignment.role = p_role
      AND assignment.status IN ('active', 'approved')
      AND p_role IN ('cadet', 'sentry')
    ORDER BY assignment.user_id, assignment.created_at DESC
  ),
  latest_snapshot AS (
    SELECT DISTINCT ON (snapshot.user_id)
      snapshot.user_id,
      snapshot.snapshot_date,
      snapshot.tent_id,
      snapshot.tent_house_id,
      snapshot.volume,
      snapshot.consistency,
      snapshot.improvement,
      snapshot.current_streak,
      snapshot.longest_streak
    FROM public.streakboard_snapshots snapshot
    JOIN active_people person ON person.user_id = snapshot.user_id
    ORDER BY snapshot.user_id, snapshot.snapshot_date DESC, snapshot.created_at DESC, snapshot.id DESC
  ),
  valid_days AS (
    SELECT record.user_id, count(*)::integer AS volume
    FROM public.daily_records record
    JOIN active_people person ON person.user_id = record.user_id
    WHERE coalesce(record.streak_valid, false)
    GROUP BY record.user_id
  ),
  current_tents AS (
    SELECT DISTINCT ON (member.user_id)
      member.user_id,
      member.tent_id,
      tent.tent_house_id
    FROM public.tent_members member
    JOIN public.tents tent ON tent.id = member.tent_id
    JOIN active_people person ON person.user_id = member.user_id
    WHERE member.role = p_role
    ORDER BY member.user_id, member.joined_at DESC NULLS LAST
  ),
  scored AS (
    SELECT
      person.user_id,
      person.role,
      coalesce(tent.tent_id, snapshot.tent_id) AS tent_id,
      coalesce(tent.tent_house_id, snapshot.tent_house_id) AS tent_house_id,
      coalesce(days.volume, snapshot.volume, 0)::integer AS volume,
      coalesce(snapshot.consistency, snapshot.current_streak, 0)::integer AS consistency,
      coalesce(snapshot.improvement, 0)::numeric AS improvement,
      coalesce(snapshot.current_streak, 0)::integer AS current_streak,
      greatest(coalesce(snapshot.longest_streak, 0), coalesce(snapshot.current_streak, 0))::integer AS longest_streak,
      coalesce(snapshot.snapshot_date, timezone('Africa/Douala', now())::date) AS snapshot_date,
      profile.display_name,
      profile.avatar_url
    FROM active_people person
    JOIN public.profiles profile ON profile.id = person.user_id
    LEFT JOIN latest_snapshot snapshot ON snapshot.user_id = person.user_id
    LEFT JOIN valid_days days ON days.user_id = person.user_id
    LEFT JOIN current_tents tent ON tent.user_id = person.user_id
  )
  SELECT
    gen_random_uuid(),
    scored.snapshot_date,
    scored.user_id,
    scored.role,
    scored.tent_id,
    scored.tent_house_id,
    scored.volume,
    scored.consistency,
    scored.improvement,
    scored.current_streak,
    scored.longest_streak,
    0::integer,
    0::integer,
    rank() OVER (ORDER BY scored.current_streak DESC, scored.longest_streak DESC, scored.volume DESC, scored.display_name ASC)::integer,
    jsonb_build_object('display_name', scored.display_name, 'avatar_url', scored.avatar_url)
  FROM scored
  ORDER BY rank, scored.display_name;
$function$;
CREATE OR REPLACE FUNCTION public.get_quiz_scoreboard()
 RETURNS TABLE(user_id uuid, display_name text, tent_house_id text, daily_game_score bigint, arena_figs bigint, random_quiz_score numeric, saturday_quiz_score numeric, total_score numeric, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH clock AS (
    SELECT timezone('Africa/Douala', now()) AS local_now
  ),
  release AS (
    SELECT
      local_now,
      (local_now::date - ((EXTRACT(DOW FROM local_now)::int - 6 + 7) % 7))::date AS week_start,
      ((local_now::date - ((EXTRACT(DOW FROM local_now)::int - 6 + 7) % 7))::timestamp + time '15:00') AS released_at
    FROM clock
  ),
  cadets AS (
    SELECT DISTINCT ON (p.id)
      p.id AS user_id,
      p.display_name,
      t.tent_house_id
    FROM public.role_assignments ra
    JOIN public.profiles p ON p.id = ra.user_id
    LEFT JOIN public.tent_members tm ON tm.user_id = p.id AND tm.role = 'cadet'
    LEFT JOIN public.tents t ON t.id = tm.tent_id
    WHERE ra.role = 'cadet' AND (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id)))
      AND ra.status IN ('active', 'approved')
    ORDER BY p.id, tm.joined_at DESC NULLS LAST
  ),
  game_scores AS (
    SELECT ga.user_id, COALESCE(SUM(ga.score), 0)::bigint AS score
    FROM public.game_attempts ga
    CROSS JOIN release r
    WHERE ga.completed_at IS NOT NULL
      AND ga.status IN ('passed', 'failed')
      AND (ga.completed_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (ga.completed_at AT TIME ZONE 'Africa/Douala')::date < (r.week_start + 7)
    GROUP BY ga.user_id
  ),
  arena_scores AS (
    SELECT ap.user_id, COALESCE(SUM(ap.score), 0)::bigint AS figs
    FROM public.arena_participants ap
    JOIN public.arena_rooms ar ON ar.id = ap.room_id
    CROSS JOIN release r
    WHERE ap.finished_at IS NOT NULL
      AND ar.status = 'completed'
      AND (ap.finished_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (ap.finished_at AT TIME ZONE 'Africa/Douala')::date < (r.week_start + 7)
    GROUP BY ap.user_id
  ),
  weighted_quiz_responses AS (
    SELECT
      qa.user_id,
      qs.quiz_type,
      r.local_now,
      r.released_at,
      CASE
        WHEN gq.difficulty_tag = 'hard' THEN 5
        WHEN gq.difficulty_tag IN ('moderate', 'medium') THEN 3
        ELSE 1
      END::numeric AS figs
    FROM public.quiz_attempts qa
    JOIN public.quiz_sessions qs ON qs.id = qa.quiz_session_id
    JOIN public.question_responses qr ON qr.quiz_attempt_id = qa.id
    JOIN public.generated_questions gq ON gq.id = qr.question_id
    CROSS JOIN release r
    WHERE qa.status IN ('submitted', 'timed_out')
      AND qa.submitted_at IS NOT NULL
      AND (qa.submitted_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (qa.submitted_at AT TIME ZONE 'Africa/Douala')::date < (r.week_start + 7)
      AND qr.answer = gq.question_payload->'correct_answer'
  ),
  quiz_scores AS (
    SELECT
      user_id,
      COALESCE(SUM(CASE WHEN quiz_type = 'fortune' THEN figs ELSE 0 END), 0)::numeric AS random_score,
      COALESCE(SUM(CASE WHEN quiz_type = 'saturday' AND local_now >= released_at THEN figs ELSE 0 END), 0)::numeric AS saturday_score
    FROM weighted_quiz_responses
    GROUP BY user_id
  ),
  totals AS (
    SELECT
      c.user_id,
      c.display_name,
      c.tent_house_id,
      COALESCE(gs.score, 0)::bigint AS daily_game_score,
      COALESCE(ars.figs, 0)::bigint AS arena_figs,
      COALESCE(qs.random_score, 0)::numeric AS random_quiz_score,
      COALESCE(qs.saturday_score, 0)::numeric AS saturday_quiz_score,
      (COALESCE(gs.score, 0)::numeric + COALESCE(ars.figs, 0)::numeric + COALESCE(qs.random_score, 0) + COALESCE(qs.saturday_score, 0))::numeric AS total_score
    FROM cadets c
    LEFT JOIN game_scores gs ON gs.user_id = c.user_id
    LEFT JOIN arena_scores ars ON ars.user_id = c.user_id
    LEFT JOIN quiz_scores qs ON qs.user_id = c.user_id
  )
  SELECT
    totals.user_id,
    totals.display_name,
    totals.tent_house_id,
    totals.daily_game_score,
    totals.arena_figs,
    totals.random_quiz_score,
    totals.saturday_quiz_score,
    totals.total_score,
    RANK() OVER (ORDER BY totals.total_score DESC, totals.display_name ASC)::integer AS rank
  FROM totals
  ORDER BY total_score DESC, display_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_quiz_scoreboard_for_role(p_role text)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, role text, tent_house_id text, daily_game_score bigint, arena_figs bigint, random_quiz_score numeric, saturday_quiz_score numeric, total_score numeric, rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH clock AS (
    SELECT timezone('Africa/Douala', now()) AS local_now
  ),
  release AS (
    SELECT local_now,
      (local_now::date - ((EXTRACT(DOW FROM local_now)::int - 6 + 7) % 7))::date AS week_start,
      ((local_now::date - ((EXTRACT(DOW FROM local_now)::int - 6 + 7) % 7))::timestamp + time '15:00') AS released_at
    FROM clock
  ),
  people AS (
    SELECT DISTINCT ON (p.id)
      p.id AS user_id, p.display_name, p.avatar_url, ra.role, t.tent_house_id
    FROM public.role_assignments ra
    JOIN public.profiles p ON p.id = ra.user_id
    LEFT JOIN public.tent_members tm ON tm.user_id = p.id AND tm.role = p_role
    LEFT JOIN public.tents t ON t.id = tm.tent_id
    WHERE ra.role = p_role AND (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id)))
      AND ra.status IN ('active', 'approved')
    ORDER BY p.id, tm.joined_at DESC NULLS LAST
  ),
  game_scores AS (
    SELECT ga.user_id, COALESCE(SUM(ga.score), 0)::bigint AS score
    FROM public.game_attempts ga CROSS JOIN release r
    WHERE ga.completed_at IS NOT NULL AND ga.status IN ('passed', 'failed')
      AND (ga.completed_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (ga.completed_at AT TIME ZONE 'Africa/Douala')::date < r.week_start + 7
    GROUP BY ga.user_id
  ),
  arena_scores AS (
    SELECT ap.user_id, COALESCE(SUM(ap.score), 0)::bigint AS figs
    FROM public.arena_participants ap
    JOIN public.arena_rooms ar ON ar.id = ap.room_id CROSS JOIN release r
    WHERE ap.finished_at IS NOT NULL AND ar.status = 'completed'
      AND (ap.finished_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (ap.finished_at AT TIME ZONE 'Africa/Douala')::date < r.week_start + 7
    GROUP BY ap.user_id
  ),
  weighted_quiz_responses AS (
    SELECT qa.user_id, qs.quiz_type, r.local_now, r.released_at,
      CASE WHEN gq.difficulty_tag = 'hard' THEN 5 WHEN gq.difficulty_tag IN ('moderate', 'medium') THEN 3 ELSE 1 END::numeric AS figs
    FROM public.quiz_attempts qa
    JOIN public.quiz_sessions qs ON qs.id = qa.quiz_session_id
    JOIN public.question_responses qr ON qr.quiz_attempt_id = qa.id
    JOIN public.generated_questions gq ON gq.id = qr.question_id
    CROSS JOIN release r
    WHERE qa.status IN ('submitted', 'timed_out') AND qa.submitted_at IS NOT NULL
      AND (qa.submitted_at AT TIME ZONE 'Africa/Douala')::date >= r.week_start
      AND (qa.submitted_at AT TIME ZONE 'Africa/Douala')::date < r.week_start + 7
      AND qr.answer = gq.question_payload->'correct_answer'
    ),
  quiz_scores AS (
    SELECT user_id,
      COALESCE(SUM(CASE WHEN quiz_type = 'fortune' THEN figs ELSE 0 END), 0)::numeric AS random_score,
      COALESCE(SUM(CASE WHEN quiz_type = 'saturday' AND local_now >= released_at THEN figs ELSE 0 END), 0)::numeric AS saturday_score
    FROM weighted_quiz_responses GROUP BY user_id
  ),
  totals AS (
    SELECT p.*,
      COALESCE(gs.score, 0)::bigint AS daily_game_score,
      COALESCE(ars.figs, 0)::bigint AS arena_figs,
      COALESCE(qs.random_score, 0)::numeric AS random_quiz_score,
      COALESCE(qs.saturday_score, 0)::numeric AS saturday_quiz_score,
      (COALESCE(gs.score, 0)::numeric + COALESCE(ars.figs, 0)::numeric + COALESCE(qs.random_score, 0) + COALESCE(qs.saturday_score, 0))::numeric AS total_score
    FROM people p
    LEFT JOIN game_scores gs ON gs.user_id = p.user_id
    LEFT JOIN arena_scores ars ON ars.user_id = p.user_id
    LEFT JOIN quiz_scores qs ON qs.user_id = p.user_id
  )
  SELECT totals.user_id, totals.display_name, totals.avatar_url, totals.role, totals.tent_house_id,
    totals.daily_game_score, totals.arena_figs, totals.random_quiz_score, totals.saturday_quiz_score, totals.total_score,
    rank() OVER (ORDER BY totals.total_score DESC, totals.display_name ASC)::integer
  FROM totals
  ORDER BY total_score DESC, display_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_latest_weekly_quiz_rankings_by_role(p_quiz_session_id uuid DEFAULT NULL::uuid, p_competitor_role text DEFAULT 'cadet'::text)
 RETURNS TABLE(quiz_session_id uuid, quiz_title text, session_date date, user_id uuid, display_name text, avatar_url text, correct_count integer, question_count integer, figs_earned integer, denarii_award integer, answered_at timestamp with time zone, placement integer, ranking_released_at timestamp with time zone, slide_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_session public.quiz_sessions%ROWTYPE;
  v_ranking_release timestamptz;
  v_slide_expiry timestamptz;
  v_viewer_role text;
  v_competitor_role text := lower(btrim(coalesce(p_competitor_role, 'cadet')));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT assignment.role::text
  INTO v_viewer_role
  FROM public.role_assignments assignment
  WHERE assignment.user_id = auth.uid()
    AND assignment.status IN ('active', 'approved')
  ORDER BY
    CASE assignment.role::text WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
    assignment.start_date DESC NULLS LAST,
    assignment.created_at DESC
  LIMIT 1;

  IF v_viewer_role NOT IN ('cadet', 'sentry', 'instructor') THEN
    RAISE EXCEPTION 'An active Full Circle role is required.';
  END IF;
  IF v_competitor_role NOT IN ('cadet', 'sentry') THEN
    RAISE EXCEPTION 'Quiz division must be cadet or sentry.';
  END IF;
  IF v_viewer_role = 'cadet' AND v_competitor_role <> 'cadet' THEN
    RAISE EXCEPTION 'Cadets can only view Cadet quiz rankings.' USING ERRCODE = '42501';
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.quiz_sessions session
  WHERE coalesce(session.quiz_type, 'saturday') = 'saturday'
    AND (p_quiz_session_id IS NULL OR session.id = p_quiz_session_id)
    AND EXISTS (
      SELECT 1
      FROM public.weekly_quiz_result_releases pending
      WHERE pending.quiz_session_id = session.id
        AND pending.release_at <= statement_timestamp()
    )
  ORDER BY session.session_date DESC, session.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT min(pending.release_at)
  INTO v_ranking_release
  FROM public.weekly_quiz_result_releases pending
  WHERE pending.quiz_session_id = v_session.id;
  v_slide_expiry := v_ranking_release + interval '24 hours';

  IF p_quiz_session_id IS NULL AND statement_timestamp() >= v_slide_expiry THEN
    RETURN;
  END IF;

  PERFORM public.release_due_weekly_quiz_results(NULL);

  RETURN QUERY
  WITH scored AS (
    SELECT
      attempt.id AS attempt_id,
      attempt.user_id,
      profile.display_name,
      profile.avatar_url,
      release.correct_count,
      release.question_count,
      release.figs_earned,
      release.denarii_award,
      attempt.submitted_at AS answered_at
    FROM public.quiz_attempts attempt
    JOIN public.weekly_quiz_result_releases release
      ON release.attempt_id = attempt.id
      AND release.released_at IS NOT NULL
    JOIN public.profiles profile ON profile.id = attempt.user_id
    JOIN LATERAL (
      SELECT assignment.role::text AS role
      FROM public.role_assignments assignment
      WHERE assignment.user_id = attempt.user_id
        AND assignment.status IN ('active', 'approved')
      ORDER BY
        CASE assignment.role::text WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
        assignment.start_date DESC NULLS LAST,
        assignment.created_at DESC
      LIMIT 1
    ) competitor ON competitor.role = v_competitor_role
    WHERE attempt.quiz_session_id = v_session.id
      AND (public.fc_region_resident_visible(attempt.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(attempt.user_id)))
      AND attempt.status IN ('submitted', 'timed_out')
      AND attempt.submitted_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.question_responses response
        WHERE response.quiz_attempt_id = attempt.id
      )
  ), ranked AS (
    SELECT scored.*,
      row_number() OVER (
        ORDER BY scored.correct_count DESC, scored.figs_earned DESC,
          scored.answered_at ASC, scored.user_id ASC
      )::integer AS placement
    FROM scored
  )
  SELECT
    v_session.id,
    v_session.title,
    v_session.session_date,
    ranked.user_id,
    coalesce(nullif(btrim(ranked.display_name), ''), 'Full Circle member'),
    ranked.avatar_url,
    ranked.correct_count,
    ranked.question_count,
    ranked.figs_earned,
    ranked.denarii_award,
    ranked.answered_at,
    ranked.placement,
    v_ranking_release,
    v_slide_expiry
  FROM ranked
  ORDER BY ranked.placement;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_streaks(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, current_streak integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    requested.user_id,
    coalesce(streak.current_streak, 0)::integer
  FROM unnest(coalesce(p_user_ids, ARRAY[]::uuid[])) AS requested(user_id)
  LEFT JOIN LATERAL public.get_authoritative_streak(requested.user_id) streak ON true WHERE public.fc_profile_visible(requested.user_id);
$function$;
CREATE OR REPLACE FUNCTION public.get_public_streak_details(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    requested.user_id,
    coalesce(streak.current_streak, 0)::integer,
    coalesce(streak.longest_streak, 0)::integer,
    coalesce(streak.consecutive_inactive, 0)::integer,
    coalesce(streak.cumulative_inactive, 0)::integer
  FROM unnest(coalesce(p_user_ids, ARRAY[]::uuid[])) AS requested(user_id)
  LEFT JOIN LATERAL public.get_authoritative_streak(requested.user_id) streak ON true WHERE public.fc_profile_visible(requested.user_id);
$function$;
CREATE OR REPLACE FUNCTION public.get_fortune_quiz_rankings_by_role(p_quiz_session_id uuid, p_competitor_role text DEFAULT 'cadet'::text)
 RETURNS TABLE(quiz_session_id uuid, quiz_title text, session_date date, user_id uuid, display_name text, avatar_url text, correct_count integer, question_count integer, figs_earned integer, denarii_award integer, answered_at timestamp with time zone, placement integer, ranking_released_at timestamp with time zone, slide_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_session public.quiz_sessions%ROWTYPE;
  v_viewer_role text;
  v_competitor_role text := lower(btrim(coalesce(p_competitor_role, 'cadet')));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT assignment.role::text
  INTO v_viewer_role
  FROM public.role_assignments assignment
  WHERE assignment.user_id = auth.uid()
    AND assignment.status IN ('active', 'approved')
  ORDER BY
    CASE assignment.role::text WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
    assignment.start_date DESC NULLS LAST,
    assignment.created_at DESC
  LIMIT 1;

  IF v_viewer_role NOT IN ('cadet', 'sentry', 'instructor') THEN
    RAISE EXCEPTION 'An active Full Circle role is required.';
  END IF;
  IF v_competitor_role NOT IN ('cadet', 'sentry') THEN
    RAISE EXCEPTION 'Quiz division must be cadet or sentry.';
  END IF;
  IF v_viewer_role = 'cadet' AND v_competitor_role <> 'cadet' THEN
    RAISE EXCEPTION 'Cadets can only view Cadet quiz rankings.' USING ERRCODE = '42501';
  END IF;

  SELECT session.*
  INTO v_session
  FROM public.quiz_sessions session
  WHERE session.id = p_quiz_session_id
    AND session.quiz_type = 'fortune'
    AND statement_timestamp() >= session.live_closes_at;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH scored AS (
    SELECT
      attempt.id AS attempt_id,
      attempt.user_id,
      profile.display_name,
      profile.avatar_url,
      count(question.id)::integer AS question_count,
      count(question.id) FILTER (
        WHERE public.quiz_answer_is_correct(response.answer, question.question_payload)
      )::integer AS correct_count,
      coalesce(attempt.talents_scored, 0)::integer AS figs_earned,
      coalesce((
        SELECT sum(entry.amount)::integer
        FROM public.denarii_ledger_entries entry
        WHERE entry.user_id = attempt.user_id
          AND entry.source_type = 'fortune_quiz_reward'
          AND entry.source_reference = attempt.id::text
      ), 0)::integer AS denarii_award,
      attempt.submitted_at AS answered_at
    FROM public.quiz_attempts attempt
    JOIN public.profiles profile ON profile.id = attempt.user_id
    JOIN LATERAL (
      SELECT assignment.role::text AS role
      FROM public.role_assignments assignment
      WHERE assignment.user_id = attempt.user_id
        AND assignment.status IN ('active', 'approved')
      ORDER BY
        CASE assignment.role::text WHEN 'instructor' THEN 1 WHEN 'sentry' THEN 2 ELSE 3 END,
        assignment.start_date DESC NULLS LAST,
        assignment.created_at DESC
      LIMIT 1
    ) competitor ON competitor.role = v_competitor_role
    JOIN public.generated_questions question
      ON question.quiz_session_id = attempt.quiz_session_id
    LEFT JOIN public.question_responses response
      ON response.quiz_attempt_id = attempt.id
      AND response.question_id = question.id
    WHERE attempt.quiz_session_id = v_session.id AND (public.fc_region_resident_visible(attempt.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(attempt.user_id)))
      AND attempt.status IN ('submitted', 'timed_out')
      AND attempt.submitted_at IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.question_responses answered
        WHERE answered.quiz_attempt_id = attempt.id
      )
    GROUP BY
      attempt.id,
      attempt.user_id,
      profile.display_name,
      profile.avatar_url,
      attempt.talents_scored,
      attempt.submitted_at
  ), ranked AS (
    SELECT
      scored.*,
      row_number() OVER (
        ORDER BY scored.correct_count DESC, scored.figs_earned DESC,
          scored.answered_at ASC, scored.user_id ASC
      )::integer AS placement
    FROM scored
  )
  SELECT
    v_session.id,
    v_session.title,
    v_session.session_date,
    ranked.user_id,
    coalesce(nullif(btrim(ranked.display_name), ''), 'Full Circle member'),
    ranked.avatar_url,
    ranked.correct_count,
    ranked.question_count,
    ranked.figs_earned,
    ranked.denarii_award,
    ranked.answered_at,
    ranked.placement,
    v_session.live_closes_at,
    v_session.live_closes_at + interval '7 days'
  FROM ranked
  ORDER BY ranked.placement;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_quiz_response_board(p_quiz_session_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, competitor_role text, tent_house_id text, answered_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quiz_sessions session WHERE session.id = p_quiz_session_id) THEN
    RAISE EXCEPTION 'Quiz session not found.';
  END IF;

  RETURN QUERY
  WITH active_roles AS (
    SELECT DISTINCT ON (assignment.user_id)
      assignment.user_id,
      assignment.role::text AS role
    FROM public.role_assignments assignment
    WHERE assignment.status IN ('active', 'approved') AND (public.fc_region_resident_visible(assignment.user_id) OR public.is_instructor(auth.uid()))
      AND assignment.role IN ('cadet', 'sentry')
    ORDER BY assignment.user_id,
      CASE assignment.role WHEN 'sentry' THEN 1 ELSE 2 END,
      assignment.created_at DESC
  ),
  active_tents AS (
    SELECT DISTINCT ON (member.user_id)
      member.user_id,
      tent.tent_house_id
    FROM public.tent_members member
    JOIN public.tents tent ON tent.id = member.tent_id
    ORDER BY member.user_id, member.joined_at DESC
  ),
  completed AS (
    SELECT DISTINCT ON (attempt.user_id)
      attempt.user_id,
      attempt.submitted_at
    FROM public.quiz_attempts attempt
    WHERE attempt.quiz_session_id = p_quiz_session_id
      AND attempt.status IN ('submitted', 'timed_out')
      AND attempt.submitted_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.question_responses response
        WHERE response.quiz_attempt_id = attempt.id
      )
    ORDER BY attempt.user_id, attempt.submitted_at DESC
  )
  SELECT
    profile.id,
    COALESCE(NULLIF(btrim(profile.display_name), ''), 'Full Circle member'),
    profile.avatar_url,
    role.role,
    tent.tent_house_id,
    completed.submitted_at
  FROM active_roles role
  JOIN public.profiles profile ON profile.id = role.user_id
  LEFT JOIN active_tents tent ON tent.user_id = role.user_id
  LEFT JOIN completed ON completed.user_id = role.user_id
  ORDER BY tent.tent_house_id NULLS LAST, profile.display_name ASC;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_streakboard_live()
 RETURNS TABLE(id uuid, snapshot_date date, user_id uuid, tent_id uuid, tent_house_id text, volume integer, consistency integer, improvement numeric, current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer, rank integer, profiles jsonb)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH active_cadets AS (
    SELECT DISTINCT ON (ra.user_id) ra.user_id
    FROM public.role_assignments ra
    WHERE (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id)))
      AND ra.role = 'cadet' AND ra.status IN ('active', 'approved')
    ORDER BY ra.user_id, ra.created_at DESC
  ),
  member_tents AS (
    SELECT DISTINCT ON (tm.user_id) tm.user_id, tm.tent_id, t.tent_house_id
    FROM public.tent_members tm
    JOIN public.tents t ON t.id = tm.tent_id
    WHERE tm.role = 'cadet'
    ORDER BY tm.user_id, tm.joined_at DESC NULLS LAST
  ),
  scored AS (
    SELECT
      ac.user_id,
      mt.tent_id,
      mt.tent_house_id,
      COALESCE((
        SELECT count(*)::integer
        FROM public.daily_records dr
        WHERE dr.user_id = ac.user_id AND COALESCE(dr.streak_valid, false)
      ), 0) AS volume,
      COALESCE(st.current_streak, 0)::integer AS current_streak,
      COALESCE(st.longest_streak, 0)::integer AS longest_streak,
      COALESCE(st.consecutive_inactive, 0)::integer AS consecutive_inactive,
      COALESCE(st.cumulative_inactive, 0)::integer AS cumulative_inactive,
      p.display_name,
      p.avatar_url
    FROM active_cadets ac
    JOIN public.profiles p ON p.id = ac.user_id
    LEFT JOIN member_tents mt ON mt.user_id = ac.user_id
    LEFT JOIN LATERAL public.compute_strict_streak(ac.user_id) st ON true
  )
  SELECT
    gen_random_uuid(),
    timezone('Africa/Douala', now())::date,
    scored.user_id,
    scored.tent_id,
    scored.tent_house_id,
    scored.volume,
    scored.longest_streak,
    0::numeric,
    scored.current_streak,
    scored.longest_streak,
    scored.consecutive_inactive,
    scored.cumulative_inactive,
    rank() OVER (
      ORDER BY scored.current_streak DESC, scored.longest_streak DESC, scored.volume DESC, scored.display_name ASC
    )::integer,
    jsonb_build_object('display_name', scored.display_name, 'avatar_url', scored.avatar_url)
  FROM scored
  ORDER BY 13, scored.display_name;
$function$;
CREATE OR REPLACE FUNCTION public.get_streakboard_live_for_role(p_role text)
 RETURNS TABLE(id uuid, snapshot_date date, user_id uuid, role text, tent_id uuid, tent_house_id text, volume integer, consistency integer, improvement numeric, current_streak integer, longest_streak integer, consecutive_inactive integer, cumulative_inactive integer, rank integer, profiles jsonb)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH active_people AS (
    SELECT DISTINCT ON (ra.user_id) ra.user_id, ra.role
    FROM public.role_assignments ra
    WHERE (public.fc_region_resident_visible(ra.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_member_streak(ra.user_id)))
      AND ra.role = p_role
      AND ra.status IN ('active', 'approved')
    ORDER BY ra.user_id, ra.created_at DESC
  ),
  member_tents AS (
    SELECT DISTINCT ON (tm.user_id)
      tm.user_id, tm.tent_id, t.tent_house_id
    FROM public.tent_members tm
    JOIN public.tents t ON t.id = tm.tent_id
    WHERE tm.role = p_role
    ORDER BY tm.user_id, tm.joined_at DESC NULLS LAST
  ),
  scored AS (
    SELECT
      ap.user_id,
      ap.role,
      mt.tent_id,
      mt.tent_house_id,
      COALESCE((SELECT count(*)::integer FROM public.daily_records dr WHERE dr.user_id = ap.user_id AND COALESCE(dr.streak_valid, false)), 0) AS volume,
      COALESCE(st.current_streak, 0)::integer AS current_streak,
      GREATEST(
        COALESCE(st.longest_streak, 0)::integer,
        COALESCE((SELECT count(*)::integer FROM public.daily_records dr WHERE dr.user_id = ap.user_id AND COALESCE(dr.streak_valid, false)), 0)
      ) AS longest_streak,
      COALESCE(st.consecutive_inactive, 0)::integer AS consecutive_inactive,
      COALESCE(st.cumulative_inactive, 0)::integer AS cumulative_inactive,
      p.display_name,
      p.avatar_url
    FROM active_people ap
    JOIN public.profiles p ON p.id = ap.user_id
    LEFT JOIN member_tents mt ON mt.user_id = ap.user_id
    LEFT JOIN LATERAL public.compute_strict_streak(ap.user_id) st ON true
  )
  SELECT
    gen_random_uuid(),
    timezone('Africa/Douala', now())::date,
    scored.user_id,
    scored.role,
    scored.tent_id,
    scored.tent_house_id,
    scored.volume,
    scored.longest_streak,
    0::numeric,
    scored.current_streak,
    scored.longest_streak,
    scored.consecutive_inactive,
    scored.cumulative_inactive,
    rank() OVER (ORDER BY scored.current_streak DESC, scored.longest_streak DESC, scored.volume DESC, scored.display_name ASC)::integer,
    jsonb_build_object('display_name', scored.display_name, 'avatar_url', scored.avatar_url)
  FROM scored
  ORDER BY rank, scored.display_name;
$function$;
CREATE OR REPLACE FUNCTION public.get_tent_leaderboard()
 RETURNS TABLE(tent_id uuid, tent_name text, tent_house_id text, tent_profile_image_url text, sentry_names text[], cadet_count bigint, total_denarii bigint, total_streak bigint, total_figs numeric, combined_score numeric, rank bigint)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH components AS MATERIALIZED (
    SELECT * FROM public.get_member_mark_components()
  ), rows AS (
    SELECT
      tent.id AS tent_id,
      tent.name AS tent_name,
      tent.tent_house_id,
      tent.profile_image_url AS tent_profile_image_url,
      coalesce(
        array_remove(
          array_agg(profile.display_name ORDER BY profile.display_name)
            FILTER (WHERE member.role = 'sentry'),
          NULL
        ),
        ARRAY[]::text[]
      ) AS sentry_names,
      count(component.user_id)::bigint AS cadet_count,
      coalesce(sum(component.wallet_denarii), 0)::bigint AS total_denarii,
      coalesce(sum(component.current_streak), 0)::bigint AS total_streak,
      coalesce(sum(component.total_figs), 0)::numeric AS total_figs,
      coalesce(sum(component.marks), 0)::numeric AS combined_score
    FROM public.tents tent
    LEFT JOIN public.tent_members member ON member.tent_id = tent.id AND (public.fc_region_resident_visible(member.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_camp(tent.camp_id)))
    LEFT JOIN public.profiles profile ON profile.id = member.user_id
    LEFT JOIN components component
      ON component.user_id = member.user_id
     AND component.role = 'cadet'
    WHERE (member.user_id IS NOT NULL OR (public.is_instructor(auth.uid()) AND camp_management.can_view_camp(tent.camp_id)))
    GROUP BY tent.id, tent.name, tent.tent_house_id, tent.profile_image_url
  )
  SELECT
    rows.*,
    rank() OVER (
      ORDER BY rows.combined_score DESC, rows.total_figs DESC, rows.total_streak DESC, rows.tent_name ASC
    )::bigint AS rank
  FROM rows
  ORDER BY rank ASC, rows.tent_name ASC;
$function$;
CREATE OR REPLACE FUNCTION public.get_tent_house_leaderboard()
 RETURNS TABLE(tent_house_id text, tent_house_name text, total_denarii bigint, total_streak bigint, combined_score bigint, cadet_count integer, sentry_names text[], rank integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH house_cadets AS (
    SELECT DISTINCT
      t.tent_house_id,
      tm.user_id
    FROM public.tent_members tm
    JOIN public.tents t ON t.id = tm.tent_id
    WHERE tm.role = 'cadet' AND (public.fc_region_resident_visible(tm.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_camp(t.camp_id)))
  ),
  cadet_metrics AS (
    SELECT
      hc.tent_house_id,
      hc.user_id,
      COALESCE(public.get_user_denarii_total(hc.user_id), 0)::bigint AS total_denarii,
      COALESCE(ss.current_streak, 0)::bigint AS current_streak
    FROM house_cadets hc
    LEFT JOIN LATERAL public.compute_strict_streak(hc.user_id) ss ON true
  ),
  cadet_totals AS (
    SELECT
      cm.tent_house_id,
      COALESCE(SUM(cm.total_denarii), 0)::bigint AS total_denarii,
      COALESCE(SUM(cm.current_streak), 0)::bigint AS total_streak,
      COUNT(DISTINCT cm.user_id)::integer AS cadet_count
    FROM cadet_metrics cm
    GROUP BY cm.tent_house_id
  ),
  sentry_lists AS (
    SELECT
      t.tent_house_id,
      ARRAY_AGG(DISTINCT p.display_name ORDER BY p.display_name) AS sentry_names
    FROM public.tent_members tm
    JOIN public.tents t ON t.id = tm.tent_id
    JOIN public.profiles p ON p.id = tm.user_id
    WHERE tm.role = 'sentry' AND (public.fc_region_resident_visible(tm.user_id) OR (public.is_instructor(auth.uid()) AND camp_management.can_view_camp(t.camp_id)))
    GROUP BY t.tent_house_id
  ),
  standings AS (
    SELECT
      th.id AS tent_house_id,
      th.name AS tent_house_name,
      COALESCE(ct.total_denarii, 0)::bigint AS total_denarii,
      COALESCE(ct.total_streak, 0)::bigint AS total_streak,
      (COALESCE(ct.total_denarii, 0) + COALESCE(ct.total_streak, 0) * 1000)::bigint AS combined_score,
      COALESCE(ct.cadet_count, 0)::integer AS cadet_count,
      COALESCE(sl.sentry_names, ARRAY[]::text[]) AS sentry_names
    FROM public.tent_houses th
    LEFT JOIN cadet_totals ct ON ct.tent_house_id = th.id
    LEFT JOIN sentry_lists sl ON sl.tent_house_id = th.id
    WHERE EXISTS (SELECT 1 FROM public.tents t WHERE t.tent_house_id = th.id
      AND ((public.is_instructor(auth.uid()) AND camp_management.can_view_camp(t.camp_id)) OR EXISTS(SELECT 1 FROM public.tent_members m WHERE m.tent_id=t.id AND public.fc_region_resident_visible(m.user_id))))
  )
  SELECT
    standings.tent_house_id,
    standings.tent_house_name,
    standings.total_denarii,
    standings.total_streak,
    standings.combined_score,
    standings.cadet_count,
    standings.sentry_names,
    RANK() OVER (ORDER BY standings.combined_score DESC, standings.tent_house_name ASC)::integer AS rank
  FROM standings
  ORDER BY combined_score DESC, tent_house_name ASC;
$function$;

CREATE TABLE private.fc_city_board_snapshots(region_id uuid REFERENCES private.fc_regions(id) NOT NULL,board_key text NOT NULL,audience text NOT NULL,subject_id uuid NOT NULL,snapshot_date date NOT NULL,opening_value numeric NOT NULL,opening_rank integer NOT NULL,current_value numeric NOT NULL,current_rank integer NOT NULL,record_value numeric NOT NULL,PRIMARY KEY(region_id,board_key,audience,subject_id,snapshot_date));
ALTER TABLE private.fc_city_board_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_city_board_snapshots FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_city_board_movements(p_audience text)
RETURNS TABLE(board_key text,subject_id uuid,row_data jsonb,current_value numeric,current_rank integer,previous_value numeric,previous_rank integer,movement integer,is_new_record boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE city uuid:=private.fc_active_region(auth.uid()); day date:=timezone('UTC',now())::date;
BEGIN
 IF auth.uid() IS NULL OR city IS NULL OR p_audience NOT IN ('cadet','sentry') THEN RETURN; END IF;
 RETURN QUERY WITH raw AS MATERIALIZED (
 SELECT 'streak'::text k,b.user_id s,to_jsonb(b) j,b.current_streak::numeric score,b.rank::integer pos FROM public.get_fast_streakboard_for_role(p_audience) b
 UNION ALL SELECT 'denarii',b.user_id,to_jsonb(b),b.total_denarii::numeric,b.rank::integer FROM public.get_leaderboard_live_for_role(p_audience) b WHERE p_audience='cadet'
 UNION ALL SELECT 'figs',b.user_id,to_jsonb(b),b.total_score::numeric,b.rank::integer FROM public.get_quiz_scoreboard_for_role(p_audience) b
 UNION ALL SELECT 'rhude',b.user_id,to_jsonb(b),b.rhudes::numeric,b.rank::integer FROM public.get_rhude_board_live() b WHERE b.role=p_audience
 UNION ALL SELECT 'marks',b.user_id,to_jsonb(b),b.marks::numeric,b.rank::integer FROM public.get_marks_board_live() b WHERE b.role=p_audience
 UNION ALL SELECT 'tent',b.tent_id,to_jsonb(b),b.combined_score::numeric,b.rank::integer FROM public.get_tent_leaderboard() b
 ), scoped AS (
  SELECT raw.*,row_number() OVER(PARTITION BY k ORDER BY score DESC,pos,s)::integer rank_city FROM raw
  WHERE k='tent' OR public.fc_region_resident_visible(s)
 ), previous AS (
  SELECT b.*,coalesce(p.current_value,b.score) prior_score,coalesce(p.current_rank,b.rank_city) prior_rank,coalesce(p.record_value,b.score) prior_record
  FROM scoped b LEFT JOIN LATERAL(SELECT h.current_value,h.current_rank,h.record_value FROM private.fc_city_board_snapshots h
   WHERE h.region_id=city AND h.board_key=b.k AND h.audience=p_audience AND h.subject_id=b.s AND h.snapshot_date<day ORDER BY h.snapshot_date DESC LIMIT 1)p ON true
 ), saved AS (
  INSERT INTO private.fc_city_board_snapshots AS snap(region_id,board_key,audience,subject_id,snapshot_date,opening_value,opening_rank,current_value,current_rank,record_value)
  SELECT city,b.k,p_audience,b.s,day,b.prior_score,b.prior_rank,b.score,b.rank_city,greatest(b.prior_record,b.score) FROM previous b
  ON CONFLICT ON CONSTRAINT fc_city_board_snapshots_pkey DO UPDATE SET current_value=excluded.current_value,current_rank=excluded.current_rank,record_value=greatest(snap.record_value,excluded.record_value)
  RETURNING snap.board_key,snap.subject_id,snap.opening_value,snap.opening_rank,snap.record_value
 )
 SELECT b.k,b.s,b.j||jsonb_build_object('rank',b.rank_city),b.score,b.rank_city,sv.opening_value,sv.opening_rank,
 CASE WHEN b.score>sv.opening_value THEN 1 WHEN b.score<sv.opening_value THEN -1 WHEN b.rank_city<sv.opening_rank THEN 1 WHEN b.rank_city>sv.opening_rank THEN -1 ELSE 0 END,
 b.score>b.prior_record FROM previous b JOIN saved sv ON sv.board_key=b.k AND sv.subject_id=b.s ORDER BY b.k,b.rank_city;
END $$;
REVOKE ALL ON FUNCTION private.fc_city_board_movements(text) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.get_competitive_board_movements(p_audience text)
 RETURNS TABLE(board_key text, subject_id uuid, row_data jsonb, current_value numeric, current_rank integer, previous_value numeric, previous_rank integer, movement integer, is_new_record boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_live record;
  v_snapshot_audience text;
  v_detected_movement integer;
  v_latched_movement integer;
  v_latched_record boolean;
  v_today date := timezone('Africa/Douala', now())::date;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_instructor(auth.uid()) THEN RETURN QUERY SELECT * FROM private.fc_city_board_movements(p_audience); RETURN; END IF;
  FOR v_live IN
    SELECT result.*
    FROM public.compute_competitive_board_movements_live(p_audience) result
    ORDER BY result.board_key, result.current_rank, result.subject_id
  LOOP
    v_latched_movement := NULL;
    v_latched_record := false;
    v_snapshot_audience := CASE
      WHEN v_live.board_key = 'tent' THEN 'all'
      ELSE p_audience
    END;
    v_detected_movement := CASE
      WHEN v_live.current_value > v_live.previous_value THEN 1
      WHEN v_live.current_value < v_live.previous_value THEN -1
      WHEN v_live.current_rank < v_live.previous_rank THEN 1
      WHEN v_live.current_rank > v_live.previous_rank THEN -1
      ELSE 0
    END;

    IF v_live.board_key IN ('marks', 'tent') THEN
      UPDATE public.normalized_economy_board_daily_snapshots snapshot
      SET current_value = v_live.current_value,
          current_rank = v_live.current_rank,
          record_value = greatest(snapshot.record_value, v_live.current_value),
          day_movement = CASE
            WHEN v_detected_movement <> 0 THEN v_detected_movement
            ELSE snapshot.day_movement
          END,
          day_record = snapshot.day_record OR coalesce(v_live.is_new_record, false),
          updated_at = now()
      WHERE snapshot.formula_version = 'phase1b-v2'
        AND snapshot.board_key = v_live.board_key
        AND snapshot.audience = v_snapshot_audience
        AND snapshot.subject_id = v_live.subject_id
        AND snapshot.snapshot_date = v_today
      RETURNING snapshot.day_movement, snapshot.day_record
      INTO v_latched_movement, v_latched_record;

      IF NOT FOUND THEN
        INSERT INTO public.normalized_economy_board_daily_snapshots (
          formula_version,
          board_key,
          audience,
          subject_id,
          snapshot_date,
          opening_value,
          opening_rank,
          current_value,
          current_rank,
          record_value,
          day_movement,
          day_record,
          updated_at
        )
        VALUES (
          'phase1b-v2',
          v_live.board_key,
          v_snapshot_audience,
          v_live.subject_id,
          v_today,
          v_live.previous_value,
          v_live.previous_rank,
          v_live.current_value,
          v_live.current_rank,
          greatest(v_live.current_value, v_live.previous_value),
          v_detected_movement,
          coalesce(v_live.is_new_record, false),
          now()
        )
        ON CONFLICT (
          formula_version,
          board_key,
          audience,
          subject_id,
          snapshot_date
        ) DO UPDATE
          SET current_value = EXCLUDED.current_value,
              current_rank = EXCLUDED.current_rank,
              record_value = greatest(
                public.normalized_economy_board_daily_snapshots.record_value,
                EXCLUDED.current_value
              ),
              day_movement = CASE
                WHEN EXCLUDED.day_movement <> 0 THEN EXCLUDED.day_movement
                ELSE public.normalized_economy_board_daily_snapshots.day_movement
              END,
              day_record = public.normalized_economy_board_daily_snapshots.day_record
                OR EXCLUDED.day_record,
              updated_at = now()
        RETURNING
          normalized_economy_board_daily_snapshots.day_movement,
          normalized_economy_board_daily_snapshots.day_record
        INTO v_latched_movement, v_latched_record;
      END IF;
    ELSE
      UPDATE public.challenge_board_daily_snapshots snapshot
      SET current_value = v_live.current_value,
          current_rank = v_live.current_rank,
          record_value = greatest(snapshot.record_value, v_live.current_value),
          day_movement = CASE
            WHEN v_detected_movement <> 0 THEN v_detected_movement
            ELSE snapshot.day_movement
          END,
          day_record = snapshot.day_record OR coalesce(v_live.is_new_record, false),
          updated_at = now()
      WHERE snapshot.board_key = v_live.board_key
        AND snapshot.audience = v_snapshot_audience
        AND snapshot.subject_id = v_live.subject_id
        AND snapshot.snapshot_date = v_today
      RETURNING snapshot.day_movement, snapshot.day_record
      INTO v_latched_movement, v_latched_record;

      IF NOT FOUND THEN
        INSERT INTO public.challenge_board_daily_snapshots (
          board_key,
          audience,
          subject_id,
          snapshot_date,
          opening_value,
          opening_rank,
          current_value,
          current_rank,
          record_value,
          day_movement,
          day_record,
          updated_at
        )
        VALUES (
          v_live.board_key,
          v_snapshot_audience,
          v_live.subject_id,
          v_today,
          v_live.previous_value,
          v_live.previous_rank,
          v_live.current_value,
          v_live.current_rank,
          greatest(v_live.current_value, v_live.previous_value),
          v_detected_movement,
          coalesce(v_live.is_new_record, false),
          now()
        )
        ON CONFLICT ON CONSTRAINT challenge_board_daily_snapshots_pkey DO UPDATE
          SET current_value = EXCLUDED.current_value,
              current_rank = EXCLUDED.current_rank,
              record_value = greatest(
                public.challenge_board_daily_snapshots.record_value,
                EXCLUDED.current_value
              ),
              day_movement = CASE
                WHEN EXCLUDED.day_movement <> 0 THEN EXCLUDED.day_movement
                ELSE public.challenge_board_daily_snapshots.day_movement
              END,
              day_record = public.challenge_board_daily_snapshots.day_record
                OR EXCLUDED.day_record,
              updated_at = now()
        RETURNING
          challenge_board_daily_snapshots.day_movement,
          challenge_board_daily_snapshots.day_record
        INTO v_latched_movement, v_latched_record;
      END IF;
    END IF;

    board_key := v_live.board_key;
    subject_id := v_live.subject_id;
    row_data := v_live.row_data;
    current_value := v_live.current_value;
    current_rank := v_live.current_rank;
    previous_value := v_live.previous_value;
    previous_rank := v_live.previous_rank;
    movement := coalesce(
      nullif(v_latched_movement, 0),
      nullif(v_detected_movement, 0),
      0
    );
    is_new_record := coalesce(v_live.is_new_record, false)
      OR coalesce(v_latched_record, false);
    RETURN NEXT;
  END LOOP;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.compute_competitive_board_movements_live(text),public.compute_competitive_board_movements_pre_economy_v1(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.compute_competitive_board_movements_live(text),public.compute_competitive_board_movements_pre_economy_v1(text) TO service_role;
CREATE POLICY fc_city_weekly_snapshot_read ON public.leaderboard_weekly_snapshots AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_resident_visible(user_id) OR public.is_instructor(auth.uid()));
CREATE POLICY fc_city_streak_snapshot_read ON public.streakboard_snapshots AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_region_resident_visible(user_id) OR public.is_instructor(auth.uid()));
CREATE OR REPLACE FUNCTION public.get_sentry_leadership_board(p_period text DEFAULT 'day'::text)
 RETURNS TABLE(user_id uuid, display_name text, command_score numeric, rite_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare today date:=timezone('Africa/Douala',now())::date; first_day date; viewer_camp bigint;
begin
  if auth.uid() is null then raise exception 'Sign in to view leadership boards.'; end if;
  select t.camp_id into viewer_camp from public.tents t where t.sentry_id=auth.uid() or exists(select 1 from public.tent_members m where m.tent_id=t.id and m.user_id=auth.uid()) limit 1;
  if viewer_camp is null and public.is_instructor(auth.uid()) then viewer_camp:=1; end if;
  if private.fc_active_region(auth.uid()) is null and not public.is_instructor(auth.uid()) then return; end if;
  first_day:=case p_period when 'day' then today when 'week' then today-((extract(dow from today)::integer+1)%7) when 'month' then date_trunc('month',today)::date when 'year' then date_trunc('year',today)::date else null end;
  if first_day is null then raise exception 'Invalid leadership period.'; end if;
  return query with leaders as (select distinct t.sentry_id as sid from public.tents t where (public.fc_region_resident_visible(t.sentry_id) OR (public.is_instructor(auth.uid()) AND t.camp_id=viewer_camp)) and t.sentry_id is not null), activity as (select h.sentry_id,count(distinct (h.cadet_id,d.day))::numeric/(today-first_day+1) as score from private.leadership_memberships h cross join lateral generate_series(greatest(h.started_on,first_day),least(coalesce(h.ended_on-1,today),today),'1 day'::interval) d(day) where (public.fc_region_resident_visible(h.sentry_id) OR (public.is_instructor(auth.uid()) AND h.camp_id=viewer_camp)) and public.streak_requirement_met(h.cadet_id,d.day::date) group by h.sentry_id), rites as (select r.sentry_id,count(*) as total from private.rite_developments r group by r.sentry_id)
  select p.id,p.display_name,round(coalesce(a.score,0),2),coalesce(r.total,0) from leaders l join public.profiles p on p.id=l.sid left join activity a on a.sentry_id=l.sid left join rites r on r.sentry_id=l.sid order by coalesce(a.score,0) desc,p.id;
end; $function$;


-- Release gate: secure legacy direct-link endpoints and preserve reserved administrative matches.
CREATE OR REPLACE FUNCTION private.fc_room_visible_for(p_viewer uuid,p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(p_viewer IS NOT NULL AND EXISTS(SELECT 1 FROM public.arena_rooms r WHERE r.id=p_id AND (
   private.fc_active_region(p_viewer)=coalesce(r.region_id,private.fc_home_region(r.creator_id))
   OR (r.creator_id=p_viewer AND r.play_mode='machine')
   OR EXISTS(SELECT 1 FROM public.arena_scheduled_matches s WHERE s.room_id=r.id AND (p_viewer=ANY(s.player_ids) OR p_viewer=s.scheduled_by OR public.is_instructor(p_viewer)))
 )),false)
$$;
REVOKE ALL ON FUNCTION private.fc_room_visible_for(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.fc_room_visible(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT private.fc_room_visible_for(auth.uid(),p_id) $$;
CREATE OR REPLACE FUNCTION public.get_public_arena_room(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_room public.arena_rooms%ROWTYPE; v_schedule public.arena_scheduled_matches%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.fc_room_visible(p_room_id) THEN RETURN NULL; END IF;

  SELECT * INTO v_room FROM public.arena_rooms WHERE id = p_room_id
    AND status IN ('waiting', 'playing') AND completed_at IS NULL
    AND (status <> 'waiting' OR coalesce(expires_at, created_at + interval '15 minutes') > now())
    AND (status <> 'playing' OR (started_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.arena_participants participant
      WHERE participant.room_id = p_room_id AND participant.forfeited_at IS NULL
        AND participant.finished_at IS NULL
        AND coalesce(participant.last_active_at, participant.joined_at, started_at) > now() - interval '3 minutes'
    )));
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_schedule FROM public.arena_scheduled_matches WHERE room_id = p_room_id;
  RETURN jsonb_build_object(
    'id', v_room.id, 'room_name', v_room.room_name, 'status', v_room.status,
    'game_type', CASE WHEN v_room.room_name ILIKE '%[arena:ludo]%' THEN 'ludo' ELSE 'standard' END,
    'play_mode', v_room.play_mode, 'max_players', v_room.max_players,
    'started_at', v_room.started_at, 'created_at', v_room.created_at,
    'starts_at', v_schedule.starts_at, 'scheduled', v_schedule.room_id IS NOT NULL,
    'participants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'display_name', profile.display_name,
        'avatar_url', profile.avatar_url, 'score', p.score, 'joined_at', p.joined_at)
        ORDER BY p.joined_at)
      FROM public.arena_participants p JOIN public.profiles profile ON profile.id = p.user_id
      WHERE p.room_id = p_room_id AND p.forfeited_at IS NULL
    ), '[]'::jsonb),
    'selected_players', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user_id', profile.id, 'display_name', profile.display_name,
        'avatar_url', profile.avatar_url) ORDER BY chosen.ordinal)
      FROM unnest(v_schedule.player_ids) WITH ORDINALITY AS chosen(id, ordinal)
      JOIN public.profiles profile ON profile.id = chosen.id
    ), '[]'::jsonb),
    'witness_count',
      (SELECT count(*) FROM public.arena_viewers WHERE room_id = p_room_id AND last_seen_at > now() - interval '2 minutes')
      + (SELECT count(*) FROM public.arena_guest_witnesses WHERE room_id = p_room_id AND last_seen_at > now() - interval '2 minutes')
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_arena_chat(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.fc_room_visible(p_room_id) THEN RETURN '[]'::jsonb; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.arena_rooms WHERE id = p_room_id
    AND status IN ('waiting', 'playing') AND completed_at IS NULL
    AND (status <> 'waiting' OR coalesce(expires_at, created_at + interval '15 minutes') > now())
    AND (status <> 'playing' OR (started_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.arena_participants participant
      WHERE participant.room_id = p_room_id AND participant.forfeited_at IS NULL
        AND participant.finished_at IS NULL
        AND coalesce(participant.last_active_at, participant.joined_at, arena_rooms.started_at) > now() - interval '3 minutes'
    )))) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(message ORDER BY created_at)
    FROM (
      SELECT jsonb_build_object('id', member.id, 'room_id', member.room_id,
        'sender_id', member.sender_id, 'body', member.body, 'created_at', member.created_at,
        'sender', jsonb_build_object('id', profile.id, 'display_name', profile.display_name,
          'avatar_url', profile.avatar_url)) AS message, member.created_at
      FROM public.arena_room_messages member JOIN public.profiles profile ON profile.id = member.sender_id
      WHERE member.room_id = p_room_id
      UNION ALL
      SELECT jsonb_build_object('id', guest.id, 'room_id', guest.room_id,
        'sender_id', NULL, 'body', guest.body, 'created_at', guest.created_at,
        'sender', jsonb_build_object('id', NULL, 'display_name', 'Guest witness', 'avatar_url', NULL)), guest.created_at
      FROM public.arena_guest_messages guest WHERE guest.room_id = p_room_id
      ORDER BY created_at DESC LIMIT 80
    ) recent), '[]'::jsonb);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_arena_successor(p_room_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_current uuid := p_room_id; v_next uuid; v_steps integer := 0;
begin
  IF auth.uid() IS NOT NULL AND NOT public.fc_room_visible(p_room_id) THEN RETURN NULL; END IF;

 loop
  select room.restarted_as_room_id into v_next
  from public.arena_rooms room
  where room.id = v_current
    and room.restarted_as_room_id is not null
    and (
      (room.status='completed' and room.completion_reason in ('round','draw','forfeit'))
      or (room.status='cancelled' and room.completion_reason='cancelled')
    );
  if v_next is null or v_steps >= 32 then exit; end if;
  v_current := v_next;
  v_steps := v_steps + 1;
 end loop;
 return case when v_current=p_room_id then null else v_current end;
end $function$
;
CREATE OR REPLACE FUNCTION public.watch_public_arena_room(p_room_id uuid, p_guest_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.fc_room_visible(p_room_id) THEN RETURN false; END IF;

  IF char_length(btrim(coalesce(p_guest_key, ''))) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'A guest session is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.arena_rooms room
    WHERE room.id = p_room_id
      AND room.status IN ('waiting', 'playing')
      AND room.completed_at IS NULL
      AND (room.status <> 'waiting'
        OR coalesce(room.expires_at, room.created_at + interval '15 minutes') > now())
      AND (room.status <> 'playing'
        OR (room.started_at IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.arena_participants participant
          WHERE participant.room_id = p_room_id
            AND participant.forfeited_at IS NULL
            AND participant.finished_at IS NULL
            AND coalesce(participant.last_active_at, participant.joined_at, room.started_at)
                > now() - interval '3 minutes'
        )))
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.arena_guest_witnesses(room_id, guest_key_hash, last_seen_at)
  VALUES (p_room_id, md5(p_guest_key), now())
  ON CONFLICT (room_id, guest_key_hash)
  DO UPDATE SET last_seen_at = now();
  RETURN true;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_arena_final_scorecard(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN result IS NULL THEN NULL ELSE result
    || jsonb_build_object('players', journey_private.add_journey_scores(p_room_id, result->'players'))
    || CASE WHEN result->>'room_name' ILIKE '%[arena:journey]%'
      THEN jsonb_build_object('game_type', 'journey',
        'finish_reason', case
          when game.state->'game'->>'closedByClock'='true' then 'time limit'
          when exists(select 1 from jsonb_array_elements(game.state->'game'->'players') p where p->>'status'='FINISHED') then 'marathon'
          when r.completion_reason='forfeit' or
               (exists(select 1 from jsonb_array_elements(game.state->'game'->'players') p where p ? 'forfeitedPoints') and
                (select count(*) from jsonb_array_elements(game.state->'game'->'players') p where not p ? 'forfeitedPoints')<=1) then 'forfeiture'
          when game.state->'game'->>'pointsRemaining'='0' then 'pooling' end,
        'original_scores', (select jsonb_object_agg(p->>'id',
          case when p ? 'forfeitedPoints' then (p->>'forfeitedPoints')::integer
               when p->>'id'=game.state->'game'->>'winnerId' then greatest(0,(p->>'score')::integer -
                 (select coalesce(sum((other->>'forfeitedPoints')::integer),0) from jsonb_array_elements(game.state->'game'->'players') other))
               else (p->>'score')::integer end)
          from jsonb_array_elements(game.state->'game'->'players') p where p ? 'score'),
        'forfeited_ids', array(select p.user_id from public.arena_participants p where p.room_id=p_room_id and p.forfeited_at is not null)) ELSE '{}'::jsonb END
    || CASE WHEN result->>'room_name' ILIKE '%[arena:journey]%'
      AND game.state->'game'->>'winnerId' IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.arena_match_series_rounds round WHERE round.room_id = p_room_id)
      THEN jsonb_build_object('winner_id', game.state->'game'->>'winnerId')
      ELSE '{}'::jsonb END END
  FROM (SELECT journey_private.get_public_arena_final_scorecard(p_room_id) result) data
  LEFT JOIN public.arena_journey_games game ON game.room_id = p_room_id
  left join public.arena_rooms r on r.id=p_room_id WHERE auth.uid() IS NULL OR public.fc_room_visible(p_room_id);
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_arena_journey_matchup(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT journey_private.add_journey_scores(p_room_id,journey_private.get_public_arena_journey_matchup(p_room_id)) WHERE auth.uid() IS NULL OR public.fc_room_visible(p_room_id);
$function$
;
CREATE OR REPLACE FUNCTION public.get_arena_chat_game_calls(p_source_room_id uuid)
 RETURNS TABLE(id uuid, source_room_id uuid, target_room_id uuid, creator_id uuid, creator_name text, creator_avatar_url text, challenged_user_id uuid, challenged_user_name text, challenged_user_avatar_url text, challenge_status text, source_play_mode text, game_type text, room_name text, stake_amount integer, max_players integer, participant_count integer, participant_ids uuid[], room_status text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.fc_room_visible(p_source_room_id) THEN RETURN; END IF;

  IF auth.uid() IS NULL OR NOT (
    EXISTS (
      SELECT 1
      FROM public.arena_chat_game_calls game_call
      WHERE game_call.source_room_id = p_source_room_id
        AND auth.uid() IN (game_call.creator_id, game_call.challenged_user_id)
    )
    OR
    EXISTS (
      SELECT 1
      FROM public.arena_participants participant
      WHERE participant.room_id = p_source_room_id
        AND participant.user_id = auth.uid()
        AND participant.forfeited_at IS NULL
    )
    OR EXISTS (
      SELECT 1
      FROM public.arena_viewers viewer
      WHERE viewer.room_id = p_source_room_id
        AND viewer.user_id = auth.uid()
        AND viewer.last_seen_at >= now() - interval '2 minutes'
    )
  ) THEN
    RAISE EXCEPTION 'Only players and current viewers can read this Arena chat.';
  END IF;

  RETURN QUERY
  SELECT
    game_call.id,
    game_call.source_room_id,
    game_call.target_room_id,
    game_call.creator_id,
    coalesce(creator.display_name, 'Arena player')::text,
    creator.avatar_url,
    game_call.challenged_user_id,
    challenged.display_name,
    challenged.avatar_url,
    game_call.response_status,
    source.play_mode,
    game_call.game_type,
    target.room_name,
    target.stake_amount,
    target.max_players,
    count(participant.user_id)::integer,
    coalesce(
      array_agg(participant.user_id ORDER BY participant.joined_at)
        FILTER (WHERE participant.user_id IS NOT NULL),
      '{}'::uuid[]
    ),
    target.status,
    target.expires_at,
    game_call.created_at,
    game_call.updated_at
  FROM public.arena_chat_game_calls game_call
  JOIN public.arena_rooms source ON source.id = game_call.source_room_id
  JOIN public.arena_rooms target ON target.id = game_call.target_room_id
  LEFT JOIN public.profiles creator ON creator.id = game_call.creator_id
  LEFT JOIN public.profiles challenged ON challenged.id = game_call.challenged_user_id
  LEFT JOIN public.arena_participants participant
    ON participant.room_id = target.id
    AND participant.forfeited_at IS NULL
  WHERE game_call.source_room_id = p_source_room_id
    AND game_call.created_at >= now() - interval '6 hours'
  GROUP BY game_call.id, creator.display_name, creator.avatar_url,
    challenged.display_name, challenged.avatar_url,
    source.id, source.play_mode,
    target.id, target.room_name, target.stake_amount, target.max_players,
    target.status, target.expires_at
  ORDER BY game_call.created_at ASC
  LIMIT 20;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_arena_live_trivia_state(p_room_id uuid)
 RETURNS TABLE(room_id uuid, question_index integer, actor_kind text, player_id uuid, actor_name text, actor_avatar_url text, phase text, question jsonb, selected_answer text, is_correct boolean, opened_at timestamp with time zone, answered_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.fc_room_visible(p_room_id) THEN RETURN; END IF;

  IF auth.uid() IS NULL OR NOT (
    EXISTS (
      SELECT 1
      FROM public.arena_participants participant
      JOIN public.arena_rooms room ON room.id = participant.room_id
      WHERE participant.room_id = p_room_id
        AND participant.user_id = auth.uid()
        AND room.status = 'playing'
        AND room.completed_at IS NULL
    )
    OR EXISTS (
      SELECT 1
      FROM public.arena_viewers viewer
      JOIN public.arena_rooms room ON room.id = viewer.room_id
      WHERE viewer.room_id = p_room_id
        AND viewer.user_id = auth.uid()
        AND room.status = 'playing'
        AND room.completed_at IS NULL
    )
    OR (
      EXISTS (
        SELECT 1
        FROM public.role_assignments assignment
        WHERE assignment.user_id = auth.uid()
          AND assignment.role = 'instructor'
          AND assignment.status IN ('active', 'approved')
      )
      AND EXISTS (
        SELECT 1
        FROM public.arena_rooms room
        WHERE room.id = p_room_id
          AND room.status = 'playing'
          AND room.completed_at IS NULL
      )
    )
  ) THEN
    RAISE EXCEPTION 'Only players and admitted witnesses can read this Arena turn.';
  END IF;

  RETURN QUERY
  SELECT live.room_id,
    live.question_index,
    live.actor_kind,
    live.player_id,
    CASE
      WHEN live.actor_kind = 'machine' THEN 'The Scribe'
      ELSE COALESCE(profile.display_name, 'Arena player')
    END,
    CASE WHEN live.actor_kind = 'machine' THEN NULL::text ELSE profile.avatar_url END,
    live.phase,
    COALESCE(public.sanitise_arena_questions(room.question_set) -> live.question_index, '{}'::jsonb),
    live.selected_answer,
    live.is_correct,
    live.opened_at,
    live.answered_at,
    live.updated_at
  FROM public.arena_live_trivia_states live
  JOIN public.arena_rooms room ON room.id = live.room_id
  LEFT JOIN public.profiles profile ON profile.id = live.player_id
  WHERE live.room_id = p_room_id
    AND room.status = 'playing'
    AND room.completed_at IS NULL;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_arena_trivia_feed(p_room_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, question_index integer, submitted_answer text, is_correct boolean, figs_earned integer, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.fc_room_visible(p_room_id) THEN RETURN; END IF;

  IF auth.uid() IS NULL OR NOT (
    EXISTS (
      SELECT 1 FROM public.arena_participants participant
      WHERE participant.room_id = p_room_id
        AND participant.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.arena_viewers viewer
      WHERE viewer.room_id = p_room_id
        AND viewer.user_id = auth.uid()
        AND viewer.last_seen_at >= now() - interval '2 minutes'
    )
  ) THEN
    RAISE EXCEPTION 'Only players and current viewers can watch this Arena feed.';
  END IF;

  RETURN QUERY
  SELECT feed.user_id, feed.display_name, feed.avatar_url,
    feed.question_index, feed.submitted_answer, feed.is_correct,
    feed.figs_earned, feed.created_at
  FROM (
    SELECT response.user_id, profile.display_name, profile.avatar_url,
      response.question_index, response.submitted_answer, response.is_correct,
      response.figs_earned, response.created_at
    FROM public.arena_trivia_responses response
    JOIN public.profiles profile ON profile.id = response.user_id
    WHERE response.room_id = p_room_id

    UNION ALL

    SELECT '00000000-0000-0000-0000-000000000000'::uuid, 'The Scribe'::text, NULL::text,
      machine.question_index, machine.submitted_answer, machine.is_correct,
      machine.figs_earned, machine.created_at
    FROM public.arena_machine_trivia_responses machine
    WHERE machine.room_id = p_room_id
  ) feed
  ORDER BY feed.created_at DESC
  LIMIT 160;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_arena_guest_witness_counts(p_room_ids uuid[])
 RETURNS TABLE(room_id uuid, guest_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to see the Arena lobby.'; END IF;
  IF coalesce(array_length(p_room_ids, 1), 0) > 50 THEN RAISE EXCEPTION 'Too many rooms requested.'; END IF;
  RETURN QUERY
  SELECT guest.room_id, count(*)
  FROM public.arena_guest_witnesses guest
  JOIN public.arena_rooms room ON room.id = guest.room_id
  WHERE guest.room_id = ANY(p_room_ids) AND public.fc_room_visible(guest.room_id)
    AND guest.last_seen_at > now() - interval '2 minutes'
    AND room.status IN ('waiting', 'playing') AND room.completed_at IS NULL
  GROUP BY guest.room_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.join_arena_room(p_room_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_room public.arena_rooms%ROWTYPE;
  v_balance bigint;
  v_count integer;
  v_joiner_name text;
  v_participant record;
BEGIN
  IF NOT public.fc_room_visible(p_room_id) THEN RAISE EXCEPTION 'This room is outside your active community.'; END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'You can only join arena rooms as yourself.';
  END IF;

  PERFORM public.expire_stale_arena_rooms();

  SELECT * INTO v_room
  FROM public.arena_rooms
  WHERE id = p_room_id AND status = 'waiting'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found or not accepting players.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.arena_participants
    WHERE room_id = p_room_id AND user_id = p_user_id
  ) THEN
    UPDATE public.arena_room_invites
    SET status = 'accepted', responded_at = now()
    WHERE room_id = p_room_id AND invitee_id = p_user_id AND status = 'pending';
    RETURN;
  END IF;

  SELECT count(*) INTO v_count FROM public.arena_participants WHERE room_id = p_room_id;
  IF v_count >= v_room.max_players THEN
    RAISE EXCEPTION 'Room is full.';
  END IF;

  SELECT public.get_user_denarii_total(p_user_id) INTO v_balance;
  IF v_balance < v_room.stake_amount THEN
    RAISE EXCEPTION 'Insufficient denarii for stake. You need % but have %.', v_room.stake_amount, v_balance;
  END IF;

  INSERT INTO public.arena_participants (room_id, user_id, stake_paid)
  VALUES (p_room_id, p_user_id, true);

  IF v_count = 1 THEN
    UPDATE public.arena_rooms
    SET expires_at = now() + interval '10 minutes'
    WHERE id = p_room_id AND status = 'waiting';
  END IF;

  INSERT INTO public.denarii_ledger_entries (user_id, amount, source_type, source_reference, description)
  VALUES (p_user_id, -v_room.stake_amount, 'arena_stake', p_room_id::text, 'Arena stake for room ' || v_room.room_name);

  UPDATE public.arena_room_invites
  SET status = 'accepted', responded_at = now()
  WHERE room_id = p_room_id AND invitee_id = p_user_id AND status = 'pending';

  SELECT display_name INTO v_joiner_name FROM public.profiles WHERE id = p_user_id;

  FOR v_participant IN
    SELECT user_id FROM public.arena_participants
    WHERE room_id = p_room_id AND user_id <> p_user_id
  LOOP
    PERFORM public.notify_user(
      v_participant.user_id,
      p_user_id,
      'arena',
      'Arena player joined',
      COALESCE(v_joiner_name, 'A player') || ' joined "' || v_room.room_name || '". Launch within 10 minutes.',
      'arena',
      jsonb_build_object('room_id', p_room_id, 'joined_user_id', p_user_id)
    );
  END LOOP;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.watch_arena_room(p_room_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_status text;
  v_started_at timestamptz;
  v_completed_at timestamptz;
  v_intertent boolean;
BEGIN
  IF NOT public.fc_room_visible(p_room_id) THEN RAISE EXCEPTION 'This room is outside your active community.'; END IF;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in before witnessing an Arena match.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM private.intertent_fixtures WHERE room_id=p_room_id
  ) INTO v_intertent;

  -- Spectators read room status but never alter the room; do not acquire
  -- the row lock used by active players and turn commands.
  SELECT room.status,room.started_at,room.completed_at
  INTO v_status,v_started_at,v_completed_at
  FROM public.arena_rooms room WHERE room.id=p_room_id;

  IF NOT FOUND OR v_status NOT IN ('waiting','playing')
     OR v_completed_at IS NOT NULL
     OR (v_status='playing' AND v_started_at IS NULL) THEN
    RAISE EXCEPTION 'This Arena match has ended and cannot be witnessed.';
  END IF;

  -- Even a selected competitor who opens a witness link enters as a player.
  -- The join function takes the proper lock and controls admission.
  IF v_intertent AND v_status IN ('waiting','playing')
     AND EXISTS(
       SELECT 1 FROM public.arena_scheduled_matches s
       WHERE s.room_id=p_room_id AND v_user_id=ANY(s.player_ids)
     ) THEN
    RETURN public.join_instructor_arena_match(p_room_id);
  END IF;

  IF EXISTS(
    SELECT 1 FROM public.arena_participants a
    WHERE a.room_id=p_room_id AND a.user_id=v_user_id
  ) THEN
    RAISE EXCEPTION 'You are already playing in this Arena match.';
  END IF;

  DELETE FROM public.arena_viewers
  WHERE user_id=v_user_id AND room_id<>p_room_id;

  -- Verify eligibility again at insertion time without locking game rows.
  INSERT INTO public.arena_viewers(room_id,user_id)
  SELECT p_room_id,v_user_id
  FROM public.arena_rooms room
  WHERE room.id=p_room_id
    AND room.status IN ('waiting','playing')
    AND room.completed_at IS NULL
    AND (room.status='waiting' OR room.started_at IS NOT NULL)
  ON CONFLICT(room_id,user_id) DO UPDATE SET last_seen_at=now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Arena match has ended and cannot be witnessed.';
  END IF;
  RETURN true;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.post_public_arena_comment(p_room_id uuid, p_guest_key text, p_body text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_hash text; v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.fc_room_visible(p_room_id) THEN RAISE EXCEPTION 'Sign in and select this city to comment.'; END IF;

  IF char_length(btrim(coalesce(p_guest_key, ''))) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'A guest session is required.';
  END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Write a message of at most 500 characters.';
  END IF;
  IF public.get_public_arena_room(p_room_id) IS NULL THEN
    RAISE EXCEPTION 'This Arena room is no longer live.';
  END IF;
  v_hash := md5(p_guest_key);
  IF EXISTS (SELECT 1 FROM public.arena_guest_messages
             WHERE room_id = p_room_id AND guest_key_hash = v_hash
               AND created_at > now() - interval '8 seconds') THEN
    RAISE EXCEPTION 'Wait a moment before commenting again.';
  END IF;
  IF (SELECT count(*) FROM public.arena_guest_messages
      WHERE room_id = p_room_id AND guest_key_hash = v_hash
        AND created_at > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'The guest message limit has been reached for now.';
  END IF;
  INSERT INTO public.arena_guest_messages(room_id, guest_key_hash, body)
  VALUES (p_room_id, v_hash, btrim(p_body)) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.toggle_public_scripture_insight_reaction(p_insight_id uuid, p_guest_key text, p_reaction_type text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_guest_hash text;
BEGIN
  IF NOT public.fc_insight_visible(p_insight_id) THEN RAISE EXCEPTION 'This insight is outside your active community.'; END IF;
 IF NOT public.has_current_subscription_access(auth.uid()) THEN RAISE EXCEPTION 'This feature requires a subscription.' USING ERRCODE = '42501'; END IF;
  IF char_length(btrim(coalesce(p_guest_key, ''))) < 8
     OR char_length(btrim(coalesce(p_guest_key, ''))) > 200 THEN
    RAISE EXCEPTION 'A valid guest session is required.';
  END IF;
  IF p_reaction_type NOT IN ('heart', 'lightbulb') THEN
    RAISE EXCEPTION 'Unsupported insight reaction.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.scripture_verse_insights insight WHERE insight.id = p_insight_id) THEN
    RAISE EXCEPTION 'Insight not found.';
  END IF;

  v_guest_hash := md5(btrim(p_guest_key));

  DELETE FROM public.public_scripture_insight_reactions reaction
  WHERE reaction.insight_id = p_insight_id
    AND reaction.guest_key_hash = v_guest_hash
    AND reaction.reaction_type = p_reaction_type;

  IF FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.public_scripture_insight_reactions(insight_id, guest_key_hash, reaction_type)
  VALUES (p_insight_id, v_guest_hash, p_reaction_type)
  ON CONFLICT (insight_id, guest_key_hash, reaction_type) DO NOTHING;

  RETURN true;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.set_daily_quote_reaction(p_quote_user_id uuid, p_quote_record_date date, p_reactor_user_id uuid, p_reaction_type text, p_reacted boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_changed integer := 0;
  v_reactor_name text;
BEGIN
  IF NOT public.fc_region_resident_visible(p_quote_user_id) THEN RAISE EXCEPTION 'This quote is outside your active community.'; END IF;

  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_reactor_user_id THEN
    RAISE EXCEPTION 'You can only change your own reaction.';
  END IF;
  IF p_reaction_type NOT IN ('amen', 'spark', 'thoughtful') THEN
    RAISE EXCEPTION 'Unsupported reaction type.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.daily_records record
    WHERE record.user_id = p_quote_user_id
      AND record.record_date = p_quote_record_date
      AND nullif(btrim(coalesce(record.daily_quote, '')), '') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Quote not found.';
  END IF;

  IF coalesce(p_reacted, false) THEN
    INSERT INTO public.daily_quote_reactions(
      quote_user_id, quote_record_date, reactor_user_id, reaction_type
    ) VALUES (
      p_quote_user_id, p_quote_record_date, p_reactor_user_id, p_reaction_type
    )
    ON CONFLICT (quote_user_id, quote_record_date, reactor_user_id, reaction_type)
    DO NOTHING;
    GET DIAGNOSTICS v_changed = ROW_COUNT;

    IF v_changed > 0 AND p_quote_user_id <> p_reactor_user_id THEN
      SELECT profile.display_name INTO v_reactor_name
      FROM public.profiles profile WHERE profile.id = p_reactor_user_id;
      PERFORM public.notify_user(
        p_quote_user_id,
        p_reactor_user_id,
        'social',
        'Quote reaction',
        coalesce(v_reactor_name, 'Someone') || ' reacted to your quote.',
        'dashboard',
        jsonb_build_object(
          'quote_record_date', p_quote_record_date,
          'reaction_type', p_reaction_type
        )
      );
    END IF;
  ELSE
    DELETE FROM public.daily_quote_reactions reaction
    WHERE reaction.quote_user_id = p_quote_user_id
      AND reaction.quote_record_date = p_quote_record_date
      AND reaction.reactor_user_id = p_reactor_user_id
      AND reaction.reaction_type = p_reaction_type;
  END IF;

  RETURN jsonb_build_object('success', true, 'reacted', coalesce(p_reacted, false));
END;
$function$
;

CREATE POLICY fc_region_read ON public.arena_chat_game_calls AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(source_room_id) AND public.fc_room_visible(target_room_id));
CREATE POLICY fc_region_read ON public.arena_scheduled_matches AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE POLICY fc_region_read ON public.arena_live_trivia_states AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE POLICY fc_region_read ON public.arena_trivia_responses AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));
CREATE POLICY fc_region_read ON public.arena_ludo_public_states AS RESTRICTIVE FOR SELECT TO PUBLIC USING(public.fc_room_visible(room_id));

CREATE OR REPLACE FUNCTION private.fc_notification_region_allowed(p_recipient uuid,p_actor uuid,p_type text,p_action text,p_meta jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE city uuid; rid uuid; source text; target text;
BEGIN
 IF p_recipient IS NULL THEN RETURN false; END IF;
 IF p_action='arena' AND p_type IN ('arena','arena_live','arena_invite','arena_scheduled_result') AND coalesce(p_meta->>'room_id','') ~ '^[0-9a-fA-F-]{36}$' THEN
   BEGIN rid:=(p_meta->>'room_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
   RETURN private.fc_room_visible_for(p_recipient,rid);
 END IF;
 IF p_actor IS NULL OR p_actor=p_recipient THEN RETURN true; END IF;
 IF p_type='direct_message' THEN
   IF coalesce(p_meta->>'direct_message_id','') ~ '^[0-9a-fA-F-]{36}$' THEN
     BEGIN SELECT coalesce(d.region_id,private.fc_home_region(d.sender_id)) INTO city FROM public.direct_messages d WHERE d.id=(p_meta->>'direct_message_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
   END IF;
 ELSIF p_type IN ('scripture_insight_mention','scripture_insight_reply') AND coalesce(p_meta->>'insight_id','') ~ '^[0-9a-fA-F-]{36}$' THEN
   BEGIN city:=private.fc_insight_region((p_meta->>'insight_id')::uuid); EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 ELSIF p_type='social' AND p_action='dashboard' THEN
   BEGIN city:=private.fc_home_region((p_meta->>'quote_user_id')::uuid); EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 ELSIF p_type='message_mention' AND coalesce(p_meta->>'source_table','') NOT IN ('tent_messages','tent_group_messages') THEN
   city:=private.fc_active_region(p_actor);
 ELSE RETURN true;
 END IF;
 RETURN coalesce(private.fc_active_region(p_recipient)=coalesce(city,private.fc_home_region(p_actor)),false);
END $$;
REVOKE ALL ON FUNCTION private.fc_notification_region_allowed(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.fc_notification_visible(p_actor uuid,p_type text,p_action text,p_meta jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND private.fc_notification_region_allowed(auth.uid(),p_actor,p_type,p_action,p_meta)
$$;
REVOKE ALL ON FUNCTION public.fc_notification_visible(uuid,text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fc_notification_visible(uuid,text,text,jsonb) TO authenticated;
CREATE POLICY fc_city_notifications ON public.user_notifications AS RESTRICTIVE FOR SELECT TO authenticated USING(public.fc_notification_visible(actor_id,notification_type,action_key,metadata));
CREATE OR REPLACE FUNCTION public.notify_user(p_recipient_id uuid, p_actor_id uuid, p_notification_type text, p_title text, p_body text, p_action_key text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF p_recipient_id IS NULL OR NULLIF(btrim(COALESCE(p_title, '')), '') IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT private.fc_notification_region_allowed(p_recipient_id,p_actor_id,p_notification_type,p_action_key,p_metadata) THEN RETURN NULL; END IF;
  INSERT INTO public.user_notifications (
    recipient_id,
    actor_id,
    notification_type,
    title,
    body,
    action_key,
    metadata
  )
  VALUES (
    p_recipient_id,
    p_actor_id,
    COALESCE(NULLIF(btrim(p_notification_type), ''), 'info'),
    btrim(p_title),
    COALESCE(NULLIF(btrim(p_body), ''), btrim(p_title)),
    NULLIF(btrim(COALESCE(p_action_key, '')), ''),
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$
;

-- The competitive ranking entry point is not a public-share API. Anonymous callers may not use the administrative fallback.
REVOKE EXECUTE ON FUNCTION public.get_competitive_board_movements(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_competitive_board_movements(text) TO authenticated,service_role;
