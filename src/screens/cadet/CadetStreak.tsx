import { ContextRelicShop } from '../../components/ContextRelicShop';
import { useState, useEffect, useCallback } from 'react';
import { useBillingTier,tierPrice } from '../../lib/billingTier';
import { useAuth } from '../../context/AuthContext';
import { StatCard, SectionHeader, EmptyState } from '../../components/AppShell';
import { LaurelWreath, MeanderBorder } from '../../components/AncientMotifs';
import { supabase } from '../../lib/supabase';
import { fetchDailyRecords, fetchStrictStreak } from '../../lib/queries';
import { getRemovalState, getDayType, formatShortDate, cn, isWeekdayValid, visibleStreakFreezersForCurrentWeek } from '../../lib/utils';
import { getPersonalTodayISODate as getTodayISODate, getPersonalClock as getAppClock, getPersonalDateDaysAgoISO as getDateDaysAgoISO } from '../../lib/personalDeadlineClock';
import type { DailyRecord, RemovalState, StreakInfo } from '../../lib/types';
import {
  Flame, Calendar, TrendingUp, AlertTriangle, ShieldCheck, XCircle,
  CheckCircle2, MinusCircle, Award, Snowflake, Loader2, Coins,
} from 'lucide-react';
import { fetchStreakFreezers, purchaseDailyFreezer, purchaseWeeklyFreezer } from '../../lib/queries';
import { FREEZER_DAILY_COST, FREEZER_WEEKLY_COST, RELIC_SLUGS, MORNING_CALL_REWARD_DENARII, MEDITATION_REWARD_DENARII } from '../../lib/constants';
import type { StreakFreezer } from '../../lib/types';

const REMOVAL_STATE_INFO: Record<
  RemovalState,
  {
    label: string;
    badgeClass: string;
    icon: typeof Flame;
    desc: string;
    tint: string;
    border: string;
    iconColor: string;
  }
> = {
  active: {
    label: 'Active',
    badgeClass: 'badge badge-moss',
    icon: ShieldCheck,
    desc: 'You are in good standing. Keep up the daily rhythm.',
    tint: 'rgba(107,142,90,0.08)',
    border: 'rgba(107,142,90,0.30)',
    iconColor: '#6B8E5A',
  },
  at_risk: {
    label: 'At Risk',
    badgeClass: 'badge badge-brass',
    icon: AlertTriangle,
    desc: 'Early warning: you have missed 3 consecutive days. Resume today to return to Active.',
    tint: 'rgba(201,162,39,0.08)',
    border: 'rgba(201,162,39,0.30)',
    iconColor: '#C9A227',
  },
  flagged: {
    label: 'Flagged for Removal',
    badgeClass: 'badge badge-roman',
    icon: AlertTriangle,
    desc: 'You have crossed a removal threshold (5 consecutive or 10 cumulative misses). Contact your sentry.',
    tint: 'rgba(184,85,62,0.10)',
    border: 'rgba(184,85,62,0.35)',
    iconColor: '#B8553E',
  },
  removed: {
    label: 'Removed',
    badgeClass: 'badge badge-neutral',
    icon: XCircle,
    desc: 'You have been removed from the program. Contact an instructor to appeal.',
    tint: 'rgba(154,139,114,0.08)',
    border: 'rgba(154,139,114,0.30)',
    iconColor: '#9A8B72',
  },
};

function displayedRecordValidity(record: DailyRecord): boolean | null {
  if (record.day_type !== 'sunday') return isWeekdayValid(record);
  if (record.streak_valid === true) return true;
  if (record.streak_valid === null && record.sunday_reading_opened_at) return true;
  return null;
}

