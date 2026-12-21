CREATE OR REPLACE FUNCTION private.fc_reserve_cart(p_user_id uuid, p_reference text, p_phone text, p_method text, p_displayed_amount numeric, p_relics jsonb, p_event_id uuid, p_ticket_quantity integer, p_xaf_per_usd numeric, p_gift_recipient_id uuid, p_fcx_self boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  event public.fcx_events%ROWTYPE;
  payment public.mobile_money_payments%ROWTYPE;
  lines jsonb;
  total numeric;
  line_count integer;
  distinct_count integer;
  v_daily_freezers integer := 0;
  v_weekly_freezers integer := 0;
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('mtn_momo', 'orange_money')
    OR p_ticket_quantity IS NULL OR p_ticket_quantity < 0
    OR (p_event_id IS NULL) <> (p_ticket_quantity = 0)
    OR jsonb_typeof(p_relics) IS DISTINCT FROM 'array'
    OR p_xaf_per_usd IS NULL OR p_xaf_per_usd <= 0 THEN
    RAISE EXCEPTION 'Review your cart and try again.';
  END IF;
  SELECT count(*), count(DISTINCT (slug, coalesce(pack_size, 1))) INTO line_count, distinct_count
  FROM jsonb_to_recordset(p_relics) AS item(slug text, quantity integer, pack_size integer);
  IF line_count <> distinct_count OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_relics) AS item(slug text, quantity integer, pack_size integer)
    WHERE quantity IS NULL OR quantity < 1 OR coalesce(pack_size, 1) < 1
  ) THEN RAISE EXCEPTION 'Review the quantities in your cart.'; END IF;

  -- Fixed-price streak protection is a separate catalogue item, not a
  -- relic: it is delivered to streak_freezers after payment confirmation.
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_relics) AS item(slug text,quantity integer,pack_size integer)
    WHERE item.slug IN ('streak-freezer-daily','streak-freezer-weekly')
      AND coalesce(item.pack_size,1) <> 1
  ) THEN RAISE EXCEPTION 'Freezers are sold individually in this offer.'; END IF;
  SELECT coalesce(sum(item.quantity) FILTER (WHERE item.slug='streak-freezer-daily'),0),
         coalesce(sum(item.quantity) FILTER (WHERE item.slug='streak-freezer-weekly'),0)
  INTO v_daily_freezers,v_weekly_freezers
  FROM jsonb_to_recordset(p_relics) AS item(slug text,quantity integer,pack_size integer);
  IF v_daily_freezers > 50 OR v_weekly_freezers > 50 THEN
    RAISE EXCEPTION 'Reduce the quantity of freezers and try again.';
  END IF;
  IF v_daily_freezers > 0
     AND p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id <> p_user_id THEN
    RAISE EXCEPTION 'Daily cash Freezers are currently for your own account.';
  END IF;
  -- Weekly Freezers may be gifted only by an active Sentry to a cadet
  -- assigned to one of that Sentry's own tents. The caller identity was
  -- already verified by the checkout Edge Function.
  IF v_weekly_freezers > 0
     AND p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id <> p_user_id THEN
    IF NOT public.is_sentry(p_user_id) OR NOT EXISTS (
      SELECT 1 FROM public.tent_members sentry
      JOIN public.tent_members cadet ON cadet.tent_id = sentry.tent_id
      JOIN public.role_assignments assignment ON assignment.user_id = cadet.user_id
      WHERE sentry.user_id = p_user_id AND sentry.role = 'sentry'
        AND cadet.user_id = p_gift_recipient_id AND cadet.role = 'cadet'
        AND assignment.role = 'cadet' AND assignment.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Sentries can only gift Weekly Freezers to active cadets in their own tent.';
    END IF;
  END IF;

  WITH priced AS MATERIALIZED (
    SELECT relic.id AS relic_id, item.quantity, coalesce(item.pack_size, 1) AS pack_size,
      private.fc_price(private.fc_tier(p_user_id), CASE
        WHEN coalesce(item.pack_size, 1) = 1 AND relic.money_price_xaf > 0 THEN round(relic.money_price_xaf)
        WHEN coalesce(item.pack_size, 1) = 1 AND relic.money_price_usd > 0 THEN round(relic.money_price_usd * p_xaf_per_usd)
        ELSE (relic.cash_bundles->>item.pack_size::text)::numeric
      END,private.fc_relic_expensive(relic.denarii_cost,relic.money_price_xaf,relic.money_price_usd),true,p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id<>p_user_id) AS pack_xaf
    FROM jsonb_to_recordset(p_relics) AS item(slug text, quantity integer, pack_size integer)
    JOIN public.relic_types relic ON relic.slug = item.slug AND relic.is_active
    FOR KEY SHARE OF relic
  ), grouped AS (
    SELECT relic_id, sum(quantity::bigint * pack_size) AS quantity,
      sum(pack_xaf * quantity) AS subtotal, count(*) AS matching_lines
    FROM priced WHERE pack_xaf >= 0 GROUP BY relic_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('relic_id', relic_id, 'quantity', quantity,
      'subtotal_xaf', subtotal) ORDER BY relic_id), '[]'::jsonb),
    coalesce(sum(subtotal), 0), coalesce(sum(matching_lines), 0)
  INTO lines, total, distinct_count FROM grouped;
  IF distinct_count + (v_daily_freezers > 0)::integer + (v_weekly_freezers > 0)::integer <> line_count THEN
    RAISE EXCEPTION 'One or more relic offers are no longer available. Review your cart.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(lines) AS line(quantity bigint) WHERE quantity > 2147483647) THEN
    RAISE EXCEPTION 'Reduce the quantity of relics and try again.';
  END IF;

  total := total + v_daily_freezers * private.fc_price(private.fc_tier(p_user_id),200,true,true,p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id<>p_user_id) + v_weekly_freezers * private.fc_price(private.fc_tier(p_user_id),500,true,true,p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id<>p_user_id);

  IF p_event_id IS NOT NULL THEN
    SELECT * INTO event FROM public.fcx_events WHERE id = p_event_id AND is_active FOR UPDATE;
    IF NOT FOUND OR event.event_date IS NULL OR event.event_date < timezone('Africa/Douala', now())::date
       OR event.ticket_price_xaf IS NULL OR event.ticket_price_xaf < 300 THEN
      RAISE EXCEPTION 'This FCX edition is no longer open for mobile money purchases.';
    END IF;
    IF (SELECT count(*) FROM public.fcx_registrations WHERE event_id = event.id)
      + public.fcx_pending_paid_spots(event.id) + p_ticket_quantity > event.capacity THEN
      RAISE EXCEPTION 'There are fewer FCX spots available than requested.';
    END IF;
    total := total + event.ticket_price_xaf * p_ticket_quantity;
    IF p_fcx_self AND NOT EXISTS (SELECT 1 FROM public.fcx_registrations WHERE event_id=event.id AND user_id=p_user_id) AND NOT EXISTS (SELECT 1 FROM public.mobile_money_payments WHERE status='pending' AND purchase_metadata->>'event_id'=event.id::text AND coalesce(purchase_metadata->>'attendee_id',CASE WHEN NOT(purchase_metadata?'attendee_kind') THEN user_id::text END)=p_user_id::text) THEN total:=total-event.ticket_price_xaf+private.fc_own_fcx_price(p_user_id,event.ticket_price_xaf); END IF;
  END IF;
  IF total < 100 OR total <> trunc(total) OR total IS DISTINCT FROM p_displayed_amount THEN
    RAISE EXCEPTION 'The cart total changed or is below 100 FCFA. Review your cart and try again.';
  END IF;

  IF p_gift_recipient_id IS NOT NULL AND p_gift_recipient_id <> p_user_id THEN
    PERFORM public.assert_cash_gift_recipient(p_user_id, p_gift_recipient_id);
  END IF;

  INSERT INTO public.mobile_money_payments(user_id, relic_slug, relic_name, purchase_kind, purchase_metadata,
    amount_usd, amount_local, currency_code, provider, sender_phone, status, reference, external_reference, payment_method)
  VALUES(p_user_id, p_reference, 'Market cart', 'cart',
    jsonb_build_object('relics', lines, 'freezer_daily_quantity', v_daily_freezers, 'freezer_weekly_quantity', v_weekly_freezers,
      'event_id', p_event_id, 'ticket_quantity', p_ticket_quantity, 'gift_recipient_id', CASE WHEN p_gift_recipient_id <> p_user_id THEN p_gift_recipient_id ELSE NULL END),
    round(total / p_xaf_per_usd, 2), total, 'XAF', 'Fapshi', p_phone, 'pending', p_reference, p_reference, p_method)
  RETURNING * INTO payment;
  RETURN jsonb_build_object('id', payment.id, 'amount', payment.amount_local);
