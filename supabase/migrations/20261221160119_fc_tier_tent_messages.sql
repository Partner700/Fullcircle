ALTER POLICY "delete_own_tent_messages" ON public.tent_messages USING ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND (sender_id = auth.uid()));
ALTER POLICY "insert_own_tent_messages" ON public.tent_messages WITH CHECK ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND (sender_id = auth.uid()));
ALTER POLICY "select_own_tent_messages" ON public.tent_messages USING ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND ((sender_id = auth.uid()) OR (recipient_id = auth.uid())));
ALTER POLICY "tent_group_messages_insert_members" ON public.tent_group_messages WITH CHECK ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND (sender_id = auth.uid()) AND ((EXISTS ( SELECT 1
   FROM tent_members member
  WHERE ((member.tent_id = tent_group_messages.tent_id) AND (member.user_id = auth.uid())))) OR is_instructor(auth.uid())));
ALTER POLICY "tent_group_messages_select_members" ON public.tent_group_messages USING ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND ((EXISTS ( SELECT 1
   FROM tent_members member
  WHERE ((member.tent_id = tent_group_messages.tent_id) AND (member.user_id = auth.uid())))) OR is_instructor(auth.uid())));
ALTER POLICY "update_own_tent_messages" ON public.tent_messages USING ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND (recipient_id = auth.uid())) WITH CHECK ((public.get_my_billing_tier()<>'legacy' OR public.has_current_subscription_access(auth.uid())) AND (recipient_id = auth.uid()));