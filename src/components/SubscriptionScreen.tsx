import { useBillingTier } from '../lib/billingTier';
import './SubscriptionScreen.css';
import { MobileMoneyFailureMessage } from './MobileMoneyFailureMessage';
import { SavedMobileMoneyNumber, rememberMobileMoneyNumber } from './SavedMobileMoneyNumber';
import { MobileMoneyApprovalHelp } from './MobileMoneyApprovalHelp';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import {
  fetchActiveSubscriptionPlan,
  fetchPanelImageSetting,
  fetchUserMobileMoneyPayments,
  getSubscriptionStatus,
  startSubscriptionCheckout,
  verifyCampayPayment,
  type CampayPaymentResult,
  type SubscriptionPlan,
} from '../lib/queries';
import type { PanelImageSetting } from '../lib/types';
import { formatXaf } from '../lib/utils';
import { PanelImageBackdrop } from './PanelImageBackdrop';
import { CountryPhoneInput } from './CountryPhoneInput';
import { phoneNumberForCountry } from '../lib/profileOptions';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Crown,
  Gem,
  Ticket,
  CreditCard,
  Loader2,
  Lock,
  RefreshCw,
  Smartphone,
} from 'lucide-react';

const PlayerNumberPicker = lazy(() => import('./PlayerNumberPicker').then((module) => ({
  default: module.PlayerNumberPicker,
})));

export type SubscriptionStatusView = {
  status: string;
  trial_ends_at: string | null;
  current_period_end: string | null;
  is_paid: boolean;
};

type PaymentMethod = 'mtn_momo' | 'orange_money';

interface SubscriptionScreenProps {
  subStatus?: SubscriptionStatusView | null;
  onActivated?: (status: SubscriptionStatusView) => Promise<void> | void;
}


type PaidPlanId = 'monthly' | 'premium';
const MEMBERSHIP_TICKETS = [
  {
    id: 'free', title: 'Free', price: '0', icon: Ticket,
    benefits: ['Daily games and tents', 'Write your own insights', 'Tournament entry · 200 XAF'],
  },
  {
    id: 'monthly', title: 'Standard', price: '2,000', icon: Gem,
    benefits: ['All Free benefits', 'Tournaments included', 'Did You Know, community insights and questions', '50% off Market purchases for yourself'],
  },
  {
    id: 'premium', title: 'Premium', price: '5,000', icon: Crown,
    benefits: ['All Standard benefits', 'Cheap relics free for yourself', '75% off expensive relics for yourself', 'Your FCX ticket · 2,500 XAF', '3 daily + 1 weekly freezer each month'],
  },
] as const;
const PLAN_RANK = { free: 0, monthly: 1, premium: 2 } as const;

const CONFIRMED_STATUSES = new Set(['confirmed', 'successful', 'success', 'completed', 'granted']);
const RECOVERABLE_PAYMENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

export function SubscriptionGate({ onSubscribe }: { onSubscribe: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center animate-fade-in">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-coral-soft">
        <Lock size={32} className="text-coral" />
      </div>
      <h2 className="mb-2 font-display text-xl font-semibold text-ink">Subscription required</h2>
      <p className="mb-6 max-w-md text-sm text-stone">
        Keep playing daily games and taking part in your tent for free. Upgrade to unlock community insights, Did You Know, and more membership benefits.
      </p>
      <button onClick={onSubscribe} className="btn-primary">
        <CreditCard size={16} /> Open Subscription
      </button>
    </div>
  );
}