END;
$function$
;
REVOKE EXECUTE ON FUNCTION private.fc_reserve_cart(uuid,text,text,text,numeric,jsonb,uuid,integer,numeric,uuid,boolean) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.reserve_fapshi_cart(p_user_id uuid, p_reference text, p_phone text, p_method text, p_displayed_amount numeric, p_relics jsonb, p_event_id uuid, p_ticket_quantity integer, p_xaf_per_usd numeric, p_gift_recipient_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ BEGIN RETURN private.fc_reserve_cart(p_user_id,p_reference,p_phone,p_method,p_displayed_amount,p_relics,p_event_id,p_ticket_quantity,p_xaf_per_usd,p_gift_recipient_id,true); END; $function$;
CREATE OR REPLACE FUNCTION public.reserve_fcx_attendee_cart(p_user_id uuid, p_reference text, p_phone text, p_method text, p_displayed_amount numeric, p_relics jsonb, p_event_id uuid, p_ticket_quantity integer, p_xaf_per_usd numeric, p_attendee_kind text, p_attendee_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  attendee uuid;
  reservation jsonb;
BEGIN
  IF p_event_id IS NULL OR p_ticket_quantity IS DISTINCT FROM 1
    OR p_attendee_kind IS NULL OR p_attendee_kind NOT IN ('self', 'member', 'guest') THEN
    RAISE EXCEPTION 'Choose who the FCX ticket is for.';
  END IF;
  attendee := CASE p_attendee_kind WHEN 'self' THEN p_user_id WHEN 'member' THEN p_attendee_id END;
  IF p_attendee_kind <> 'guest' AND (attendee IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = attendee
  )) THEN RAISE EXCEPTION 'Select an app user.'; END IF;
  PERFORM 1 FROM public.fcx_events WHERE id = p_event_id FOR UPDATE;
  IF attendee IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.fcx_registrations WHERE event_id = p_event_id AND user_id = attendee)
    OR EXISTS (
      SELECT 1 FROM public.mobile_money_payments
      WHERE status = 'pending' AND purchase_metadata->>'event_id' = p_event_id::text
        AND coalesce(purchase_metadata->>'attendee_id',
          CASE WHEN NOT (purchase_metadata ? 'attendee_kind') THEN user_id::text END) = attendee::text
    )
  ) THEN RAISE EXCEPTION 'This attendee already has a ticket or a payment in progress.'; END IF;
  reservation := private.fc_reserve_cart(p_user_id, p_reference, p_phone, p_method,
    p_displayed_amount, p_relics, p_event_id, p_ticket_quantity, p_xaf_per_usd,NULL,attendee IS NOT DISTINCT FROM p_user_id);
  UPDATE public.mobile_money_payments
  SET purchase_metadata = purchase_metadata || jsonb_build_object('attendee_kind', p_attendee_kind, 'attendee_id', attendee)
  WHERE id = (reservation->>'id')::uuid;
  RETURN reservation;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reserve_fcx_fapshi_checkout(p_user_id uuid, p_event_id uuid, p_reference text, p_displayed_amount numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  event public.fcx_events%ROWTYPE;
  payment public.mobile_money_payments%ROWTYPE;
BEGIN
  SELECT * INTO event FROM public.fcx_events WHERE id=p_event_id AND is_active FOR UPDATE;
  IF NOT FOUND OR event.event_date IS NULL OR event.event_date<timezone('Africa/Douala',now())::date THEN
    RAISE EXCEPTION 'This FCX edition is no longer open.';
  END IF;
  IF event.ticket_price_xaf IS NULL OR event.ticket_price_xaf<300 OR private.fc_own_fcx_price(p_user_id,event.ticket_price_xaf) IS DISTINCT FROM p_displayed_amount THEN
    RAISE EXCEPTION 'The FCX price has changed. Refresh the event and try again.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.fcx_registrations WHERE event_id=event.id AND user_id=p_user_id)
     OR EXISTS(SELECT 1 FROM public.mobile_money_payments WHERE user_id=p_user_id
       AND relic_slug='fcx-'||event.id AND status='confirmed' AND purchase_kind='fcx_ticket') THEN
    RAISE EXCEPTION 'Your place at this FCX is already confirmed.';
  END IF;
  SELECT * INTO payment FROM public.mobile_money_payments
  WHERE user_id=p_user_id AND relic_slug='fcx-'||event.id AND status='pending' AND purchase_kind='fcx_ticket';
  IF FOUND THEN
    RETURN jsonb_build_object('id',payment.id,'reference',payment.reference,'amount',payment.amount_local,
      'title',payment.relic_name,'checkout_url',payment.fapshi_checkout_url,'created',false);
  END IF;
  IF (SELECT count(*) FROM public.fcx_registrations WHERE event_id=event.id)
     + public.fcx_pending_paid_spots(event.id) >= event.capacity THEN
    RAISE EXCEPTION 'All FCX places are booked or held by pending payments.';
  END IF;
  INSERT INTO public.mobile_money_payments(user_id,relic_slug,relic_name,purchase_kind,purchase_metadata,
    amount_usd,amount_local,currency_code,provider,sender_phone,status,reference,external_reference,payment_method)
  VALUES(p_user_id,'fcx-'||event.id,event.title,'fcx_ticket',jsonb_build_object('event_id',event.id),
    round(private.fc_own_fcx_price(p_user_id,event.ticket_price_xaf)::numeric/575,2),private.fc_own_fcx_price(p_user_id,event.ticket_price_xaf),'XAF','Fapshi','','pending',
    p_reference,p_reference,'fapshi_hosted') RETURNING * INTO payment;
  RETURN jsonb_build_object('id',payment.id,'reference',payment.reference,'amount',payment.amount_local,
    'title',payment.relic_name,'created',true);
END;
$function$
;