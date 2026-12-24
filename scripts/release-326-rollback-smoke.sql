-- TEST ONLY. Run in the same explicit transaction as the draft schema. Never commit. May require postgres privileges.
DO $$ DECLARE actor uuid; home private.fc_regions%ROWTYPE; other private.fc_regions%ROWTYPE; target uuid; BEGIN
 IF private.fc_price('international',10000,true,false,false)<>0 OR private.fc_price('international',10000,true,true,false)<>2500 OR private.fc_price('international',200,true,true,false)<>50 OR private.fc_price('international',10000,true,false,true)<>10000 THEN RAISE EXCEPTION 'International pricing mismatch'; END IF;
 IF private.fc_city_key(' YAOUNDÉ ')<>'yaounde' THEN RAISE EXCEPTION 'City normalization failed'; END IF;
 IF EXISTS(SELECT 1 FROM private.fc_effective_regional_members WHERE zone_code IS NOT NULL) THEN RAISE EXCEPTION 'Continent fallback remains'; END IF;
 SELECT m.user_id INTO actor FROM private.fc_region_members m JOIN public.role_assignments a ON a.user_id=m.user_id AND a.role='cadet' AND a.status IN ('active','approved') LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'No confirmed member available for read-only test'; END IF;
 SELECT r.* INTO home FROM private.fc_regions r JOIN private.fc_region_members m ON m.region_id=r.id WHERE m.user_id=actor;
 SELECT r.* INTO other FROM private.fc_regions r WHERE r.country_code=home.country_code AND r.id<>home.id LIMIT 1;
 SELECT m.user_id INTO target FROM private.fc_region_members m WHERE m.region_id=other.id LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 IF public.fc_current_region_id()<>home.id OR public.fc_region_resident_visible(target) THEN RAISE EXCEPTION 'City isolation failed'; END IF;
 PERFORM public.get_regional_challenge_board('denarii','cadet');
 PERFORM private.fc_city_board_movements('cadet');
END $$;

DO $$ DECLARE actor uuid; id1 uuid:=gen_random_uuid(); id2 uuid:=gen_random_uuid(); event1 uuid; event2 uuid; result jsonb; n integer; old_balance numeric; new_balance numeric; period1_end timestamptz; period2_start timestamptz; rejected boolean:=false;
BEGIN
 SELECT m.user_id INTO actor FROM private.fc_region_members m JOIN public.role_assignments a ON a.user_id=m.user_id WHERE a.role='cadet' AND a.status IN ('active','approved') LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'Test user absent'; END IF;
 SELECT coalesce(sum(amount),0) INTO old_balance FROM public.denarii_ledger_entries WHERE user_id=actor;
 PERFORM set_config('request.jwt.claim.sub','',true);
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 IF (SELECT amount_xaf FROM public.fc_subscription_plan_quote('international'))<>10000 THEN RAISE EXCEPTION 'Plan quote failed'; END IF;
 INSERT INTO public.mobile_money_payments(id,user_id,relic_slug,relic_name,amount_usd,amount_local,currency_code,provider,sender_phone,status,reference,payment_method,provider_reference,purchase_kind,purchase_metadata)
 SELECT x,actor,'subscription-international','ROLLBACK TEST International',0,10000,'XAF','Fapshi','000000000','pending','rollback-'||x::text,'fapshi_hosted','rollback-'||x::text,'subscription',jsonb_build_object('plan_id','international') FROM unnest(ARRAY[id1,id2]) x;
 result:=public.finalize_subscription_payment(id1,'rollback-'||id1::text,10000,'XAF','{"rollback_test":true}');
 IF private.fc_tier(actor)<>'international' THEN RAISE EXCEPTION 'Delivery did not activate tier'; END IF;
 PERFORM public.finalize_subscription_payment(id1,'rollback-'||id1::text,10000,'XAF','{"rollback_test":true}');
 PERFORM public.finalize_subscription_payment(id2,'rollback-'||id2::text,10000,'XAF','{"rollback_test":true}');
 SELECT count(*) INTO n FROM private.fc_international_shirts WHERE user_id=actor;
 IF n<>1 THEN RAISE EXCEPTION 'Shirt entitlement not exactly once'; END IF;
 SELECT period_end INTO period1_end FROM public.subscription_payment_deliveries WHERE payment_id=id1;
 SELECT period_start INTO period2_start FROM public.subscription_payment_deliveries WHERE payment_id=id2;
 IF period1_end IS DISTINCT FROM period2_start THEN RAISE EXCEPTION 'Renewal has wrong delivery period'; END IF;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 IF NOT coalesce((public.get_my_international_benefits()->>'fcx_ticket_available')::boolean,false) THEN RAISE EXCEPTION 'FCX entitlement unavailable'; END IF;
 PERFORM public.request_international_shirt('M');
 IF public.get_my_international_benefits()->'shirt'->>'size'<>'M' THEN RAISE EXCEPTION 'Shirt selection not saved'; END IF;
 -- Synthetic FCX fixtures are rolled back along with all synthetic delivery records.
 UPDATE public.fcx_events SET is_active=false WHERE is_active;
 INSERT INTO public.fcx_events(title,event_month,event_date,capacity,ticket_price_xaf,is_active) VALUES('ROLLBACK TEST FCX',date '2099-01-01',date '2099-01-02',2,10000,true) RETURNING id INTO event1;
 result:=public.claim_international_fcx_ticket(event1);
 IF (result->>'cost')::int<>0 OR coalesce((public.get_my_international_benefits()->>'fcx_ticket_available')::boolean,true) THEN RAISE EXCEPTION 'Included FCX claim failed'; END IF;
 result:=public.claim_international_fcx_ticket(event1);
 IF NOT (result->>'already_registered')::boolean THEN RAISE EXCEPTION 'FCX duplicate claim not idempotent'; END IF;
 UPDATE public.fcx_events SET is_active=false WHERE id=event1;
 INSERT INTO public.fcx_events(title,event_month,event_date,capacity,ticket_price_xaf,is_active) VALUES('ROLLBACK TEST FCX 2',date '2099-02-01',date '2099-02-02',2,10000,true) RETURNING id INTO event2;
 BEGIN PERFORM public.claim_international_fcx_ticket(event2); EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE '%already been used%' THEN rejected:=true; ELSE RAISE; END IF; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Second included ticket was allowed'; END IF;
 SELECT coalesce(sum(amount),0) INTO new_balance FROM public.denarii_ledger_entries WHERE user_id=actor;
 IF new_balance IS DISTINCT FROM old_balance THEN RAISE EXCEPTION 'Membership modified earned Denarii'; END IF;
