CREATE OR REPLACE FUNCTION private.refresh_streak_after_level_one_pass() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.narrative_date = timezone('Africa/Douala', now())::date AND NEW.status='passed' AND NEW.level>=1 AND NEW.completed_at < ((NEW.narrative_date + time '21:00') AT TIME ZONE 'Africa/Douala') THEN
    PERFORM public.record_streak_achievement_day(NEW.user_id,NEW.narrative_date);
    PERFORM public.synchronize_daily_record_streak_valid(NEW.user_id,NEW.narrative_date);
    PERFORM public.refresh_user_streak_snapshot(NEW.user_id);
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS refresh_streak_after_level_one_pass ON public.game_attempts;
CREATE TRIGGER refresh_streak_after_level_one_pass AFTER INSERT OR UPDATE OF status,completed_at ON public.game_attempts FOR EACH ROW WHEN (NEW.status='passed' AND NEW.level>=1) EXECUTE FUNCTION private.refresh_streak_after_level_one_pass();
