import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { SubscriptionScreen, type SubscriptionStatusView } from '../components/SubscriptionScreen';
import { SUBSCRIPTION_REQUIRED_EVENT } from '../lib/commentInteractions';

export type SubscriptionAccessStatus = {
  status: string;
  trial_ends_at: string | null;
  current_period_end: string | null;
};

type SubscriptionAccessContextValue = {
  hasAccess: boolean;
  isExpired: boolean;
  hasPremiumAccess: boolean;
  requirePremiumAccess: (feature?: unknown) => boolean;
  requireSubscription: (feature?: unknown) => boolean;
  openSubscription: (feature?: unknown) => void;
};

const SubscriptionAccessContext = createContext<SubscriptionAccessContextValue>({
  hasAccess: true,
  isExpired: false,
  hasPremiumAccess: false,
  requirePremiumAccess: () => false,
  requireSubscription: () => true,
  openSubscription: () => undefined,
});

export function subscriptionIsExpired(
  subscription: SubscriptionAccessStatus | null | undefined,
  nowMs = Date.now(),
) {
  if (!subscription) return false;
  const status = String(subscription.status || '').toLowerCase();
  if (status === 'expired') return true;
  if (status === 'trial' && subscription.trial_ends_at) {
    return new Date(subscription.trial_ends_at).getTime() <= nowMs;
  }
  if (status === 'active' && subscription.current_period_end) {
    return new Date(subscription.current_period_end).getTime() <= nowMs;
  }
  return false;
}

export function subscriptionHasPremiumAccess(subscription: SubscriptionAccessStatus | null, nowMs: number) {
  if (!subscription || subscriptionIsExpired(subscription, nowMs)) return false;
  return subscription.status === 'active' || subscription.status === 'grace'
    || (subscription.status === 'trial' && Boolean(subscription.trial_ends_at));
}

export function SubscriptionAccessProvider({
  isExpired,
  hasPremiumAccess = false,
  onSubscriptionRequired,
  onSubscriptionActivated,
  children,
}: {
  isExpired: boolean;
  hasPremiumAccess?: boolean;
  onSubscriptionRequired: () => void;
  onSubscriptionActivated?: (status: SubscriptionStatusView) => void | Promise<void>;
  children: ReactNode;
}) {
  const [subscriptionFeature,setSubscriptionFeature] = useState<string|null>(null);
  const openSubscription = useCallback((feature?: unknown) => {
    setSubscriptionFeature(typeof feature==='string' && feature.trim() ? feature : 'This feature requires a subscription');
  }, []);
  useEffect(()=>{
    const open=(event:Event)=>{event.preventDefault();openSubscription((event as CustomEvent<{feature?:string}>).detail?.feature);};
    window.addEventListener(SUBSCRIPTION_REQUIRED_EVENT,open);
    return()=>window.removeEventListener(SUBSCRIPTION_REQUIRED_EVENT,open);
  },[openSubscription]);
  useEffect(()=>{
    if(!subscriptionFeature)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setSubscriptionFeature(null);};
    document.addEventListener('keydown',close);
    return()=>document.removeEventListener('keydown',close);
  },[subscriptionFeature]);
  const requireSubscription = useCallback((feature?: unknown) => {
    if (!isExpired) return true;
    openSubscription(feature);
    return false;
  }, [isExpired, openSubscription]);
  const requirePremiumAccess = useCallback((feature?: unknown) => {
    if (hasPremiumAccess) return true;
    openSubscription(feature);
    return false;
  }, [hasPremiumAccess, openSubscription]);

  const value = useMemo(() => ({
    hasAccess: !isExpired,
    isExpired,
    requireSubscription,
    hasPremiumAccess,
    requirePremiumAccess,
    openSubscription,
  }), [isExpired, requireSubscription, hasPremiumAccess, requirePremiumAccess, openSubscription]);

  return (
    <SubscriptionAccessContext.Provider value={value}>
      {children}
      {subscriptionFeature && typeof document!=='undefined' && createPortal(<div role="presentation" className="fixed inset-0 z-[2147483630] flex items-center justify-center bg-black/65 p-3" onClick={event=>{if(event.target===event.currentTarget)setSubscriptionFeature(null);}}>
        <section role="dialog" aria-modal="true" aria-label="Subscription checkout" className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-border bg-surface p-4 shadow-2xl">
          <div className="sticky top-0 z-10 mb-3 flex items-center justify-between gap-2 bg-surface py-2"><div><h2 className="font-display font-bold">Unlock with a subscription</h2><p className="text-xs text-stone">{subscriptionFeature}</p></div><button autoFocus type="button" className="icon-btn" aria-label="Close subscription checkout" onClick={()=>setSubscriptionFeature(null)}><X size={19}/></button></div>
          <SubscriptionScreen initialPlanId={/international/i.test(subscriptionFeature)?'international':/premium/i.test(subscriptionFeature)?'premium':'monthly'} onActivated={onSubscriptionActivated}/>
          <button className="btn-ghost mt-3 w-full text-xs" type="button" onClick={()=>{setSubscriptionFeature(null);onSubscriptionRequired();}}>Open full subscription page</button>
        </section>
      </div>,document.body)}
    </SubscriptionAccessContext.Provider>
  );
}

export function useSubscriptionAccess() {
  return useContext(SubscriptionAccessContext);
}
