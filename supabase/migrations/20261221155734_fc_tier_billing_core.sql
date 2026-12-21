-- Three-tier billing: feature switch keeps existing clients compatible until publication.
CREATE TABLE IF NOT EXISTS private.fc_billing_switch (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false);
ALTER TABLE private.fc_billing_switch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_billing_switch FROM PUBLIC,anon,authenticated;
INSERT INTO private.fc_billing_switch(singleton,enabled) VALUES(true,false) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION private.fc_billing_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$ SELECT coalesce((SELECT enabled FROM private.fc_billing_switch WHERE singleton),false) $$;
REVOKE EXECUTE ON FUNCTION private.fc_billing_enabled() FROM PUBLIC,anon,authenticated;
INSERT INTO public.subscription_plans(id,name,amount_xaf,duration_days,is_active,demo_amount_xaf) VALUES('premium','Full Circle Premium',5000,31,false,25) ON CONFLICT(id) DO UPDATE SET name=excluded.name,amount_xaf=excluded.amount_xaf,duration_days=excluded.duration_days;
CREATE OR REPLACE FUNCTION private.fc_tier(p_user uuid) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN NOT private.fc_billing_enabled() THEN 'legacy'
 WHEN EXISTS(SELECT 1 FROM public.subscription_payment_deliveries d WHERE d.user_id=p_user AND d.plan_id='premium' AND d.period_start<=now() AND d.period_end>now()) THEN 'premium'
 WHEN public.has_current_subscription_access(p_user) THEN 'standard' ELSE 'free' END
