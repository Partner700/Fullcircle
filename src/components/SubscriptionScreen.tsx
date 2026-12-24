import { InternationalBenefitsPanel } from './InternationalBenefits';
import { useBillingTier } from '../lib/billingTier';
import { SUBSCRIPTION_REQUIRED_EVENT } from '../lib/commentInteractions';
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
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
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
  initialPlanId?: 'monthly'|'premium'|'international';
  subStatus?: SubscriptionStatusView | null;
  onActivated?: (status: SubscriptionStatusView) => Promise<void> | void;
}

const CONFIRMED_STATUSES = new Set(['confirmed', 'successful', 'success', 'completed', 'granted']);
const RECOVERABLE_PAYMENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

export function SubscriptionGate({ onSubscribe }: { onSubscribe: () => void }) {
  useEffect(()=>{const timer=window.setTimeout(()=>window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REQUIRED_EVENT,{detail:{feature:'This feature requires a subscription'}})),0);return()=>window.clearTimeout(timer);},[]);
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center animate-fade-in">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-coral-soft">
        <Lock size={32} className="text-coral" />
      </div>
      <h2 className="mb-2 font-display text-xl font-semibold text-ink">Subscription required</h2>
      <p className="mb-6 max-w-md text-sm text-stone">
        Reading and community duties remain available. Subscribe to open games, the Arena, quizzes, boards, awards, and the Market.
      </p>
      <button onClick={()=>{if(window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REQUIRED_EVENT,{cancelable:true,detail:{feature:'This feature requires a subscription'}})))onSubscribe();}} className="btn-primary">
        <CreditCard size={16} /> Open Subscription
      </button>
    </div>
  );
}

