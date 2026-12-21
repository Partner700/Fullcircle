CREATE FUNCTION public.fc_subscription_plan_quote(p_plan_id text) RETURNS SETOF public.subscription_plans LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.* FROM public.subscription_plans p WHERE p.id=p_plan_id AND (p.is_active OR (p.id='premium' AND private.fc_billing_enabled())) AND auth.role()='service_role'
$$;
REVOKE EXECUTE ON FUNCTION public.fc_subscription_plan_quote(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fc_subscription_plan_quote(text) TO service_role;