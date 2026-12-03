CREATE OR REPLACE FUNCTION public.enforce_self_service_first_tent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Instructor assignment is an authorized alternative to the resident's request
  -- or accepted invitation. Capacity, role, streak and subscription triggers remain in force.
  if new.role='cadet' and auth.uid() is not null and public.is_instructor(auth.uid())
    and exists(select 1 from public.tents t where t.id=new.tent_id
      and t.camp_id=private.scripture_question_camp(auth.uid())
      and t.camp_id=private.scripture_question_camp(new.user_id))
    then return new; end if;
  if new.role='cadet' and not exists(select 1 from private.resident_tent_trials where user_id=new.user_id)
    and not exists(select 1 from public.tent_join_requests r where r.user_id=new.user_id and r.tent_id=new.tent_id and r.status='pending')
    and not exists(select 1 from private.tent_invitations i where i.recipient_id=new.user_id and i.tent_id=new.tent_id and i.status='accepted' and i.responded_at=transaction_timestamp() and auth.uid()=new.user_id)
    then raise exception 'The resident must request this tent or accept an invitation first.'; end if;
  return new;
end; $function$
;