END $$;

DO $$ DECLARE a uuid; b uuid; aid uuid:=gen_random_uuid(); bid uuid:=gen_random_uuid(); room uuid:=gen_random_uuid(); BEGIN
 SELECT m.user_id INTO a FROM private.fc_region_members m JOIN public.role_assignments ra ON ra.user_id=m.user_id WHERE ra.role='cadet' AND ra.status IN ('active','approved') LIMIT 1;
 SELECT m.user_id INTO b FROM private.fc_region_members m JOIN public.role_assignments ra ON ra.user_id=m.user_id WHERE ra.role='cadet' AND ra.status IN ('active','approved') AND m.region_id<>private.fc_home_region(a) LIMIT 1;
 IF b IS NULL THEN RAISE EXCEPTION 'Two distinct confirmed city test users required'; END IF;
 PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 INSERT INTO public.daily_verse_comments(id,narrative_date,commenter_user_id,body) VALUES(aid,current_date,a,'ROLLBACK TEST city A'),(bid,current_date,b,'ROLLBACK TEST city B');
 INSERT INTO public.arena_rooms(id,creator_id,room_name,stake_amount,max_players,status,narrative_date,expires_at) VALUES(room,b,'ROLLBACK TEST city B room',50,4,'waiting',current_date::text,now()+interval '15 minutes');
 PERFORM set_config('fc.test.a',a::text,true); PERFORM set_config('fc.test.b',b::text,true);
 PERFORM set_config('fc.test.aid',aid::text,true); PERFORM set_config('fc.test.bid',bid::text,true); PERFORM set_config('fc.test.room',room::text,true);
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE a uuid:=current_setting('fc.test.a')::uuid; b uuid:=current_setting('fc.test.b')::uuid; aid uuid:=current_setting('fc.test.aid')::uuid; bid uuid:=current_setting('fc.test.bid')::uuid; room uuid:=current_setting('fc.test.room')::uuid; rejected boolean:=false; BEGIN
 PERFORM set_config('request.jwt.claim.sub',a::text,true); PERFORM set_config('request.jwt.claim.role','authenticated',true); PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM public.daily_verse_comments WHERE id=aid) THEN RAISE EXCEPTION 'Own city comment inaccessible'; END IF;
 IF EXISTS(SELECT 1 FROM public.daily_verse_comments WHERE id=bid) OR EXISTS(SELECT 1 FROM public.arena_rooms WHERE id=room) OR public.get_public_arena_room(room) IS NOT NULL OR public.fc_room_visible(room) THEN RAISE EXCEPTION 'Cross city comment or room visible'; END IF;
 BEGIN INSERT INTO public.direct_messages(sender_id,recipient_id,body) VALUES(a,b,'ROLLBACK TEST cross-city message'); EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE '%city%' OR SQLSTATE='42501' THEN rejected:=true; ELSE RAISE; END IF; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Cross city direct message allowed'; END IF;
 PERFORM set_config('request.jwt.claim.sub',b::text,true); PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated')::text,true);
 IF NOT EXISTS(SELECT 1 FROM public.daily_verse_comments WHERE id=bid) OR NOT public.fc_room_visible(room) OR public.get_public_arena_room(room) IS NULL THEN RAISE EXCEPTION 'Own city links hidden'; END IF;
 IF EXISTS(SELECT 1 FROM public.daily_verse_comments WHERE id=aid) THEN RAISE EXCEPTION 'Cross city comment visible for second city'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