export function SubscriptionScreen({ subStatus, onActivated }: SubscriptionScreenProps) {
  const { profile, role } = useAuth();
  const tier = useBillingTier();
  const [planId, setPlanId] = useState<PaidPlanId | null>(null);
  const [recovering, setRecovering] = useState(true);
  const checkoutRef = useRef<HTMLElement | null>(null);
  const [fetchedStatus, setFetchedStatus] = useState<SubscriptionStatusView | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);
  const [panelImage, setPanelImage] = useState<PanelImageSetting | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('mtn_momo');
  const [phone, setPhone] = useState('');
  const [payment, setPayment] = useState<CampayPaymentResult | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paymentRef = useRef<CampayPaymentResult | null>(null);
  const pollingStartedAtRef = useRef(0);
  const checkPaymentRef = useRef<((showErrors?: boolean) => Promise<boolean>) | null>(null);

  useEffect(() => {
    paymentRef.current = payment;
  }, [payment]);

  useEffect(() => {
    let cancelled = false;
    void fetchPanelImageSetting('subscription', ['all', 'cadets', 'sentries', 'instructors'])
      .then(image => { if (!cancelled) setPanelImage(image); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!planId) { setLoadingPlan(false); return; }
    let cancelled = false;
    setLoadingPlan(true);
    setPlan(null);
    void fetchActiveSubscriptionPlan(planId).then(activePlan => {
      if (!cancelled) setPlan(activePlan);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(errorMessage(reason, 'Subscription checkout is unavailable right now.'));
    }).finally(() => {
      if (!cancelled) setLoadingPlan(false);
    });
    return () => { cancelled = true; };
  }, [planId]);

  useEffect(() => {
    if (planId) checkoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [planId]);

  useEffect(() => {
    if (!profile || subStatus !== undefined) return;
    let cancelled = false;
    void getSubscriptionStatus(profile.id)
      .then((status) => { if (!cancelled) setFetchedStatus(status); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [profile, subStatus]);

  const finishActivation = useCallback(async () => {
    if (!profile) return;
    const status = await getSubscriptionStatus(profile.id);
    setFetchedStatus(status);
    if (status.status === 'active') {
      setPayment((current) => current ? {
        ...current,
        status: 'confirmed',
        message: 'Payment confirmed. Your Full Circle subscription is active.',
      } : current);
      window.dispatchEvent(new Event('full-circle:billing-changed'));
      await onActivated?.(status);
    }
  }, [onActivated, profile]);

  const checkPayment = useCallback(async (showErrors = true) => {
    const activePayment = paymentRef.current;
    if (!profile || !activePayment) return false;
    setChecking(true);
    try {
      const references = Array.from(new Set([
        activePayment.reference.startsWith('fp_') ? null : activePayment.provider_reference,
        activePayment.reference,
      ].filter(Boolean))) as string[];
      for (const reference of references) {
        await verifyCampayPayment(reference).catch(() => null);
      }
      const payments = await fetchUserMobileMoneyPayments(profile.id);
      const activeReferences = new Set([
        activePayment.reference,
        activePayment.provider_reference,
      ].map((value) => String(value || '').trim()).filter(Boolean));
      const stored = payments.find((item) => [
        item.id,
        item.reference,
        item.external_reference,
        item.provider_reference,
      ].some((value) => {
        const reference = String(value || '').trim();
        return Boolean(reference) && (activeReferences.has(reference) || reference === activePayment.payment_id);
      }));
      if (!stored || paymentRef.current?.reference !== activePayment.reference) return false;

      setPayment((current) => current?.reference === activePayment.reference && current.status === 'pending' ? {
        ...current,
        status: stored.status,
        provider_reference: stored.provider_reference,
        message: stored.status === 'confirmed'
          ? 'Payment confirmed. Your Full Circle subscription is active.'
          : stored.status === 'rejected'
            ? stored.rejection_reason || 'The payment was not confirmed.'
            : current.checkout_url ? 'Complete your payment on Fapshi, then check its status here.'
              : 'Payment confirmation is pending.',
      } : current);
      if (stored.status === 'confirmed') {
        await finishActivation();
        return true;
      }
      return false;
    } catch (reason: unknown) {
      if (showErrors) setError(errorMessage(reason, 'Could not check the payment yet.'));
      return false;
    } finally {
      setChecking(false);
    }
  }, [finishActivation, profile]);

  useEffect(() => { checkPaymentRef.current = checkPayment; }, [checkPayment]);

  useEffect(() => {
    if (!profile) return;
    setRecovering(true);
    let cancelled = false;

    const recoverRecentCheckout = async () => {
      try {
        const payments = await fetchUserMobileMoneyPayments(profile.id);
        if (cancelled) return;
        const recentSubscription = payments.find((item) => (
          item.purchase_kind === 'subscription'
          && Date.now() - new Date(item.created_at).getTime() <= RECOVERABLE_PAYMENT_AGE_MS
          && item.status === 'pending'
        ));
        if (!recentSubscription) return;

        const recovered: CampayPaymentResult = {
          status: recentSubscription.status,
          payment_id: recentSubscription.id,
          reference: recentSubscription.reference || recentSubscription.external_reference || recentSubscription.id,
          provider_reference: recentSubscription.provider_reference,
          payment_method: recentSubscription.payment_method || undefined,
          amount_local: recentSubscription.amount_local,
          currency_code: recentSubscription.currency_code,
          provider: recentSubscription.provider,
          operator: recentSubscription.operator,
          ussd_code: recentSubscription.ussd_code,
          checkout_url: recentSubscription.fapshi_checkout_url,
          message: recentSubscription.status === 'confirmed'
            ? 'Payment confirmed. Restoring your subscription access.'
            : 'Checking your recent mobile money approval.',
        };
        setPlanId(Number(recentSubscription.amount_local) === 5000 ? 'premium' : 'monthly');
        paymentRef.current = recovered;
        pollingStartedAtRef.current = Date.now();
        setPayment(recovered);
        await checkPaymentRef.current?.(false);
      } catch {
        // A manual payment check remains available if recovery is temporarily offline.
      } finally {
        if (!cancelled) setRecovering(false);
      }
    };

    void recoverRecentCheckout();
    return () => { cancelled = true; };
  }, [profile?.id]);

  useEffect(() => {
    const activePayment = paymentRef.current;
    if (!profile || !activePayment || activePayment.status === 'rejected' || CONFIRMED_STATUSES.has(String(activePayment.status).toLowerCase())) return;
    if (!pollingStartedAtRef.current) pollingStartedAtRef.current = Date.now();
    const interval = window.setInterval(() => {
      if (Date.now() - pollingStartedAtRef.current > 15 * 60_000) {
        window.clearInterval(interval);
        return;
      }
      void checkPayment(false);
    }, activePayment.reference.startsWith('fp_') ? (activePayment.checkout_url ? 15_000 : 16_000) : 4500);
    return () => window.clearInterval(interval);
  }, [checkPayment, payment?.reference, payment?.status, profile]);

  useEffect(() => {
    if (!profile) return;
    const channel = supabase
      .channel(`subscription_checkout_${profile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mobile_money_payments', filter: `user_id=eq.${profile.id}` },
        (payload) => {
          const updated = payload.new as { reference?: string; status?: string };
          const active = paymentRef.current;
          if (active?.reference.startsWith('fp_') &&
              (updated.reference !== active.reference || !['confirmed', 'rejected'].includes(updated.status ?? ''))) return;
          void checkPayment(false);
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [checkPayment, profile]);

  const startCheckout = async () => {
    if (!profile || !planId || !plan || plan.id !== planId || recovering || submitting || paymentRef.current?.status === 'pending') return;
    const normalizedPhone = phoneNumberForCountry(phone, profile.country_code);
    if (plan.payment_provider !== 'fapshi' && normalizedPhone.replace(/\D/g, '').length < 9) {
      setError('Enter the mobile money phone number that will approve the payment.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setPayment(null);
    paymentRef.current = null;
    pollingStartedAtRef.current = 0;
    try {
      const result = await startSubscriptionCheckout(
        plan.id,
        profile.id,
        plan.payment_provider === 'fapshi' ? 'fapshi_hosted' : method,
        plan.payment_provider === 'fapshi' ? '' : normalizedPhone,
        plan.amount_xaf,
        profile.email || undefined,
        profile.display_name || undefined,
      );
      if (plan.payment_provider === 'fapshi_direct' && result.status === 'pending') {
        rememberMobileMoneyNumber(profile.id, method, normalizedPhone);
      }
      paymentRef.current = result;
      pollingStartedAtRef.current = Date.now();
      setPayment(result);
      if (CONFIRMED_STATUSES.has(String(result.status).toLowerCase())) {
        await finishActivation();
      } else if (plan.payment_provider === 'fapshi_direct' && result.status === 'pending') {
        void checkPayment(false);
      }
    } catch (reason: unknown) {
      setError(errorMessage(reason, 'Could not start the subscription payment.'));
    } finally {
      setSubmitting(false);
    }
  };

  const effectiveStatus = subStatus ?? fetchedStatus;
  const isActive = effectiveStatus?.status === 'active';
  const accessActive = role === 'instructor'
    || effectiveStatus?.status === 'grace'
    || (effectiveStatus?.status === 'trial' && (!effectiveStatus.trial_ends_at || new Date(effectiveStatus.trial_ends_at).getTime() > Date.now()))
    || (effectiveStatus?.status === 'active' && (!effectiveStatus.current_period_end || new Date(effectiveStatus.current_period_end).getTime() > Date.now()));
  const confirmed = !!payment && CONFIRMED_STATUSES.has(String(payment.status).toLowerCase());
  const awaitingDirectApproval = payment?.status === 'pending' && payment.reference.startsWith('fp_')
    && (payment.payment_method === 'mtn_momo' || payment.payment_method === 'orange_money') && !payment.checkout_url;
  const currentPlan = tier === 'premium' ? 'premium' : tier === 'standard' || (tier === 'legacy' && accessActive) ? 'monthly' : 'free';
  const currentTicket = MEMBERSHIP_TICKETS.find(ticket => ticket.id === currentPlan)!;
  const CurrentIcon = currentTicket.icon;
  const pending = payment?.status === 'pending';
  const selectionLocked = recovering || submitting || pending;
  const selectedTicket = MEMBERSHIP_TICKETS.find(ticket => ticket.id === planId);
  const selectedIsUpgrade = !!planId && PLAN_RANK[planId] > PLAN_RANK[currentPlan];
  function chooseTicket(id: PaidPlanId) {
    if (selectionLocked || PLAN_RANK[id] < PLAN_RANK[currentPlan]) return;
    if (id !== planId) { setPlan(null); setPlanId(id); }
    setError(null);
    setPayment(null);
    paymentRef.current = null;
    checkoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  const trialEnd = effectiveStatus?.trial_ends_at ? new Date(effectiveStatus.trial_ends_at) : null;
  const periodEnd = effectiveStatus?.current_period_end ? new Date(effectiveStatus.current_period_end) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5 animate-fade-in">
      <section className="membership-hero" data-artwork-theme="night">
        <PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={30} />
        <div className="membership-hero-content">
          <p className="membership-eyebrow">Full Circle membership</p>
          <div className="membership-hero-row">
            <div>
              <h2>Your ticket</h2>
              <div className="membership-current-label"><CurrentIcon size={17} aria-hidden="true" /> {currentTicket.title} member</div>
              <p className="membership-status">
                {currentPlan === 'free' ? 'Free access · No monthly fee'
                  : effectiveStatus?.status === 'trial' && trialEnd ? 'Complimentary access through ' + trialEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                  : isActive && periodEnd ? 'Subscription access through ' + periodEnd.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                  : 'Membership active'}
              </p>
            </div>
            <div className="membership-emblem" aria-hidden="true"><CurrentIcon size={32} strokeWidth={1.3} /></div>
          </div>
        </div>
      </section>

      <section aria-labelledby="ticket-options">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h3 id="ticket-options" className="font-display text-xl font-semibold text-ink">Membership tickets</h3>
          <span className="text-xs text-stone">Monthly access</span>
        </div>
        <div className="membership-tickets">
          {MEMBERSHIP_TICKETS.filter(ticket => tier !== 'legacy' || ticket.id !== 'premium').map(ticket => {
            const current = ticket.id === currentPlan;
            const lower = PLAN_RANK[ticket.id] < PLAN_RANK[currentPlan];
            const selected = planId === ticket.id;
            const Icon = ticket.icon;
            return (
              <article key={ticket.id} className={`membership-ticket membership-ticket--${ticket.id}${selected ? ' membership-ticket--selected' : ''}`}>
                <div className="membership-ticket-head">
                  <span className="membership-ticket-icon"><Icon size={22} strokeWidth={1.65} aria-hidden="true" /></span>
                  {current && <span className="membership-ticket-state"><Check size={12} /> Current</span>}
                </div>
                <h4>{ticket.title}</h4>
                <div className="membership-price"><strong>{ticket.price}</strong><span>XAF{ticket.id !== 'free' && ' / mo'}</span></div>
                <div className="membership-perforation" aria-hidden="true" />
                <ul className="membership-benefits">
                  {ticket.benefits.map(benefit => <li key={benefit}><Check size={15} strokeWidth={2} aria-hidden="true" /><span>{benefit}</span></li>)}
                </ul>
                {ticket.id === 'free' || lower ? (
                  <div className="membership-ticket-included">{current ? 'Your current ticket' : 'Included in your membership'}</div>
                ) : (
                  <button type="button" disabled={selectionLocked || (selected && !!confirmed)} aria-pressed={selected} onClick={() => chooseTicket(ticket.id as PaidPlanId)} className="membership-ticket-action">
                    {selected ? (pending ? 'Payment in progress' : confirmed ? 'Payment confirmed' : 'Selected') : current ? 'Renew ' + ticket.title : 'Upgrade to ' + ticket.title}
                    {selected ? <Check size={16} /> : <ArrowUpRight size={17} />}
                  </button>
                )}
              </article>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-stone">Market discounts apply to your own purchases only. Gifts keep their normal price; paid cash purchases respect the Fapshi minimum.</p>
      </section>

      {planId && <section ref={checkoutRef} className="card p-5 sm:p-6" aria-labelledby="membership-checkout">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone">{selectedIsUpgrade ? 'Upgrade membership' : 'Renew membership'}</p>
            <h3 id="membership-checkout" className="font-display text-xl font-semibold text-ink">{selectedTicket?.title} ticket</h3>
          </div>
          <div className="text-right">
            <p className="font-display text-xl font-bold text-ink">{formatXaf(pending && payment?.amount_local ? payment.amount_local : plan?.amount_xaf ?? Number(selectedTicket?.price.replace(/,/g, '') ?? 0))}</p>
            <p className="text-xs text-stone">{plan?.duration_days ?? 31} days</p>
          </div>
        </div>
        {plan?.checkout_mode === 'demo' && <p className="mt-2 text-xs text-gold">CamPay demo</p>}
        <div className="my-4 border-t border-border" />
        <h4 className="font-display font-semibold text-ink">Pay with Mobile Money</h4>
        {!pending && !confirmed && (plan?.payment_provider === 'fapshi' ? (
          <p className="mt-3 text-sm text-stone">Pay with MTN MoMo or Orange Money on Fapshi.</p>
        ) : <>
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-1.5">
          {([
            ['mtn_momo', 'MTN MoMo'],
            ['orange_money', 'Orange Money'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMethod(id)}
              className={`flex min-h-10 items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition-colors ${method === id ? 'border-gold/45 bg-gold-soft text-ink' : 'border-transparent text-stone hover:border-border'}`}
            >
              <Smartphone size={15} /> {label}
            </button>
          ))}
        </div>

        <label className="mt-4 block text-xs font-semibold text-stone" htmlFor="subscription-phone">Mobile money number</label>
        <CountryPhoneInput
          id="subscription-phone"
          countryCode={profile?.country_code}
          value={phone}
          onChange={setPhone}
          className="mt-1.5 w-full"
        />
        {plan?.payment_provider === 'fapshi_direct' && (
          <SavedMobileMoneyNumber userId={profile?.id} method={method} onSelect={setPhone} />
        )}
        </>)}

        {error && <div className="mt-4 rounded-lg border border-coral/30 bg-coral-soft px-3 py-2.5 text-sm text-coral" role="alert">{error === 'Insufficient funds.' || error === 'Payment approval expired.' ? <MobileMoneyFailureMessage reason={error} /> : error}</div>}
        {payment && (
          <div className={`mt-4 rounded-lg border px-3 py-3 text-sm ${confirmed ? 'border-moss/35 bg-moss/10 text-moss' : payment.status === 'rejected' ? 'border-coral/35 bg-coral-soft text-coral' : 'border-gold/30 bg-gold-soft text-ink'}`}>
            <div className="flex items-start gap-2">
              {confirmed ? <CheckCircle2 size={17} className="mt-0.5 shrink-0" /> : <Smartphone size={17} className="mt-0.5 shrink-0" />}
              <div className="min-w-0">
                <p className="font-semibold">{confirmed ? 'Payment complete · Subscription active' : payment.status === 'rejected' ? 'Payment unsuccessful' : payment.checkout_url ? 'Fapshi checkout ready' : 'Payment pending'}</p>
                {awaitingDirectApproval ? <MobileMoneyApprovalHelp key={payment.reference} method={payment.payment_method} startedAt={payment.approval_started_at} onTimeout={() => void checkPayment(false)} /> : (
                  <p className="mt-0.5 text-xs opacity-80">{payment.status === 'rejected' && payment.reference.startsWith('fp_')
                    ? <MobileMoneyFailureMessage reason={payment.message} approvalStartedAt={payment.approval_started_at} />
                    : payment.message || 'Approve the prompt on your phone.'}</p>
                )}
                <p className="mt-1 truncate text-[10px] opacity-60">Reference: {payment.reference}</p>
              </div>
            </div>
          </div>
        )}

        {payment?.checkout_url && !confirmed && payment.status === 'pending' && (
          <a className="btn-primary mt-4 w-full justify-center" href={payment.checkout_url} target="_blank" rel="noopener noreferrer">
            <CreditCard size={16} /> Open Fapshi Checkout
          </a>
        )}
        <button
          type="button"
          onClick={startCheckout}
          disabled={recovering || loadingPlan || submitting || !plan || plan.id !== planId || pending || confirmed}
          className="btn-primary mt-4 w-full justify-center disabled:opacity-50"
        >
          {loadingPlan || submitting ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
          {submitting ? 'Sending payment request…' : confirmed ? 'Payment confirmed' : pending ? 'Payment pending' : selectedIsUpgrade ? 'Pay & upgrade' : 'Pay & renew'}
        </button>
        {payment && !confirmed && payment.status !== 'rejected' && (
          <button
            type="button"
            onClick={() => void checkPayment(true)}
            disabled={checking}
            className="btn-secondary mt-2 w-full justify-center disabled:opacity-50"
          >
            {checking ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            Check Payment
          </button>
        )}
        {!pending && <button type="button" onClick={() => { setPlanId(null); setPlan(null); setError(null); setPayment(null); paymentRef.current = null; }} disabled={submitting} className="btn-secondary mt-2 w-full justify-center">{confirmed ? 'Done' : 'Back to tickets'}</button>}
      </section>}

      <Suspense fallback={<div className="card flex items-center justify-center gap-2 p-6 text-xs text-stone"><Loader2 size={16} className="animate-spin" /> Loading player numbers...</div>}>
        <PlayerNumberPicker accessActive={Boolean(accessActive)} />
      </Suspense>
    </div>
  );
}