$$;
REVOKE EXECUTE ON FUNCTION private.fc_tier(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.get_my_billing_tier() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN auth.uid() IS NULL THEN 'free' ELSE private.fc_tier(auth.uid()) END
$$;
REVOKE EXECUTE ON FUNCTION public.get_my_billing_tier() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_my_billing_tier() TO authenticated;
-- All self-purchase offers share this pure pricing rule. FCX is separate.
CREATE OR REPLACE FUNCTION private.fc_price(p_tier text,p_base numeric,p_expensive boolean,p_cash boolean,p_gift boolean DEFAULT false) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_base IS NULL OR p_base<=0 THEN NULL
 WHEN p_gift OR p_tier NOT IN ('standard','premium') THEN ceil(p_base)::int
 WHEN p_tier='premium' AND NOT p_expensive THEN 0
 ELSE CASE WHEN p_cash THEN least(ceil(p_base),greatest(100,ceil(p_base/(CASE WHEN p_tier='premium' THEN 4 ELSE 2 END))))::int
 ELSE ceil(p_base/(CASE WHEN p_tier='premium' THEN 4 ELSE 2 END))::int END END
$$;
REVOKE EXECUTE ON FUNCTION private.fc_price(text,numeric,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_relic_expensive(p_denarii integer,p_xaf integer,p_usd numeric) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(nullif(p_denarii,0), nullif(p_xaf,0)*20,round(p_usd*575*20)::int,0)>=5000
$$;
REVOKE EXECUTE ON FUNCTION private.fc_relic_expensive(integer,integer,numeric) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_own_fcx_price(p_user uuid,p_base integer) RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $$ SELECT CASE WHEN private.fc_tier(p_user)='premium' THEN 2500 ELSE p_base END $$;
REVOKE EXECUTE ON FUNCTION private.fc_own_fcx_price(uuid,integer) FROM PUBLIC,anon,authenticated;
-- Service-only quote for the verified single-relic Fapshi endpoint.
CREATE OR REPLACE FUNCTION public.fc_cash_relic_quote(p_user uuid,p_slug text,p_gift boolean) RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.relic_types%ROWTYPE; base numeric;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service only'; END IF;
 SELECT * INTO r FROM public.relic_types WHERE slug=p_slug AND is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Relic unavailable'; END IF;
 base:=coalesce(nullif(r.money_price_xaf,0),round(r.money_price_usd*575));
 RETURN private.fc_price(private.fc_tier(p_user),base,private.fc_relic_expensive(r.denarii_cost,r.money_price_xaf,r.money_price_usd),true,p_gift);
END $$;
REVOKE EXECUTE ON FUNCTION public.fc_cash_relic_quote(uuid,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fc_cash_relic_quote(uuid,text,boolean) TO service_role;
-- Cash-only cheap relics and packs have no payment at all on Premium.
CREATE OR REPLACE FUNCTION public.claim_premium_market_relic(p_slug text,p_pack_size integer DEFAULT 1) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); r public.relic_types%ROWTYPE; n integer;
BEGIN
 IF actor IS NULL OR private.fc_tier(actor)<>'premium' THEN RAISE EXCEPTION 'Premium membership required'; END IF;
 SELECT * INTO r FROM public.relic_types WHERE slug=p_slug AND is_active;
 IF NOT FOUND OR private.fc_relic_expensive(r.denarii_cost,r.money_price_xaf,r.money_price_usd) THEN RAISE EXCEPTION 'This relic is not a free Premium offer'; END IF;
 n:=coalesce(p_pack_size,1);
 IF n<1 OR n>100 OR (n=1 AND coalesce(r.denarii_cost,0)<=0 AND coalesce(r.money_price_xaf,0)<=0 AND coalesce(r.money_price_usd,0)<=0) OR (n>1 AND coalesce((r.cash_bundles->>n::text)::numeric,0)<=0) THEN RAISE EXCEPTION 'Offer unavailable'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
 INSERT INTO public.relic_inventory(user_id,relic_type_id,quantity,source_description) VALUES(actor,r.id,n,'Premium self purchase')
 ON CONFLICT(user_id,relic_type_id) DO UPDATE SET quantity=public.relic_inventory.quantity+excluded.quantity,source_description=excluded.source_description;
 RETURN jsonb_build_object('success',true,'quantity',n);
END $$;
REVOKE EXECUTE ON FUNCTION public.claim_premium_market_relic(text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.claim_premium_market_relic(text,integer) TO authenticated;
CREATE TABLE IF NOT EXISTS private.fc_premium_freezer_grants(user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE, grant_month date NOT NULL, granted_at timestamptz DEFAULT now(), PRIMARY KEY(user_id,grant_month));
ALTER TABLE private.fc_premium_freezer_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_premium_freezer_grants FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_grant_monthly_freezers() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 IF NOT private.fc_billing_enabled() THEN RETURN 0; END IF;
 WITH granted AS (
 INSERT INTO private.fc_premium_freezer_grants(user_id,grant_month)
 SELECT DISTINCT d.user_id,date_trunc('month',timezone('Africa/Douala',now()))::date FROM public.subscription_payment_deliveries d
 WHERE d.plan_id='premium' AND d.period_start<=now() AND d.period_end>now()
 ON CONFLICT DO NOTHING RETURNING user_id
 )
 INSERT INTO public.streak_freezers(user_id,freezer_type,source)
 SELECT g.user_id,kind,'payment' FROM granted g CROSS JOIN (VALUES('daily'),('daily'),('daily'),('weekly')) f(kind);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION private.fc_grant_monthly_freezers() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.fc_after_premium_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN IF NEW.plan_id='premium' THEN PERFORM private.fc_grant_monthly_freezers(); END IF; RETURN NEW; END $$;
REVOKE EXECUTE ON FUNCTION private.fc_after_premium_delivery() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER fc_premium_delivery_freezers AFTER INSERT ON public.subscription_payment_deliveries FOR EACH ROW EXECUTE FUNCTION private.fc_after_premium_delivery();
SELECT cron.schedule('fc-premium-freezer-monthly','5 23 * * *','select private.fc_grant_monthly_freezers()');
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
  IF v_plan.id='premium' THEN
    SELECT greatest(now(),coalesce(max(d.period_end),now())) INTO v_period_start FROM public.subscription_payment_deliveries d WHERE d.user_id=v_payment.user_id AND d.plan_id='premium';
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
    user_id, relic_type_id, quantity, source_description
  ) VALUES (
    p_user_id, v_relic.id, 1, 'Purchased with ' || p_currency
  )
  ON CONFLICT (user_id, relic_type_id) DO UPDATE
  SET quantity = public.relic_inventory.quantity + 1,
      source_description = EXCLUDED.source_description;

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
  INSERT INTO public.denarii_ledger_entries(user_id, amount, source_type, description)
  VALUES (v_user_id, -v_cost, 'freezer_daily', 'Daily streak freezer purchased');
  INSERT INTO public.streak_freezers(user_id, freezer_type, source)
  VALUES (v_user_id, 'daily', 'denarii') RETURNING id INTO v_freezer_id;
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
  INSERT INTO public.denarii_ledger_entries(user_id, amount, source_type, description)
  VALUES (v_user_id, -v_cost, 'freezer_weekly', 'Weekly streak freezer purchased');
  INSERT INTO public.streak_freezers(user_id, freezer_type, source)
  VALUES (v_user_id, 'weekly', 'denarii') RETURNING id INTO v_freezer_id;
  INSERT INTO public.denarii_purchases(user_id, purchase_type, amount, reference_id)
  VALUES (v_user_id, 'freezer_weekly', v_cost, v_freezer_id::text);
  RETURN jsonb_build_object('success', true, 'freezer_id', v_freezer_id, 'cost', v_cost);
END;
$function$;
CREATE OR REPLACE FUNCTION public.purchase_hidden_item_token(p_item_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_token_id uuid;
  v_balance bigint := 0;
  v_cost integer := 50;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT private.fc_billing_enabled() AND NOT public.has_current_subscription_access(v_user_id) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your subscription or free trial has expired.';
  END IF;
  IF p_item_type NOT IN ('treasure', 'mine') THEN
    RAISE EXCEPTION 'Choose a Treasure Box or a Mine.';
  END IF;

  v_cost:=private.fc_price(private.fc_tier(v_user_id),v_cost,false,false,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('full-circle-wallet:' || v_user_id::text, 0));
  SELECT coalesce(sum(entry.amount), 0)::bigint
  INTO v_balance
  FROM public.denarii_ledger_entries entry
  WHERE entry.user_id = v_user_id;

  IF v_balance < v_cost THEN
    RAISE EXCEPTION 'You do not have enough Denarii to buy this item. Your balance is %.', v_balance;
  END IF;

  INSERT INTO public.hidden_item_tokens(owner_id, item_type)
  VALUES (v_user_id, p_item_type)
  RETURNING id INTO v_token_id;

  IF v_cost>0 THEN INSERT INTO public.denarii_ledger_entries(
    user_id, amount, source_type, source_reference, description
  ) VALUES (
    v_user_id,
    -v_cost,
    'hidden_item_purchase',
    v_token_id::text,
    CASE p_item_type WHEN 'treasure' THEN 'Treasure Box purchased' ELSE 'Mine purchased' END
  ); END IF;

  RETURN jsonb_build_object(
    'token_id', v_token_id,
    'item_type', p_item_type,
    'cost', v_cost,
    'wallet_denarii', v_balance - v_cost
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_owned_subscription_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  owner_id uuid := nullif(coalesce(to_jsonb(NEW)->>'user_id',to_jsonb(NEW)->>'sender_id'),'')::uuid;
BEGIN
  IF auth.uid() IS NULL OR auth.role()='service_role' OR owner_id IS DISTINCT FROM auth.uid()
     OR public.has_current_subscription_access(owner_id) THEN RETURN NEW; END IF;
  IF private.fc_billing_enabled() AND TG_TABLE_NAME IN ('tent_messages','tent_group_messages') THEN RETURN NEW; END IF;
  IF private.fc_billing_enabled() AND TG_TABLE_NAME='denarii_ledger_entries' AND to_jsonb(NEW)->>'source_type' IN ('relic_purchase','freezer_daily','freezer_weekly','hidden_item_purchase','hint_purchase','answer_reveal','arena_stake','arena_fee','arena_reward','relic_reward','attendance','admin_adjustment','fcx_ticket') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='scripture_verse_insights' AND NOT coalesce((to_jsonb(NEW)->>'is_question')::boolean,false) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='quiz_attempts' AND EXISTS (
    SELECT 1 FROM public.quiz_sessions WHERE id=(to_jsonb(NEW)->>'quiz_session_id')::uuid AND quiz_type='saturday'
  ) THEN RETURN NEW; END IF;
  -- Reward is free to every first-finder, even without a subscription.
  -- Validate an actual won discovery, not just a client-supplied source label.
  IF TG_TABLE_NAME='denarii_ledger_entries'
     AND to_jsonb(NEW)->>'source_type'='verse_quest'
     AND EXISTS (
       SELECT 1 FROM public.quarterly_verse_quests quest
       WHERE quest.id::text=to_jsonb(NEW)->>'source_reference'
         AND quest.winner_user_id=owner_id
         AND quest.prize_type='denarii'
         AND quest.claimed_at IS NOT NULL
         AND quest.prize_quantity=(to_jsonb(NEW)->>'amount')::integer
     ) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='denarii_ledger_entries' AND (
    to_jsonb(NEW)->>'source_type' IN ('game_level','game_blitz')
    OR (to_jsonb(NEW)->>'source_type'='quiz_reward' AND EXISTS (
      SELECT 1 FROM public.quiz_attempts a JOIN public.quiz_sessions s ON s.id=a.quiz_session_id
      WHERE a.id::text=to_jsonb(NEW)->>'source_reference' AND a.user_id=owner_id AND s.quiz_type='saturday'
    ))
  ) THEN RETURN NEW; END IF;
  -- Only the locked, in-progress cache claim can authorize its own ledger entry.
  IF TG_TABLE_NAME='denarii_ledger_entries' AND to_jsonb(NEW)->>'source_type' IN ('verse_quest','mine_penalty')
     AND EXISTS (
       SELECT 1 FROM public.bible_hidden_caches cache
       WHERE cache.id::text=to_jsonb(NEW)->>'source_reference' AND cache.opener_id=owner_id
         AND cache.opened_at IS NULL
         AND ((cache.kind='denarii' AND to_jsonb(NEW)->>'source_type'='verse_quest' AND (to_jsonb(NEW)->>'amount')::integer=100)
           OR (cache.kind='mine' AND to_jsonb(NEW)->>'source_type'='mine_penalty' AND (to_jsonb(NEW)->>'amount')::integer BETWEEN -25 AND -1))
     ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your subscription or free trial has expired.';
END;
$function$;
CREATE OR REPLACE FUNCTION public.story_mode_require_player()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT private.fc_billing_enabled() AND NOT public.has_current_subscription_access(v_user_id) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED: Your subscription or free trial has expired.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.role_assignments assignment
    WHERE assignment.user_id = v_user_id
      AND assignment.role IN ('cadet', 'sentry')
      AND assignment.status IN ('active', 'approved')
  ) THEN
    RAISE EXCEPTION 'Only active cadets and sentries can enter Story Mode.';
  END IF;
  RETURN v_user_id;
END;
$function$
;
