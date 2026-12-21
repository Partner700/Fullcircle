CREATE TABLE private.fc_tournament_receipts(user_id uuid NOT NULL REFERENCES public.profiles(id), tournament_key text NOT NULL, payment_id uuid NOT NULL UNIQUE REFERENCES public.mobile_money_payments(id), PRIMARY KEY(user_id,tournament_key));
ALTER TABLE private.fc_tournament_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.fc_tournament_receipts FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.fc_room_tournament_key(p_room uuid) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$ SELECT coalesce((SELECT 'intertent:'||championship_id FROM private.intertent_fixtures WHERE room_id=p_room LIMIT 1),(SELECT 'arena:'||tournament_id FROM public.arena_tournament_games WHERE room_id=p_room LIMIT 1)) $$;
REVOKE EXECUTE ON FUNCTION private.fc_room_tournament_key(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.reserve_tournament_entry(p_user_id uuid,p_room_id uuid,p_reference text,p_phone text,p_method text,p_displayed_amount numeric) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; p public.mobile_money_payments%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service only'; END IF;
 IF private.fc_tier(p_user_id)<>'free' THEN RAISE EXCEPTION 'Your plan already includes tournament entry.'; END IF;
 k:=private.fc_room_tournament_key(p_room_id);
 IF k IS NULL OR NOT EXISTS(SELECT 1 FROM public.arena_scheduled_matches m JOIN public.arena_rooms r ON r.id=m.room_id WHERE m.room_id=p_room_id AND p_user_id=ANY(m.player_ids) AND r.status IN ('waiting','playing')) THEN RAISE EXCEPTION 'No eligible tournament match.'; END IF;
 IF p_displayed_amount IS DISTINCT FROM 200 OR p_method NOT IN ('mtn_momo','orange_money') THEN RAISE EXCEPTION 'Review the 200 XAF tournament entry.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text||k,0));
 IF EXISTS(SELECT 1 FROM private.fc_tournament_receipts WHERE user_id=p_user_id AND tournament_key=k) THEN RAISE EXCEPTION 'Tournament entry already paid. Re-enter the match.'; END IF;
 SELECT * INTO p FROM public.mobile_money_payments WHERE user_id=p_user_id AND status='pending' AND purchase_metadata->>'tournament_key'=k ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',p.id,'reference',p.reference,'amount',p.amount_local,'created',false); END IF;
 INSERT INTO public.mobile_money_payments(user_id,relic_slug,relic_name,purchase_kind,purchase_metadata,amount_usd,amount_local,currency_code,provider,sender_phone,status,reference,external_reference,payment_method)
 VALUES(p_user_id,p_reference,'Tournament entry','cart',jsonb_build_object('tournament_key',k,'relics','[]'::jsonb,'ticket_quantity',0),round(200::numeric/575,2),200,'XAF','Fapshi',p_phone,'pending',p_reference,p_reference,p_method) RETURNING * INTO p;
 RETURN jsonb_build_object('id',p.id,'reference',p.reference,'amount',p.amount_local,'created',true);
END $$;
REVOKE EXECUTE ON FUNCTION public.reserve_tournament_entry(uuid,uuid,text,text,text,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_tournament_entry(uuid,uuid,text,text,text,numeric) TO service_role;
CREATE FUNCTION private.fc_require_tournament_entry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
 IF private.fc_tier(NEW.user_id)<>'free' OR auth.uid() IS DISTINCT FROM NEW.user_id THEN RETURN NEW; END IF;
 k:=private.fc_room_tournament_key(NEW.room_id);
 IF k IS NOT NULL AND NOT EXISTS(SELECT 1 FROM private.fc_tournament_receipts WHERE user_id=NEW.user_id AND tournament_key=k)
 AND NOT EXISTS(SELECT 1 FROM public.arena_participants WHERE room_id=NEW.room_id AND user_id=NEW.user_id) THEN RAISE EXCEPTION 'TOURNAMENT_ENTRY_REQUIRED'; END IF;
 RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.fc_require_tournament_entry() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER fc_require_tournament_entry BEFORE INSERT ON public.arena_participants FOR EACH ROW EXECUTE FUNCTION private.fc_require_tournament_entry();
CREATE OR REPLACE FUNCTION public.finalize_fapshi_cart(p_payment_id uuid, p_provider_reference text, p_verified_amount numeric, p_verified_currency text, p_verification jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  payment public.mobile_money_payments%ROWTYPE;
  cart_event uuid;
  ticket_quantity integer;
  guest_quantity integer;
  attendee uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service only'; END IF;
  SELECT * INTO payment FROM public.mobile_money_payments WHERE id = p_payment_id AND purchase_kind = 'cart' FOR UPDATE;
  IF NOT FOUND OR p_verified_amount IS DISTINCT FROM payment.amount_local
    OR p_verified_currency IS DISTINCT FROM payment.currency_code OR p_verified_currency IS DISTINCT FROM 'XAF'
    OR nullif(p_provider_reference, '') IS NULL
    OR (payment.provider_reference IS NOT NULL AND payment.provider_reference <> p_provider_reference)
    OR p_verification->>'provider' IS DISTINCT FROM 'fapshi'
    OR p_verification->>'externalId' IS DISTINCT FROM payment.reference
    OR p_verification->>'status' IS DISTINCT FROM 'SUCCESSFUL' THEN
    RAISE EXCEPTION 'Verified Fapshi payment does not match this cart.';
  END IF;
  IF payment.status = 'confirmed' THEN RETURN jsonb_build_object('status', 'confirmed'); END IF;
  IF payment.status <> 'pending' THEN RAISE EXCEPTION 'This cart payment is no longer pending.'; END IF;

  cart_event := (payment.purchase_metadata->>'event_id')::uuid;
  ticket_quantity := (payment.purchase_metadata->>'ticket_quantity')::integer;
  guest_quantity := ticket_quantity;
  IF cart_event IS NOT NULL THEN
    PERFORM 1 FROM public.fcx_events WHERE id = cart_event FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FCX event not found.'; END IF;
  END IF;

  UPDATE public.mobile_money_payments SET status = 'confirmed', confirmed_at = now(),
    provider_reference = p_provider_reference, verified_amount_local = p_verified_amount,
    verified_currency_code = p_verified_currency, provider_verification = p_verification
  WHERE id = p_payment_id;

  IF payment.purchase_metadata ? 'tournament_key' THEN
    INSERT INTO private.fc_tournament_receipts(user_id,tournament_key,payment_id)
    VALUES(payment.user_id,payment.purchase_metadata->>'tournament_key',payment.id) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('status','confirmed');
  END IF;
  INSERT INTO public.relic_inventory(user_id, relic_type_id, quantity, source_description)
  SELECT coalesce((payment.purchase_metadata->>'gift_recipient_id')::uuid, payment.user_id), item.relic_id, item.quantity, 'Confirmed Fapshi cart'
  FROM jsonb_to_recordset(payment.purchase_metadata->'relics') AS item(relic_id uuid, quantity integer)
  ORDER BY item.relic_id
  ON CONFLICT (user_id, relic_type_id) DO UPDATE
    SET quantity = public.relic_inventory.quantity + EXCLUDED.quantity;

  -- The parent payment row is locked, status is marked confirmed, and
  -- all item delivery is transactional. Repeated webhook events cannot
  -- deliver the same Freezers twice.
  INSERT INTO public.streak_freezers(user_id,freezer_type,source)
  SELECT payment.user_id,'daily','payment'
  FROM generate_series(1,coalesce((payment.purchase_metadata->>'freezer_daily_quantity')::integer,0));
  INSERT INTO public.streak_freezers(user_id,freezer_type,source)
  SELECT coalesce((payment.purchase_metadata->>'gift_recipient_id')::uuid,payment.user_id),'weekly','payment'
  FROM generate_series(1,coalesce((payment.purchase_metadata->>'freezer_weekly_quantity')::integer,0));

  IF cart_event IS NOT NULL AND payment.purchase_metadata ? 'attendee_kind' THEN
    attendee := (payment.purchase_metadata->>'attendee_id')::uuid;
    IF attendee IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.fcx_registrations WHERE event_id = cart_event AND user_id = attendee
    ) THEN
      INSERT INTO public.fcx_registrations(event_id, user_id, payment_source, added_by)
      VALUES(cart_event, attendee, 'app', payment.user_id);
    ELSE
      INSERT INTO public.fcx_registrations(event_id, guest_name, payment_source, added_by)
      VALUES(cart_event, 'Paid FCX spot ' || payment.id || ' / 1', 'app', payment.user_id);
    END IF;
  ELSIF cart_event IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.fcx_registrations WHERE event_id = cart_event AND user_id = payment.user_id)
       AND NOT EXISTS (SELECT 1 FROM public.mobile_money_payments WHERE purchase_kind = 'fcx_ticket'
         AND status = 'pending' AND user_id = payment.user_id AND purchase_metadata->>'event_id' = cart_event::text) THEN
      INSERT INTO public.fcx_registrations(event_id, user_id, payment_source, added_by)
      VALUES(cart_event, payment.user_id, 'app', payment.user_id);
      guest_quantity := guest_quantity - 1;
    END IF;
    INSERT INTO public.fcx_registrations(event_id, guest_name, payment_source, added_by)
    SELECT cart_event, 'Paid FCX spot ' || payment.id || ' / ' || spot, 'app', payment.user_id
    FROM generate_series(1, guest_quantity) AS spot;
  END IF;
  RETURN jsonb_build_object('status', 'confirmed');
END;
$function$
;