export function CadetStreak({ refreshKey = 0 }: { refreshKey?: number }) {
  const { profile, role } = useAuth();
  const tier=useBillingTier();
  const dailyCost=tierPrice(tier,FREEZER_DAILY_COST,true);
  const weeklyCost=tierPrice(tier,FREEZER_WEEKLY_COST,true);
  const [records, setRecords] = useState<DailyRecord[]>([]);
  const [freezers, setFreezers] = useState<StreakFreezer[]>([]);
  const [denariiBalance, setDenariiBalance] = useState(0);
  const [streakData, setStreakData] = useState<{ current_streak: number; longest_streak: number; consecutive_inactive: number; cumulative_inactive: number } | null>(null);
  const [purchasing, setPurchasing] = useState<'daily' | 'weekly' | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (showLoading = true) => {
    if (!profile) { setLoading(false); return; }
    if (showLoading) setLoading(true);
    try {
      const [recs, frz, bal, strict] = await Promise.allSettled([
        fetchDailyRecords(profile.id),
        fetchStreakFreezers(profile.id),
        supabase.rpc('get_user_denarii_total', { p_user_id: profile.id }),
        fetchStrictStreak(profile.id),
      ]);
      setRecords(recs.status === 'fulfilled' ? recs.value : []);
      setFreezers(frz.status === 'fulfilled' ? frz.value : []);
      const confirmedBalance = bal.status === 'fulfilled' && !bal.value.error && bal.value.data !== null
        && Number.isFinite(Number(bal.value.data)) ? Number(bal.value.data) : undefined;
      if (confirmedBalance !== undefined) setDenariiBalance(confirmedBalance);
      setStreakData(strict.status === 'fulfilled' ? strict.value : null);
      if (strict.status === 'fulfilled') {
        window.dispatchEvent(new CustomEvent('full-circle-toolbar-stats', {
          detail: {
            userId: profile.id,
            ...(confirmedBalance !== undefined ? { denarii: confirmedBalance } : {}),
            streak: strict.value.current_streak,
          },
        }));
      }
    } catch (e) { console.error('Streak load error:', e); }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 animate-fade-in">
        <div className="text-center space-y-3">
          <LaurelWreath size={32} className="text-brass mx-auto opacity-60" />
          <p className="text-stone eyebrow">Loading your streak…</p>
        </div>
      </div>
    );
  }

  const appClock = getAppClock();
  const monthPrefix = appClock.date.slice(0, 7);
  const volumeThisMonth = records.filter((r) => {
    return r.record_date.startsWith(monthPrefix) && r.streak_valid === true;
  }).length;
  const streak: StreakInfo = {
    current_streak: streakData?.current_streak ?? 0,
    longest_streak: streakData?.longest_streak ?? 0,
    consecutive_inactive: streakData?.consecutive_inactive ?? 0,
    cumulative_inactive: streakData?.cumulative_inactive ?? 0,
    removal_state: getRemovalState(streakData?.consecutive_inactive ?? 0, streakData?.cumulative_inactive ?? 0),
    volume_this_month: volumeThisMonth,
  };
  const stateInfo = REMOVAL_STATE_INFO[streak.removal_state as RemovalState];
  const StateIcon = stateInfo.icon;
  const stateDescription = role === 'sentry' && streak.removal_state === 'flagged'
    ? 'You have crossed a removal threshold (5 consecutive or 10 cumulative misses). Contact an instructor.'
    : stateInfo.desc;

  // Build last 14 days view
  const last14: {
    date: string;
    record?: DailyRecord;
    dayType: string;
    valid: boolean | null;
  }[] = [];
  for (let i = 13; i >= 0; i--) {
    const date = getDateDaysAgoISO(i);
    const dt = getDayType(date);
    const rec = records.find(
      (r) => r.record_date === date,
    );
    let valid: boolean | null = null;
    if (dt === 'sunday') {
      if (rec) valid = displayedRecordValidity(rec);
    }
    else if (rec) valid = isWeekdayValid(rec);
    last14.push({ date, record: rec, dayType: dt, valid });
  }

  // Determine if a day is in the future (for cell styling)
  const todayISO = getTodayISODate();

  return (
    <div className="space-y-5 animate-fade-in">
      {profile && <ContextRelicShop userId={profile.id} activateOwned label="Streak relics"
        slugs={[RELIC_SLUGS.SIMONS_PURSE, RELIC_SLUGS.THIEVES_REQUEST, RELIC_SLUGS.REDEMPTION_COIN]}
        onChanged={() => void load(false)} />}

      {/* ── Removal state banner ── */}
      <div
        className="card p-4 flex items-start gap-4"
        style={{
          background: stateInfo.tint,
          borderColor: stateInfo.border,
        }}
      >
        <div
          className="w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0"
          style={{ background: stateInfo.tint }}
        >
          <StateIcon size={24} style={{ color: stateInfo.iconColor }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="eyebrow">Standing</span>
            <span className={stateInfo.badgeClass}>{stateInfo.label}</span>
          </div>
          <p className="text-sm text-stone">{stateDescription}</p>
        </div>
      </div>

      {/* ── Streak stats ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="card p-4 card-hover">
          <div className="flex items-start justify-between">
            <div>
              <p className="eyebrow">Current Streak</p>
              <div className="flex items-baseline gap-1.5 mt-1">
                <p className="font-display text-2xl font-semibold text-ink">
                  {streak.current_streak}
                </p>
                <span className="text-xs text-stone">days</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <LaurelWreath
                size={18}
                className="text-brass opacity-70"
              />
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background: 'rgba(184,85,62,0.15)' }}
              >
                <Flame size={18} color="#B8553E" />
              </div>
            </div>
          </div>
        </div>

        <StatCard
          icon={TrendingUp}
          label="Longest Streak"
          value={streak.longest_streak}
          sublabel="personal best"
          color="#C9A227"
        />
        <StatCard
          icon={Calendar}
          label="Valid Days"
          value={streak.volume_this_month}
          sublabel="this month"
          color="#6B8E5A"
        />
        <StatCard
          icon={AlertTriangle}
          label="Cumulative Misses"
          value={streak.cumulative_inactive}
          sublabel="of 10 threshold"
          color="#B8553E"
        />
      </div>

      {/* ── Meander divider ── */}
      <MeanderBorder className="text-brass" />

      {/* ── Last 14 days calendar ── */}
      <div className="card p-5">
	        <SectionHeader
	          title="Last 14 Days"
	          subtitle="Brass = complete, roman = missed, stone = pending or Sunday rest day"
	        />
        <div className="grid grid-cols-7 gap-2">
          {last14.map((day, i) => {
            const isFuture = day.date > todayISO;
            return (
              <div key={i} className="text-center">
                <div
                  className={cn(
                    'aspect-square rounded-lg flex flex-col items-center justify-center text-xs font-medium transition-all border',
                    // Sunday frozen
                    day.valid === null &&
                      !isFuture &&
                      'bg-surface-2 text-stone/50 border-border',
                    // Valid day — brass
                    day.valid === true &&
                      'bg-brass/15 text-brass border-brass/30',
                    // Missed day — roman
                    day.valid === false &&
                      day.record &&
                      'bg-roman/10 text-roman border-roman/20',
                    // Missed & no record (unmarked) — faint roman
                    day.valid === false &&
                      !day.record &&
                      'bg-roman/5 text-roman/70 border-roman/10',
                    // Future day — surface-3
                    isFuture && 'bg-surface-3 text-stone/40 border-border',
                  )}
                >
                  <span className="text-[10px] uppercase opacity-70">
                    {formatShortDate(day.date).split(' ')[0]}
                  </span>
                  <span className="font-display font-semibold">
                    {Number(day.date.slice(-2))}
                  </span>
                </div>
                <span className="text-[10px] text-stone mt-0.5 block">
                  {day.dayType === 'sunday' ? (
                    'Sun'
                  ) : day.valid === true ? (
                    <CheckCircle2
                      size={12}
                      className="inline text-brass"
                    />
                  ) : day.valid === false ? (
                    <XCircle size={12} className="inline text-roman" />
                  ) : (
                    <MinusCircle
                      size={12}
                      className="inline text-stone/40"
                    />
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Streak Freezers ── */}
      <div className="card p-5">
        <SectionHeader
          title="Streak Freezers"
          subtitle="Protect your streak after an absent day"
        />
        <div className="grid sm:grid-cols-2 gap-4 mt-4">
          {/* Daily freezer — denarii */}
          <div className="p-4 rounded-lg border border-border bg-surface-2">
            <div className="flex items-center gap-2 mb-2">
              <Snowflake size={20} className="text-brass" />
              <h4 className="font-display font-semibold text-ink text-sm">Daily Freezer</h4>
            </div>
            <p className="text-xs text-stone mb-3">
              Costs {dailyCost} denarii. Protects your streak for one missed day.
            </p>
            <div className="flex items-center justify-between">
              <span className="text-xs text-stone flex items-center gap-1">
                <Coins size={12} className="text-gold" /> {denariiBalance} available
              </span>
              <button
                onClick={async () => {
                  if (denariiBalance < dailyCost) return;
                  setPurchasing('daily');
                  try {
                    await purchaseDailyFreezer(profile!.id);
                    await load();
                  } catch (e: any) {
                    alert(e.message || 'Failed to purchase freezer');
                  }
                  setPurchasing(null);
                }}
                disabled={denariiBalance < dailyCost || purchasing !== null}
                className="btn-primary text-xs disabled:opacity-50"
              >
                {purchasing === 'daily' ? <Loader2 size={12} className="animate-spin" /> : <Snowflake size={12} />} Buy ({dailyCost}Ø)
              </button>
            </div>
          </div>

          {/* Weekly freezer — denarii */}
          <div className="p-4 rounded-lg border border-border bg-surface-2">
            <div className="flex items-center gap-2 mb-2">
              <Snowflake size={20} className="text-royal" />
              <h4 className="font-display font-semibold text-ink text-sm">Weekly Freezer</h4>
            </div>
            <p className="text-xs text-stone mb-3">
              Costs {weeklyCost} denarii. Activates only when no daily freezer is ready.
            </p>
            <button
              onClick={async () => {
                if (!profile || denariiBalance < weeklyCost) return;
                setPurchasing('weekly');
                try {
                  await purchaseWeeklyFreezer(profile.id);
                  await load();
                } catch (e: any) {
                  alert(e.message || 'Failed to purchase weekly freezer');
                }
                setPurchasing(null);
              }}
              disabled={denariiBalance < weeklyCost || purchasing !== null}
              className="btn-primary text-xs w-full disabled:opacity-50"
            >
              {purchasing === 'weekly' ? <Loader2 size={12} className="animate-spin" /> : <Snowflake size={12} />} Buy ({weeklyCost}Ø)
            </button>
          </div>
        </div>

        {visibleStreakFreezersForCurrentWeek(freezers,todayISO).length > 0 && (
          <div className="mt-4 pt-4 border-t border-border">
            <p className="text-xs font-medium text-stone mb-2">Your freezers:</p>
            <div className="flex flex-wrap gap-2">
              {visibleStreakFreezersForCurrentWeek(freezers,todayISO).map((f) => (
                <span
                  key={f.id}
                  className={`badge text-[10px] ${f.used_at || f.applied_to_date ? 'badge-neutral' : 'badge-brass'}`}
                >
                  <Snowflake size={10} className="mr-1" />
                  {f.freezer_type === 'daily' ? 'Daily' : 'Weekly'} · {f.used_at ? 'Used' : f.applied_to_date ? 'Applied' : 'Available'}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── How streaks work ── */}
      <div className="card p-5">
        <SectionHeader title="How Streaks Work" />
        {appClock.pending && <p className="text-xs text-stone">Your device timezone change will take effect at the next safe day boundary, so the current streak day is preserved.</p>}
        <div className="space-y-3 text-sm text-stone">
          <div className="flex gap-3">
            <CheckCircle2
              size={16}
              className="text-moss flex-shrink-0 mt-0.5"
	            />
	            <p>
	              <strong className="text-ink">Daily Streak:</strong> Complete any one: submit meditation or pass at least one Daily Game level before 9 PM, or write at least three insights totaling 100 words before midnight. These deadlines use your device's local time.
	            </p>
	          </div>
	          <div className="flex gap-3">
	            <Coins
	              size={16}
	              className="text-gold flex-shrink-0 mt-0.5"
	            />
	            <p>
	              <strong className="text-ink">Morning Call Reward:</strong> When
	              your sentry marks you present, you receive {MORNING_CALL_REWARD_DENARII.toLocaleString('en-US')} denarii for that
	              day. The reward is only given once per day.
	            </p>
	          </div>
          <div className="flex gap-3">
            <Coins size={16} className="text-gold flex-shrink-0 mt-0.5" />
            <p><strong className="text-ink">Meditation Reward:</strong> Submit your daily meditation to earn {MEDITATION_REWARD_DENARII} Denarii, once per day.</p>
          </div>
          <div className="flex gap-3">
            <MinusCircle
              size={16}
              className="text-stone flex-shrink-0 mt-0.5"
            />
            <p>
              <strong className="text-ink">Morning call:</strong> Attendance earns Denarii, not a streak. Reading alone on other days does not earn a streak.
            </p>
          </div>
          <div className="flex gap-3">
            <Calendar size={16} className="text-brass flex-shrink-0 mt-0.5" />
            <p>
              <strong className="text-ink">Sunday Reading:</strong> Opening Today’s Reading before 9 PM in your device’s local time earns your daily streak. Not opening it is a rest day.
            </p>
          </div>
          <div className="flex gap-3">
            <Snowflake
              size={16}
              className="text-brass flex-shrink-0 mt-0.5"
            />
            <p>
              <strong className="text-ink">Freezers:</strong> A daily freezer
              (500 denarii) or weekly freezer (real money) protects your streak
              after an absent day. Simon's Purse protects
              your streak for 5 days of absence and supersedes freezers.
            </p>
          </div>
          <div className="flex gap-3">
            <Calendar
              size={16}
              className="text-royal flex-shrink-0 mt-0.5"
            />
            <p>
              <strong className="text-ink">Saturday Quiz:</strong> The Saturday
              quiz (9:00–9:30 AM) also qualifies for that day’s streak.
              Simon's Purse and freezers do <strong>not</strong> protect against
              a missed Saturday quiz.
            </p>
          </div>
          <div className="flex gap-3">
            <XCircle
              size={16}
              className="text-roman flex-shrink-0 mt-0.5"
            />
            <p>
              <strong className="text-ink">
                One miss = streak resets to zero.
              </strong>{' '}
              But you are only removed after 5 consecutive or 10 cumulative
              misses.
            </p>
          </div>
        </div>
      </div>

      {/* ── Full record history ── */}
      {records.length > 0 ? (
        <div className="card p-5">
          <SectionHeader
            title="Full History"
            subtitle={`${records.length} records`}
          />
          <div className="space-y-1 max-h-60 overflow-y-auto">
            {[...records].reverse().map((rec) => {
              const dt = getDayType(rec.record_date);
	              const valid = displayedRecordValidity(rec);
              return (
                <div
                  key={rec.id}
                  className="flex items-center justify-between text-sm py-2 px-2 rounded-lg hover:bg-surface-2 transition-colors"
                >
                  <span className="text-ink">
                    {formatShortDate(rec.record_date)}
                  </span>
                  <span className="text-xs text-stone uppercase">{dt}</span>
                  <span
                    className={cn(
                      'text-xs font-medium',
                      valid === null
                        ? 'text-stone/50'
                        : valid
                          ? 'text-moss'
                          : 'text-roman',
                    )}
                  >
                    {valid === null ? (dt === 'sunday' ? 'Rest day' : 'Pending') : valid ? 'Valid' : 'Missed'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={Award}
          title="No Records Yet"
          message="Your streak records will appear here once you complete streak activities."
        />
      )}
    </div>
  );
}