export function SubscriptionScreen({ subStatus, onActivated,initialPlanId='monthly' }: SubscriptionScreenProps) {
  const { profile, role } = useAuth();
  const tier = useBillingTier();
  const [planId,setPlanId]=useState(initialPlanId as string);
  const [fetchedStatus, setFetchedStatus] = useState<SubscriptionStatusView | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);
  const [panelImage, setPanelImage] = useState<PanelImageSetting | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('mtn_momo');
  const [phone, setPhone] = useState('');
  const [payment, setPayment] = useState<CampayPaymentResult | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paymentRef = useRef<CampayPaymentResult | null>(null);
  const pollingStartedAtRef = useRef(0);
  const recoveryUserRef = useRef<string | null>(null);

  useEffect(() => {
    paymentRef.current = payment;
  }, [payment]);

  useEffect(() => {
    let cancelled = false;
    setLoadingPlan(true);
    Promise.all([
      fetchActiveSubscriptionPlan(planId),
      fetchPanelImageSetting('subscription', ['all', 'cadets', 'sentries', 'instructors']).catch(() => null),
    ]).then(([activePlan, image]) => {
      if (cancelled) return;
      setPlan(activePlan);
      setPanelImage(image);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(errorMessage(reason, 'Subscription checkout is unavailable right now.'));
    }).finally(() => {
      if (!cancelled) setLoadingPlan(false);
    });
    return () => { cancelled = true; };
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

  useEffect(() => {
    if (!profile || recoveryUserRef.current === profile.id) return;
    recoveryUserRef.current = profile.id;
    let cancelled = false;

    const recoverRecentCheckout = async () => {
      try {
        const payments = await fetchUserMobileMoneyPayments(profile.id);
        if (cancelled) return;
        const recentSubscription = payments.find((item) => (
          item.purchase_kind === 'subscription'
          && Date.now() - new Date(item.created_at).getTime() <= RECOVERABLE_PAYMENT_AGE_MS
          && (item.status === 'pending' || item.status === 'confirmed')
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
        paymentRef.current = recovered;
        pollingStartedAtRef.current = Date.now();
        setPayment(recovered);
        if (recentSubscription.status === 'confirmed') await finishActivation();
        else await checkPayment(false);
      } catch {
        // A manual payment check remains available if recovery is temporarily offline.
      }
    };

    void recoverRecentCheckout();
    return () => { cancelled = true; };
  }, [checkPayment, finishActivation, profile]);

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
    if (!profile || !plan || submitting || (paymentRef.current?.reference.startsWith('fp_') && paymentRef.current.status === 'pending')) return;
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
  const confirmed = payment && CONFIRMED_STATUSES.has(String(payment.status).toLowerCase());
  const awaitingDirectApproval = payment?.status === 'pending' && payment.reference.startsWith('fp_')
    && (payment.payment_method === 'mtn_momo' || payment.payment_method === 'orange_money') && !payment.checkout_url;
  const trialEnd = effectiveStatus?.trial_ends_at ? new Date(effectiveStatus.trial_ends_at) : null;
  const periodEnd = effectiveStatus?.current_period_end ? new Date(effectiveStatus.current_period_end) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5 animate-fade-in">
      <section data-artwork-theme={(panelImage)?.url ? 'night' : undefined} className="card relative overflow-hidden p-6 text-center">
        <PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} />
        <div className="relative z-10">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-gold/25 bg-gold-soft">
            {isActive ? <ShieldCheck size={28} className="text-moss" /> : <CreditCard size={28} className="text-gold" />}
          </div>
          <h2 className="font-display text-2xl font-semibold text-ink">Full Circle Subscription</h2>
          <p className="mt-2 text-sm text-stone">
            {isActive && periodEnd && `Active through ${periodEnd.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.`}
            {effectiveStatus?.status === 'trial' && trialEnd && `Free trial through ${trialEnd.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`}
            {effectiveStatus?.status === 'expired' && 'Choose your mobile money network to restore full access.'}
            {!effectiveStatus && 'Choose your mobile money network to continue.'}
          </p>
          {plan && (
            <div className="mt-4 inline-flex flex-wrap items-baseline justify-center gap-x-2 gap-y-1 rounded-full border border-border-bright bg-surface/80 px-4 py-2 backdrop-blur-md">
              <span className="font-display text-xl font-bold text-ink">{formatXaf(plan.amount_xaf)}</span>
              <span className="text-xs text-stone">for {plan.duration_days} days</span>
              {plan.checkout_mode === 'demo' && (
                <span className="rounded-full border border-gold/30 bg-gold-soft px-2 py-0.5 text-[9px] font-bold uppercase text-gold">CamPay demo</span>
              )}
            </div>
          )}
        </div>
      </section>

      {tier !== 'legacy' && <section data-artwork-theme={panelImage?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-5">
        <PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} />
        <div className="relative z-10 space-y-3">
        <h3 className="font-display font-semibold text-ink">Choose your ticket</h3>
        <p className="text-sm text-stone">Current plan: {tier === 'international' ? 'International' : tier === 'premium' ? 'Premium' : tier === 'standard' ? 'Standard' : 'Free'}</p>
        <div className="grid gap-2">
          <div className="relative isolate overflow-hidden rounded-lg bg-surface border border-border p-3"><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} /><div className="relative z-10"><strong>Free · 0 XAF</strong><p className="text-xs text-stone">Tents, games and your own insights. Tournament entry is paid.</p></div></div>
          <button type="button" disabled={submitting || payment?.status==='pending'} onClick={()=>{if(planId!=='monthly'){setPlan(null);setError(null);setPlanId('monthly');}}} className={`relative isolate overflow-hidden rounded-lg bg-surface border p-3 text-left ${planId==='monthly'?'border-gold':'border-border'}`}><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} /><div className="relative z-10"><strong>Standard · 2,000 XAF</strong><p className="text-xs text-stone">Home city, tournaments included, half-price self purchases. FCX unchanged.</p></div></button>
          <button type="button" disabled={submitting || payment?.status==='pending'} onClick={()=>{if(planId!=='premium'){setPlan(null);setError(null);setPlanId('premium');}}} className={`relative isolate overflow-hidden rounded-lg bg-surface border p-3 text-left ${planId==='premium'?'border-gold':'border-border'}`}><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} /><div className="relative z-10"><strong>Premium · 5,000 XAF</strong><p className="text-xs text-stone">Switch cities anywhere in your country. Cheap self purchases free, expensive relics at quarter price, FCX at 2,500 XAF, 3 daily and 1 weekly freezer each month.</p></div></button>
          <button type="button" disabled={submitting || payment?.status==='pending'} onClick={()=>{if(planId!=='international'){setPlan(null);setError(null);setPlanId('international');}}} className={`relative isolate overflow-hidden rounded-lg bg-surface border p-3 text-left ${planId==='international'?'border-gold':'border-border'}`}><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} /><div className="relative z-10"><strong>International · 10,000 XAF</strong><p className="text-xs text-stone">Switch to any city worldwide. All Premium benefits, unlimited personal Denarii, quarter-price eligible cash purchases, one included FCX ticket per subscription period, and one welcome T-shirt.</p></div></button>
        </div>
        </div>
      </section>}
      <section data-artwork-theme={panelImage?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-5 sm:p-6">
        <PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} />
        <div className="relative z-10">
        <h3 className="font-display font-semibold text-ink">Pay with Mobile Money</h3>
        {plan?.payment_provider === 'fapshi' ? (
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
        </>}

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
          disabled={loadingPlan || submitting || !plan || (payment?.reference.startsWith('fp_') && payment.status === 'pending')}
          className="btn-primary mt-4 w-full justify-center disabled:opacity-50"
        >
          {loadingPlan || submitting ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
          {submitting ? 'Sending payment request...' : isActive ? 'Extend Subscription' : 'Subscribe Now'}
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
        </div>
      </section>

      <InternationalBenefitsPanel/>
      <Suspense fallback={<div data-artwork-theme={panelImage?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-6 text-xs text-stone"><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35} /><div className="relative z-10 flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" /> Loading player numbers...</div></div>}>
        <PlayerNumberPicker accessActive={Boolean(accessActive)} panelImage={panelImage} />
      </Suspense>
    </div>
  );
}
