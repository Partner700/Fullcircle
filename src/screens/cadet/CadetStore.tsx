import { RelicSymbol } from '../../components/RelicSymbol';
import { useBillingTier, tierPrice } from '../../lib/billingTier';
import { relicMoneyPriceXaf, tierRelicDenarii, tierRelicCash, tierRelicBundles } from '../../lib/relicPricing';
import { useDraggableShortcut } from '../../hooks/useDraggableShortcut';
import { MobileMoneyFailureMessage } from '../../components/MobileMoneyFailureMessage';
import { DirectMobileMoneyFields } from '../../components/DirectMobileMoneyFields';
import { rememberMobileMoneyNumber } from '../../components/SavedMobileMoneyNumber';
import { MobileMoneyApprovalHelp } from '../../components/MobileMoneyApprovalHelp';
import { FcxFapshiCheckout, MarketCartCheckout, type MarketCartLine } from '../../components/FcxFapshiCheckout';
import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../context/AuthContext';
import { SectionHeader } from '../../components/AppShell';
import { PanelImageBackdrop } from '../../components/PanelImageBackdrop';
import { AppSelect } from '../../components/AppSelect';
import { HiddenItemsMarket } from '../../components/HiddenItemsMarket';
import { setMarketVisibility } from '../../lib/marketVisibility';
import { CountryPhoneInput } from '../../components/CountryPhoneInput';
import { supabase } from '../../lib/supabase';
import { fetchMarketBalance, purchaseRelic, useRelic as deployRelic, fetchStreakFreezers, purchaseDailyFreezer, purchaseWeeklyFreezer, fetchCheckoutProvider, startCampayCheckout, startMarketCartCheckout, fetchUserMobileMoneyPayments, purchaseRelicForCadet, purchaseDailyFreezerForCadet, purchaseWeeklyFreezerForCadet, verifyCampayPayment, fetchPanelImageSetting, fetchActiveFcxExperience, purchaseFcxTicket } from '../../lib/queries';
import { FREEZER_DAILY_COST, FREEZER_WEEKLY_COST, RELIC_SLUGS } from '../../lib/constants';
import { cn, formatDenarii, formatFullDenarii, formatXaf, visibleStreakFreezersForCurrentWeek } from '../../lib/utils';
import { playSoundEffect } from '../../lib/soundscape';
import { phoneNumberForCountry } from '../../lib/profileOptions';
import type { CampayPaymentResult, CheckoutProvider } from '../../lib/queries';
import type { FcxExperience, PanelImageSetting, RelicType, StreakFreezer } from '../../lib/types';
import {
  ShoppingBag, ShoppingCart, Coins, Loader2, Snowflake, Sparkles, MessageSquare,
  CheckCircle2, Lock, Smartphone, X, Landmark, Send, Ticket,
} from 'lucide-react';

const RELIC_COLORS: Record<string, string> = {
  'witch-ball-endor': '#7B6FB0',
  'sword-goliath': '#B8553E',
  'talking-donkey': '#6B8E5A',
  'simons-purse': '#C9A227',
  'thieves-request': '#3D52C8',
  'masters-reward': '#8F6A2A',
  'lazarus-coin': '#6B8E5A',
  'redemption-coin': '#C9A227',
  'simons-coin': '#C9A227',
  'shield-of-faith': '#3D52C8',
};

const STORE_USABLE_RELICS = new Set<string>([
  'hezekiahs-sundial',
  RELIC_SLUGS.MASTERS_REWARD,
  RELIC_SLUGS.THIEVES_REQUEST,
  RELIC_SLUGS.SIMONS_PURSE,
  RELIC_SLUGS.REDEMPTION_COIN,
  RELIC_SLUGS.SIMONS_COIN,
]);

type StorePaymentMethod = 'mtn_momo' | 'orange_money' | 'other';

const PAYMENT_METHODS: { id: StorePaymentMethod; label: string; icon: typeof Smartphone }[] = [
  { id: 'mtn_momo', label: 'MTN MoMo', icon: Smartphone },
  { id: 'orange_money', label: 'Orange Money', icon: Smartphone },
  { id: 'other', label: 'Other', icon: Landmark },
];

const FCX_TICKET_DENARII_COST = 600_000;
const PAYMENT_SUCCESS_STATUSES = new Set(['confirmed', 'successful', 'success', 'completed']);

function isPaymentSuccessful(status: unknown) {
  return PAYMENT_SUCCESS_STATUSES.has(String(status || '').toLowerCase());
}

function isRealPaymentRejection(status: unknown, reason?: string | null) {
  const normalized = String(status || '').toLowerCase();
  if (!['rejected', 'failed', 'cancelled', 'expired'].includes(normalized)) return false;
  return !/not confirmed within 35 seconds/i.test(reason || '');
}

interface CadetStoreProps {
  onBalanceChanged?: () => Promise<void> | void;
  refreshKey?: number;
  giftRecipients?: { id: string; name: string }[];
}

export function CadetStore({ onBalanceChanged, refreshKey = 0, giftRecipients = [] }: CadetStoreProps) {
  const { profile } = useAuth();
  const billingTier=useBillingTier();
  useEffect(() => { setMarketVisibility(true); return () => setMarketVisibility(false); }, []);
  const [relics, setRelics] = useState<RelicType[]>([]);
  const [relicView, setRelicView] = useState<'all' | 'owned' | 'unowned'>('all');
  const [inventory, setInventory] = useState<Record<string, number>>({});
  const [transferableInventory, setTransferableInventory] = useState<Record<string, number>>({});
  const [freezers, setFreezers] = useState<StreakFreezer[]>([]);
  const [denarii, setDenarii] = useState(0);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState<string | null>(null);
  const [usingRelic, setUsingRelic] = useState<string | null>(null);
  const [buyingFreezer, setBuyingFreezer] = useState(false);
  const [buyingWeeklyFreezer, setBuyingWeeklyFreezer] = useState(false);
  const [checkoutProvider, setCheckoutProvider] = useState<CheckoutProvider | 'loading' | 'error'>('loading');
  const [cart, setCart] = useState<MarketCartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const cartShortcut = useDraggableShortcut(`full-circle-cart-position:${profile?.id || ''}`, () => setCartOpen(true));
  const [cartPaymentPending, setCartPaymentPending] = useState(false);
  const cartQuantity = cart.reduce((total, item) => total + item.quantity, 0);
  const [relicPaymentQuantity, setRelicPaymentQuantity] = useState(1);
  const [paymentModalRelic, setPaymentModalRelic] = useState<RelicType | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<StorePaymentMethod>('mtn_momo');
  const [payPhone, setPayPhone] = useState('');
  const [otherProvider, setOtherProvider] = useState('');
  const [otherAccountName, setOtherAccountName] = useState('');
  const [otherContact, setOtherContact] = useState('');
  const [otherTransactionReference, setOtherTransactionReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentStartError, setPaymentStartError] = useState('');
  const [paymentResult, setPaymentResult] = useState<CampayPaymentResult | null>(null);
  const [paymentStartingQuantity, setPaymentStartingQuantity] = useState(0);
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [giftRecipientId, setGiftRecipientId] = useState('self');
  const [cashGiftRecipients, setCashGiftRecipients] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    void supabase.rpc('cash_gift_recipients').then(({ data, error }) => {
      if (cancelled || error) return;
      setCashGiftRecipients((data || []).map((item: { id: string; display_name: string }) => ({
        id: item.id, name: item.display_name,
      })));
    });
    return () => { cancelled = true; };
  }, [profile?.id]);
  const eligibleRecipients = Array.from(new Map(
    [...giftRecipients, ...cashGiftRecipients].map(recipient => [recipient.id, recipient])
  ).values());
  const selectedRecipient = eligibleRecipients.find(item => item.id === giftRecipientId);
  const cashGiftId = selectedRecipient?.id;
  const gifting = giftRecipientId !== 'self';
  const dailyCash = tierPrice(billingTier,200,true,true,gifting);
  const weeklyCash = tierPrice(billingTier,500,true,true,gifting);
  const dailyCost = tierPrice(billingTier,FREEZER_DAILY_COST,true);
  const weeklyCost = tierPrice(billingTier,FREEZER_WEEKLY_COST,true,false,gifting);
  useEffect(()=>{if(!cartPaymentPending)setCart([]);},[billingTier,giftRecipientId]);

  const [loadError, setLoadError] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [marketImage, setMarketImage] = useState<PanelImageSetting | null>(null);
  const [fcxExperience, setFcxExperience] = useState<FcxExperience | null>(null);
  const [fcxLoadError, setFcxLoadError] = useState(false);
  const [fcxConfirmOpen, setFcxConfirmOpen] = useState(false);
  const [fcxPurchasing, setFcxPurchasing] = useState(false);
  const [fcxPurchaseError, setFcxPurchaseError] = useState<string | null>(null);
  const [fcxPurchaseNotice, setFcxPurchaseNotice] = useState<string | null>(null);
  const latestInventoryRef = useRef<Record<string, number>>({});

  function addToCart(line: MarketCartLine) {
    setCart(current => {
      const existing = current.find(item => item.key === line.key);
      if (existing) {
        return current.map(item => item.key === line.key
          ? { ...line, quantity: Math.min(2147483647, item.quantity + 1) }
          : item);
      }
      return [...current, line];
    });
  }

  const paymentConfirmed = isPaymentSuccessful(paymentResult?.status);
  const paymentRejected = isRealPaymentRejection(paymentResult?.status, paymentResult?.message);
  const paymentReference = paymentResult?.reference || '';
  const paymentProviderReference = paymentResult?.provider_reference || '';
  const activePaymentMethod = paymentResult?.payment_method || '';
  const awaitingDirectApproval = paymentReference.startsWith('fp_')
    && (activePaymentMethod === 'mtn_momo' || activePaymentMethod === 'orange_money')
    && !paymentResult?.checkout_url && !paymentConfirmed && !paymentRejected;

  useEffect(() => {
    if (!paymentResult?.status) return;
    const status = String(paymentResult.status).toLowerCase();
    if (PAYMENT_SUCCESS_STATUSES.has(status)) {
      void playSoundEffect('sound_purchase_success', 0.68);
    } else if (isRealPaymentRejection(status, paymentResult.message)) {
      void playSoundEffect('sound_purchase_failed', 0.68);
    }
  }, [paymentResult?.message, paymentResult?.reference, paymentResult?.status]);

  const load = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    setLoadError(null);
    setFcxLoadError(false);
    try {
      const [relicData, invData, balance, frz, marketPanelImage] = await Promise.all([
        supabase.from('relic_types').select('*').eq('is_active', true).order('denarii_cost', { ascending: true }),
        supabase.from('relic_inventory').select('relic_type_id, quantity, personal_only_quantity').eq('user_id', profile.id),
        fetchMarketBalance(profile.id),
        fetchStreakFreezers(profile.id),
        fetchPanelImageSetting('market').catch(() => null),
      ]);
      setRelics(relicData.data as RelicType[] || []);
      const invMap: Record<string, number> = {};
      (invData.data || []).forEach((r: any) => { invMap[r.relic_type_id] = r.quantity; });
      latestInventoryRef.current = invMap;
      setInventory(invMap);
    setTransferableInventory(Object.fromEntries((invData.data || []).map((row: any) => [row.relic_type_id, Math.max(0, Number(row.quantity || 0) - Number(row.personal_only_quantity || 0))])));
      setDenarii(balance);
      setFreezers(frz);
      setMarketImage(marketPanelImage);
    } catch (err: any) {
      setLoadError(err?.message || 'The Market could not load. Please try again.');
    }
    setLoading(false);
  }, [profile]);

  const confirmCart = useCallback((purchased: MarketCartLine[]) => {
    setCart(current => current.flatMap(item => {
      const quantity = item.quantity - (purchased.find(line => line.key === item.key)?.quantity ?? 0);
      return quantity > 0 ? [{ ...item, quantity }] : [];
    }));
    void load();
    void fetchActiveFcxExperience().then(setFcxExperience).catch(() => undefined);
    void onBalanceChanged?.();
  }, [load, onBalanceChanged]);

  const refreshMutableStoreState = useCallback(async () => {
    if (!profile) return null;
    const [invData, balance, frz] = await Promise.all([
      supabase.from('relic_inventory').select('relic_type_id, quantity, personal_only_quantity').eq('user_id', profile.id),
      fetchMarketBalance(profile.id),
      fetchStreakFreezers(profile.id),
    ]);
    if (invData.error) throw invData.error;
    const invMap: Record<string, number> = {};
    (invData.data || []).forEach((row: any) => { invMap[row.relic_type_id] = Number(row.quantity || 0); });
    latestInventoryRef.current = invMap;
    setInventory(invMap);
    setTransferableInventory(Object.fromEntries((invData.data || []).map((row: any) => [row.relic_type_id, Math.max(0, Number(row.quantity || 0) - Number(row.personal_only_quantity || 0))])));
    setDenarii(balance);
    setFreezers(frz);
    return invMap;
  }, [profile]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshMutableStoreState().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible);
  }, [refreshMutableStoreState]);

  useEffect(() => {
    if (!profile) {
      setFcxExperience(null);
      return;
    }
    let cancelled = false;
    setFcxExperience(null);
    setFcxLoadError(false);
    void fetchActiveFcxExperience()
      .then((event) => { if (!cancelled) setFcxExperience(event); })
      .catch(() => { if (!cancelled) setFcxLoadError(true); });
    return () => { cancelled = true; };
  }, [profile]);

  useEffect(() => {
    if (!profile || refreshKey <= 0) return;
    void refreshMutableStoreState().catch(() => undefined);
  }, [profile, refreshKey, refreshMutableStoreState]);

  const refreshPurchaseState = useCallback(async () => {
    const nextInventory = await refreshMutableStoreState();
    await onBalanceChanged?.();
    return nextInventory;
  }, [onBalanceChanged, refreshMutableStoreState]);

  const buyWithDenarii = async (slug: string) => {
    if (!profile) return;
    setPurchasing(slug);
    setPurchaseError(null);
    try {
      if (giftRecipientId !== 'self') {
        await purchaseRelicForCadet(profile.id, giftRecipientId, slug);
      } else {
        await purchaseRelic(profile.id, slug, 'denarii');
      }
      await refreshPurchaseState();
    } catch (e: any) {
      setPurchaseError(e?.message || 'The purchase was not completed. Refresh your balance and try again.');
      await refreshMutableStoreState().catch(() => undefined);
    } finally {
      setPurchasing(null);
    }
  };

  const claimFreeRelic = async (slug:string, packSize=1) => {
    setPurchasing(slug);setPurchaseError(null);
    try { const {error}=await supabase.rpc('claim_premium_market_relic',{p_slug:slug,p_pack_size:packSize});if(error)throw error;await refreshPurchaseState(); } catch(e:any){setPurchaseError(e.message||'Could not claim relic.');} finally{setPurchasing(null);}
  };
  const activateOwnedRelic = async (slug: string) => {
    if (!profile) return;
    setUsingRelic(slug);
    try {
      const result = await deployRelic(profile.id, slug);
      await refreshPurchaseState();
      const awarded = Number(result?.denarii_awarded || 0);
      alert(result?.message || (awarded > 0 ? `Relic used. +${formatDenarii(awarded)} Ð awarded.` : 'Relic used.'));
    } catch (e: any) {
      alert(e.message || 'Failed to use relic');
    }
    setUsingRelic(null);
  };

  useEffect(() => {
    if (!profile || !paymentModalRelic) return;
    let cancelled = false;
    fetchCheckoutProvider(profile.id)
      .then(provider => { if (!cancelled) setCheckoutProvider(provider); })
      .catch(() => { if (!cancelled) setCheckoutProvider('error'); });
    return () => { cancelled = true; };
  }, [profile, paymentModalRelic]);

  const openPaymentModal = (relic: RelicType) => {
    setCheckoutProvider('loading');
    setPaymentModalRelic(relic);
    setRelicPaymentQuantity(1);
    setPaymentStartingQuantity(latestInventoryRef.current[relic.id] || 0);
    setPaymentMethod('mtn_momo');
    setPayPhone('');
    setOtherProvider('');
    setOtherAccountName('');
    setOtherContact('');
    setOtherTransactionReference('');
    setPaymentNote('');
    setPaymentStartError('');
    setPaymentResult(null);
  };

  const retryPayment = () => {
    setPaymentStartError('');
    setPaymentResult(null);
    setPaySubmitting(false);
    setCheckingPayment(false);
  };

  const submitPayment = async () => {
    if (!profile || !paymentModalRelic || paySubmitting) return;
    setPaySubmitting(true);
    setPaymentStartError('');
    try {
      const slug = paymentModalRelic.slug || paymentModalRelic.id;
      const displayedAmountXaf = tierRelicCash(paymentModalRelic,billingTier,gifting);
      const verificationNote = paymentMethod === 'other'
        ? [
          `Provider: ${otherProvider.trim()}`,
          `Account/name used: ${otherAccountName.trim()}`,
          `Contact: ${otherContact.trim()}`,
          `Transaction reference: ${otherTransactionReference.trim()}`,
          paymentNote.trim() ? `Notes: ${paymentNote.trim()}` : '',
        ].filter(Boolean).join('\n')
        : paymentNote.trim();
      const method = paymentMethod === 'orange_money' ? paymentMethod : 'mtn_momo';
      const phone = phoneNumberForCountry(payPhone, profile.country_code);
      const result = checkoutProvider === 'fapshi_direct' && relicPaymentQuantity > 1
        ? await startMarketCartCheckout(profile.id, displayedAmountXaf * relicPaymentQuantity, method, phone,
            [{ slug, quantity: relicPaymentQuantity }], undefined, undefined, undefined, cashGiftId)
        : await startCampayCheckout(
        slug,
        profile.id,
        checkoutProvider === 'fapshi' ? 'fapshi_hosted' : paymentMethod,
        profile.email || undefined,
        profile.display_name || undefined,
        checkoutProvider === 'fapshi' ? undefined : phoneNumberForCountry(payPhone, profile.country_code) || undefined,
        otherProvider || undefined,
        verificationNote || undefined,
        displayedAmountXaf,
        cashGiftId,
      );
      if (checkoutProvider === 'fapshi_direct' && result.status === 'pending') {
        rememberMobileMoneyNumber(profile.id, paymentMethod, payPhone);
      }
      setPaymentResult(result);
      if (isPaymentSuccessful(result.status)) {
        await refreshPurchaseState();
      }
    } catch (error) {
      setPaymentStartError(error instanceof Error ? error.message : 'Failed to start payment.');
    }
    setPaySubmitting(false);
  };

  const checkPaymentStatus = async () => {
    if (!profile || !paymentResult) return;
    setCheckingPayment(true);
    try {
      const refs = Array.from(new Set([
        paymentResult.reference.startsWith('fp_') ? null : paymentResult.provider_reference,
        paymentResult.reference,
      ].filter(Boolean))) as string[];
      for (const ref of refs) {
        await verifyCampayPayment(ref).catch(() => null);
      }
      const [payments, nextInventory] = await Promise.all([
        fetchUserMobileMoneyPayments(profile.id),
        refreshMutableStoreState(),
      ]);
      const delivered = Boolean(
        paymentModalRelic &&
        nextInventory &&
        (nextInventory[paymentModalRelic.id] || 0) > paymentStartingQuantity
      );
      const payment = payments.find((item) =>
        item.reference === paymentResult.reference ||
        item.external_reference === paymentResult.reference ||
        Boolean(paymentResult.provider_reference && item.provider_reference === paymentResult.provider_reference),
      );
      if (delivered && !paymentResult.reference.startsWith('fp_')) {
        setPaymentResult((prev) => prev?.reference === paymentResult.reference && !isPaymentSuccessful(prev.status) && prev.status !== 'rejected' ? {
          ...prev,
          status: 'confirmed',
          message: 'Purchase complete. Your relic has been added to your inventory.',
        } : prev);
        await onBalanceChanged?.();
        setCheckingPayment(false);
        return;
      }
      if (!payment) {
        setPaymentResult((prev) => prev?.reference === paymentResult.reference && !isPaymentSuccessful(prev.status) && prev.status !== 'rejected' ? {
          ...prev,
          status: 'pending',
          message: 'Confirmation is still on its way. This panel will update as soon as your relic arrives.',
        } : prev);
        setCheckingPayment(false);
        return;
      }
      const confirmed = isPaymentSuccessful(payment.status);
      const rejected = isRealPaymentRejection(payment.status, payment.rejection_reason);
      setPaymentResult((prev) => prev?.reference === paymentResult.reference && !isPaymentSuccessful(prev.status) && prev.status !== 'rejected' ? {
        ...prev,
        status: confirmed ? 'confirmed' : rejected ? 'rejected' : 'pending',
        amount_local: payment.amount_local,
        currency_code: payment.currency_code,
        provider: payment.provider,
        message: confirmed
          ? 'Payment confirmed. Your relic has been added to your inventory.'
          : rejected
            ? payment.rejection_reason || 'Payment was not confirmed.'
            : 'Payment is still being confirmed. Your relic will appear here automatically.',
      } : prev);
      if (confirmed) await refreshPurchaseState();
    } catch (e: any) {
      alert(e.message || 'Could not check payment status.');
    }
    setCheckingPayment(false);
  };

  useEffect(() => {
    if (!profile || !paymentReference || paymentConfirmed || paymentRejected) return;
    if (activePaymentMethod === 'other') return;

    let cancelled = false;
    const startedAt = Date.now();
    let slowNoticeShown = false;
    const poll = async () => {
      if (cancelled) return false;
      try {
        const refs = Array.from(new Set([
          paymentReference.startsWith('fp_') ? null : paymentProviderReference,
          paymentReference,
        ].filter(Boolean))) as string[];
        for (const ref of refs) {
          await verifyCampayPayment(ref).catch(() => null);
        }
        const [payments, nextInventory] = await Promise.all([
          fetchUserMobileMoneyPayments(profile.id),
          refreshMutableStoreState(),
        ]);
        const delivered = Boolean(
          paymentModalRelic &&
          nextInventory &&
          (nextInventory[paymentModalRelic.id] || 0) > paymentStartingQuantity
        );
        const payment = payments.find((item) =>
          item.reference === paymentReference ||
          item.external_reference === paymentReference ||
          Boolean(paymentProviderReference && item.provider_reference === paymentProviderReference),
        );
        if ((delivered && !paymentReference.startsWith('fp_')) || isPaymentSuccessful(payment?.status)) {
          setPaymentResult((current) => current?.reference === paymentReference && !isPaymentSuccessful(current.status) && current.status !== 'rejected' ? {
            ...current,
            status: 'confirmed',
            amount_local: payment?.amount_local ?? current.amount_local,
            currency_code: payment?.currency_code ?? current.currency_code,
            provider: payment?.provider ?? current.provider,
            message: 'Purchase complete. Your relic has been added to your inventory.',
          } : current);
          await onBalanceChanged?.();
          return true;
        }
        if (payment && isRealPaymentRejection(payment.status, payment.rejection_reason)) {
          setPaymentResult((current) => current?.reference === paymentReference && !isPaymentSuccessful(current.status) && current.status !== 'rejected' ? {
            ...current,
            status: 'rejected',
            message: payment.rejection_reason || 'Payment was not confirmed. You can try again.',
          } : current);
          return true;
        }
      } catch {}
      return false;
    };
    void poll();
    const interval = window.setInterval(async () => {
      if (await poll()) window.clearInterval(interval);

      const elapsed = Date.now() - startedAt;
      if (elapsed >= 35_000 && !slowNoticeShown) {
        slowNoticeShown = true;
        setPaymentResult((current) => current?.reference === paymentReference && !isPaymentSuccessful(current.status) && current.status !== 'rejected' ? {
          ...current,
          status: 'pending',
          message: 'Confirmation is taking a little longer. Keep this panel open; your relic will appear automatically when it arrives.',
        } : current);
      }
      if (elapsed >= 300_000) {
        window.clearInterval(interval);
      }
    }, awaitingDirectApproval ? 16_000 : paymentReference.startsWith('fp_') ? 15_000 : 1500);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [activePaymentMethod, awaitingDirectApproval, onBalanceChanged, paymentConfirmed, paymentModalRelic, paymentProviderReference, paymentReference, paymentRejected, paymentStartingQuantity, profile, refreshMutableStoreState]);

  useEffect(() => {
    if (!profile || !paymentReference || paymentConfirmed || paymentRejected) return;
    const channel = supabase
      .channel(`market_payment_${profile.id}_${paymentReference}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mobile_money_payments', filter: `user_id=eq.${profile.id}` },
        async (payload) => {
          const payment: any = payload.new;
          if (!payment) return;
          const matches =
            payment.reference === paymentReference ||
            payment.external_reference === paymentReference ||
            Boolean(paymentProviderReference && payment.provider_reference === paymentProviderReference);
          if (!matches) return;
          if (isPaymentSuccessful(payment.status)) {
            setPaymentResult((current) => current?.reference === paymentReference && !isPaymentSuccessful(current.status) && current.status !== 'rejected' ? {
              ...current,
              status: 'confirmed',
              amount_local: payment.amount_local,
              currency_code: payment.currency_code,
              provider: payment.provider,
              message: 'Payment confirmed automatically. Your relic has been added.',
            } : current);
            await refreshPurchaseState();
          } else if (isRealPaymentRejection(payment.status, payment.rejection_reason)) {
            setPaymentResult((current) => current?.reference === paymentReference && !isPaymentSuccessful(current.status) && current.status !== 'rejected' ? {
              ...current,
              status: 'rejected',
              message: payment.rejection_reason || 'Payment was not confirmed. You can try again.',
            } : current);
          }
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [profile, paymentConfirmed, paymentProviderReference, paymentReference, paymentRejected, refreshPurchaseState]);

  const buyFreezer = async () => {
    if (!profile) return;
    setBuyingFreezer(true);
    try {
      if (giftRecipientId !== 'self') {
        await purchaseDailyFreezerForCadet(profile.id, giftRecipientId);
      } else {
        await purchaseDailyFreezer(profile.id);
      }
      await refreshPurchaseState();
    } catch (e: any) { alert(e.message || 'Failed to purchase freezer'); }
    setBuyingFreezer(false);
  };

  const buyWeeklyFreezer = async () => {
    if (!profile) return;
    setBuyingWeeklyFreezer(true);
    try {
      if (giftRecipientId !== 'self') {
        await purchaseWeeklyFreezerForCadet(profile.id, giftRecipientId);
      } else {
        await purchaseWeeklyFreezer(profile.id);
      }
      await refreshPurchaseState();
    } catch (e: any) { alert(e.message || 'Failed to purchase weekly freezer'); }
    setBuyingWeeklyFreezer(false);
  };

  const buyFcxTicket = async () => {
    if (!profile || !fcxExperience || fcxPurchasing) return;
    setFcxPurchasing(true);
    setFcxPurchaseError(null);
    try {
      const result = await purchaseFcxTicket(fcxExperience.id);
      setFcxConfirmOpen(false);
      setFcxPurchaseNotice(result.already_registered
        ? 'Your place is already on the paid FCX list. No Denarii were charged again.'
        : 'Your FCX place is confirmed on the FCX panel.');
      if (!result.already_registered) void playSoundEffect('sound_purchase_success', 0.68);
      await Promise.allSettled([
        fetchActiveFcxExperience().then(setFcxExperience),
        refreshPurchaseState(),
      ]);
    } catch (error: unknown) {
      const latestExperience = await fetchActiveFcxExperience().catch(() => null);
      if (latestExperience?.registrations.some((registration) => registration.user_id === profile.id)) {
        setFcxExperience(latestExperience);
        setFcxConfirmOpen(false);
        setFcxPurchaseNotice('Your FCX place is confirmed. No second purchase is needed.');
        await refreshPurchaseState().catch(() => undefined);
      } else {
        setFcxPurchaseError(error instanceof Error ? error.message : 'Could not complete the FCX purchase.');
        await refreshMutableStoreState().catch(() => undefined);
      }
    } finally {
      setFcxPurchasing(false);
    }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 size={24} className="animate-spin text-brass" /></div>;

  const selectedPaymentLabel = PAYMENT_METHODS.find((method) => method.id === paymentMethod)?.label || 'Payment';
  const canSubmitPayment = paymentMethod === 'other'
    ? false
    : payPhone.trim().length > 0;
  const lazarusMarketDescription = 'Take or retake the Saturday quiz late and submit before 2:45 PM. Denarii only.';
  const readyDailyFreezers = freezers.filter((f) => f.freezer_type === 'daily' && !f.used_at && !f.applied_to_date).length;
  const readyWeeklyFreezers = freezers.filter((f) => f.freezer_type === 'weekly' && !f.used_at && !f.applied_to_date).length;
  const alreadyOnFcxList = Boolean(fcxExperience?.registrations.some((registration) => registration.user_id === profile?.id));
  const fcxSpacesRemaining = fcxExperience
    ? Math.max(0, fcxExperience.capacity - fcxExperience.registrations.length)
    : 0;

  return (
    <div className="space-y-5 animate-fade-in max-w-3xl mx-auto">
      <SectionHeader title="The Market" subtitle="Buy freezers and biblical relics to protect your streak and aid your games" />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2 text-sm">
        <span className="text-ink">Available Denarii: <strong className="tabular-nums text-gold">{formatDenarii(denarii)} Ð</strong></span>
        <button type="button" className="btn-secondary text-xs" onClick={() => void refreshMutableStoreState().catch(error => setPurchaseError(error instanceof Error ? error.message : 'Balance refresh failed.'))}>Refresh balance</button>
      </div>
      {purchaseError && <p role="alert" className="rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs text-coral">{purchaseError}</p>}

      {createPortal(
        <>
          {(cartQuantity > 0 || cartPaymentPending) && (
            <button type="button" {...cartShortcut} title="Cart (drag to move)"
              aria-label={cartQuantity ? `Open cart, ${cartQuantity} ${cartQuantity === 1 ? 'item' : 'items'}` : 'View cart payment'}
              className="fixed bottom-20 right-16 z-[65] flex h-11 w-11 items-center justify-center rounded-full border border-gold/45 bg-navy-2 text-gold shadow-xl animate-fade-in cursor-grab select-none active:cursor-grabbing md:bottom-6 md:right-20">
              <ShoppingCart size={20} aria-hidden="true" />
              {cartQuantity > 0 && <span aria-hidden="true" className="notification-badge-ring absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 bg-coral px-1 text-[9px] font-black leading-none text-white">
                {cartQuantity > 9 ? '9+' : cartQuantity}
              </span>}
            </button>
          )}
          <div className={cn('fixed inset-0 z-[150] items-end justify-center bg-navy/70 backdrop-blur-sm sm:items-center sm:p-4', cartOpen ? 'flex' : 'hidden')}
            onClick={() => setCartOpen(false)}>
            <section role="dialog" aria-modal={cartOpen || undefined} aria-label="Market cart"
              className="max-h-[88dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-lg border border-border bg-bg p-4 shadow-2xl sm:rounded-lg"
              onClick={event => event.stopPropagation()}>
              <header className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-md bg-gold/10 text-gold"><ShoppingCart size={19} aria-hidden="true" /></span>
                  <h2 className="font-display text-base font-bold text-ink">Your cart</h2>
                </div>
                <button type="button" className="icon-btn" onClick={() => setCartOpen(false)} aria-label="Close cart"><X size={17} /></button>
              </header>
              {cart.map(item => (
                <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{item.name} · {formatXaf(item.unitPrice)} each</span>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={2147483647} value={item.quantity}
                      aria-label={`Quantity for ${item.name}`} className="input-field w-20"
                      onChange={event => {
                        const quantity = event.target.valueAsNumber;
                        if (!Number.isInteger(quantity)) return;
                        setCart(current => current.map(line => line.key === item.key
                          ? { ...line, quantity: Math.max(1, Math.min(2147483647, quantity)) }
                          : line));
                      }} />
                    <button type="button" aria-label={`Remove ${item.name}`} className="btn-secondary text-xs"
                      onClick={() => setCart(current => current.filter(line => line.key !== item.key))}>Remove</button>
                  </div>
                </div>
              ))}
              {!cart.length && <p className="text-xs text-stone">Your cart is empty.</p>}
              <MarketCartCheckout lines={cart} giftRecipientId={cashGiftId} className="btn-primary text-sm" onConfirmed={confirmCart} onPendingChange={setCartPaymentPending}>
                {cart.length ? `Checkout · ${formatXaf(cart.reduce((total, line) => total + line.unitPrice * line.quantity, 0))}` : 'View payment'}
              </MarketCartCheckout>
            </section>
          </div>
        </>, document.body,
      )}

      {loadError && (
        <div className="rounded-lg border border-coral/30 bg-coral-soft p-3 text-sm text-coral">
          {loadError}
        </div>
      )}

      {eligibleRecipients.length > 0 && (
        <div data-artwork-theme={(marketImage)?.url ? 'night' : undefined} className="card relative overflow-hidden p-4">
          <PanelImageBackdrop image={marketImage} opacityFallback={18} veilClassName="bg-navy-2/80" />
          <label className="relative z-10 text-xs text-stone block mb-1">Buy for</label>
          <div className="relative z-10">
          <AppSelect
            value={giftRecipientId}
            onChange={setGiftRecipientId}
            options={[{ value: 'self', label: 'Myself' }, ...eligibleRecipients.map((recipient) => ({ value: recipient.id, label: recipient.name }))]}
          />
          {giftRecipientId !== 'self' && (
            <p className="text-xs text-sage mt-2">
              Real-money purchases will be delivered to this cadet only after payment is verified. Sentry Denarii gifts remain available within assigned tents.
            </p>
          )}
          </div>
        </div>
      )}

      {/* Balance bar */}
      <div data-artwork-theme={(marketImage)?.url ? 'night' : undefined} className="card relative flex flex-col items-start justify-between gap-2 overflow-hidden p-4 min-[460px]:flex-row min-[460px]:items-center">
        <PanelImageBackdrop image={marketImage} opacityFallback={18} veilClassName="bg-navy-2/78" />
        <div className="relative z-10 flex items-center gap-2">
          <Coins size={20} className="text-gold" />
          <span className="font-display font-bold text-gold text-lg">{billingTier==='international'?'∞':formatDenarii(denarii)+' Ð'}</span>
          <span className="text-xs text-stone">{billingTier==='international'?'Personal spending · earned balance remains separate':'denarii balance'}</span>
        </div>
        <span className="relative z-10 text-xs text-stone">Cash prices in FCFA</span>
      </div>

      <div data-artwork-theme={(marketImage)?.url ? 'night' : undefined} className="card relative overflow-hidden p-5">
        <PanelImageBackdrop image={marketImage} opacityFallback={18} veilClassName="bg-navy-2/82" />
        <div className="relative z-10 flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-gold-soft text-gold"><Ticket size={21} /></span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-sm font-bold text-ink">Full Circle Experience Ticket</h3>
            <p className="mt-1 text-xs text-stone">{formatFullDenarii(FCX_TICKET_DENARII_COST)} Ð</p>
            {fcxExperience && <p className="mt-1 text-xs text-stone">{fcxSpacesRemaining} of {fcxExperience.capacity} places left</p>}
          </div>
        </div>
        <div className="relative z-10 mt-4 flex flex-wrap gap-2">
          {alreadyOnFcxList ? (
            <span className="badge badge-sage gap-1 text-xs"><CheckCircle2 size={13} /> Place confirmed</span>
          ) : (
            <button
              type="button"
              onClick={() => { setFcxPurchaseError(null); setFcxConfirmOpen(true); }}
              disabled={!fcxExperience || fcxSpacesRemaining === 0 || denarii < FCX_TICKET_DENARII_COST}
              className="btn-primary text-xs disabled:opacity-50"
            >
              <Coins size={14} /> Buy with Denarii
            </button>
          )}
          {fcxExperience && (
            <FcxFapshiCheckout key={fcxExperience.id} experience={fcxExperience} className="btn-secondary text-xs"
              onConfirmed={() => { void fetchActiveFcxExperience().then(setFcxExperience).catch(() => undefined); }}>
              {(billingTier==='premium'||billingTier==='international')?'From 2,500':fcxExperience.ticket_price_xaf?.toLocaleString('en-US')}frs
            </FcxFapshiCheckout>
          )}
          {billingTier!=='premium' && billingTier!=='international' && fcxExperience && Number(fcxExperience.ticket_price_xaf) >= 300 && fcxSpacesRemaining > 0 && (
            <button type="button" className="btn-secondary text-xs" onClick={() => addToCart({
              key: fcxExperience.id, name: 'FCX ticket', eventId: fcxExperience.id,
              unitPrice: Number(fcxExperience.ticket_price_xaf), quantity: 1,
            })}>Add ticket to cart</button>
          )}
        </div>
        {!alreadyOnFcxList && !fcxExperience && (
          <div className="relative z-10 mt-2 flex flex-wrap items-center gap-2 text-xs text-stone">
            <span>{fcxLoadError ? 'FCX details could not load.' : 'No FCX event is open for Denarii purchase.'}</span>
            {fcxLoadError && (
              <button type="button" className="btn-secondary text-xs" onClick={() => {
                void fetchActiveFcxExperience()
                  .then((event) => { setFcxExperience(event); setFcxLoadError(false); })
                  .catch(() => setFcxLoadError(true));
              }}>Try again</button>
            )}
          </div>
        )}
        {!alreadyOnFcxList && fcxExperience && denarii < FCX_TICKET_DENARII_COST && (
          <p className="relative z-10 mt-2 text-xs text-stone">You need {formatFullDenarii(FCX_TICKET_DENARII_COST - denarii)} more Ð.</p>
        )}
        {fcxPurchaseNotice && <p role="status" className="relative z-10 mt-3 text-xs font-semibold text-sage">{fcxPurchaseNotice}</p>}
      </div>

      <HiddenItemsMarket
        denarii={denarii}
        relics={relics}
        relicInventory={transferableInventory}
        freezers={freezers}
        onChanged={async () => { await refreshPurchaseState(); }}
        marketImage={marketImage}
      />

      {/* Streak Freezers */}
      <div data-artwork-theme={(marketImage)?.url ? 'night' : undefined} className="card p-5 relative overflow-hidden">
        <PanelImageBackdrop image={marketImage} opacityFallback={18} veilClassName="bg-navy-2/82" />
        <div className="relative z-10 flex items-center gap-2 mb-3">
          <Snowflake size={20} className="text-brass" />
          <h4 className="font-display font-semibold text-ink">Streak Freezers</h4>
        </div>
        <p className="relative z-10 text-xs text-stone mb-4">Protect your streak after a missed day. Without a freezer, one miss = full streak reset.</p>
        <div className="relative z-10 grid grid-cols-2 gap-2 mb-3">
          <div className="rounded-lg border border-border bg-surface/65 p-3 backdrop-blur-md">
            <p className="text-[10px] text-stone uppercase font-bold tracking-wide">Daily Ready</p>
            <p className="font-display text-xl text-ink font-bold">{readyDailyFreezers}</p>
          </div>
          <div className="rounded-lg border border-border bg-surface/65 p-3 backdrop-blur-md">
            <p className="text-[10px] text-stone uppercase font-bold tracking-wide">Weekly Ready</p>
            <p className="font-display text-xl text-ink font-bold">{readyWeeklyFreezers}</p>
          </div>
        </div>

        <div className="relative z-10 grid sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-lg border border-border bg-surface/65 backdrop-blur-md">
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium text-ink text-sm">Daily Freezer</span>
              <span className="font-display font-bold text-gold">{dailyCost} Ð</span>
            </div>
            <p className="text-xs text-stone mb-3">Protects one missed day.</p>
            <button onClick={buyFreezer} disabled={denarii < dailyCost || buyingFreezer}
              className="btn-primary text-xs w-full disabled:opacity-50">
              {buyingFreezer ? <Loader2 size={12} className="animate-spin" /> : <Snowflake size={12} />} Buy with Denarii
            </button>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-gold">{dailyCash} FCFA</span>
              <button type="button" className="btn-secondary text-xs" disabled={giftRecipientId !== 'self'}
                onClick={() => addToCart({
                  key: 'streak-freezer-daily', name: 'Daily Freezer',
                  relicSlug: 'streak-freezer-daily', unitPrice: dailyCash, quantity: 1,
                })}>Add to cart</button>
            </div>
            {giftRecipientId !== 'self' && <p className="text-[10px] text-stone mt-1">Cash Freezers are currently for your own account.</p>}
          </div>

          <div className="p-4 rounded-lg border border-border bg-surface/65 backdrop-blur-md">
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium text-ink text-sm">Weekly Freezer</span>
              <span className="font-display font-bold text-gold">{formatDenarii(weeklyCost)} Ð</span>
            </div>
            <p className="text-xs text-stone mb-3">Protects seven consecutive days and activates only when no daily freezer is ready.</p>
            <button onClick={buyWeeklyFreezer} disabled={denarii < weeklyCost || buyingWeeklyFreezer}
              className="btn-primary text-xs w-full disabled:opacity-50">
              {buyingWeeklyFreezer ? <Loader2 size={12} className="animate-spin" /> : <Snowflake size={12} />} Buy with Denarii
            </button>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-gold">{weeklyCash} FCFA</span>
              <button type="button" className="btn-secondary text-xs"
                onClick={() => addToCart({
                  key: 'streak-freezer-weekly', name: 'Weekly Freezer',
                  relicSlug: 'streak-freezer-weekly', unitPrice: weeklyCash, quantity: 1,
                })}>Add to cart</button>
            </div>
            {giftRecipientId !== 'self' && <p className="text-[10px] text-stone mt-2">Sentries can gift Weekly Freezers to active cadets in their own tent.</p>}
          </div>
        </div>

        {visibleStreakFreezersForCurrentWeek(freezers).length > 0 && (
          <div className="relative z-10 mt-3 flex flex-wrap gap-1.5">
            {visibleStreakFreezersForCurrentWeek(freezers).map((f) => (
              <span key={f.id} className={cn('badge text-[10px]', f.used_at || f.applied_to_date ? 'badge-neutral' : 'badge-brass')}>
                <Snowflake size={10} className="mr-1" />
                {f.freezer_type === 'daily' ? 'Daily' : 'Weekly'} · {f.used_at ? 'Used' : f.applied_to_date ? 'Applied' : 'Ready'}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Relics — the market artwork stays visible beneath the catalogue. */}
      <section data-artwork-theme={marketImage?.url ? 'night' : undefined} aria-label="Biblical relic market" className="card relative isolate overflow-hidden p-4 sm:p-5">
        <PanelImageBackdrop image={marketImage} opacityFallback={16} veilClassName="bg-navy-2/65" />
        <div className="relative z-10 mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <ShoppingBag size={20} className="shrink-0 text-gold" />
            <div>
              <h4 className="font-display font-semibold text-ink">Biblical Relics</h4>
              <p className="mt-0.5 text-xs text-stone">{relics.length} relics · {relics.filter(relic => (inventory[relic.id] || 0) > 0).length} in your inventory</p>
            </div>
          </div>
          <div role="group" aria-label="Filter biblical relics" className="flex flex-wrap gap-1 rounded-lg border border-border bg-navy-2/45 p-1">
            {([
              ['all', 'All'],
              ['owned', 'Owned'],
              ['unowned', 'Not owned'],
            ] as const).map(([view, label]) => (
              <button key={view} type="button" onClick={() => setRelicView(view)}
                aria-pressed={relicView === view}
                className={cn('rounded-md px-3 py-2 text-xs font-semibold transition-colors', relicView === view ? 'bg-gold text-navy-2' : 'text-ink hover:bg-surface/40')}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="relative z-10 mb-4 max-w-2xl text-xs leading-relaxed text-stone">Browse relic effects, see what you own, and choose between Denarii, cash purchases, and available packs.</p>

        <div className="relative z-10 grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
          {relics.filter(relic => relicView === 'all' || (relicView === 'owned' ? (inventory[relic.id] || 0) > 0 : (inventory[relic.id] || 0) === 0)).map((relic) => {
            const slug = relic.slug || '';
            const color = RELIC_COLORS[slug] || '#C9A227';
            const owned = inventory[relic.id] || 0;
            const denariiCost = tierRelicDenarii(relic,billingTier,gifting);
            const hasDenariiPrice = Number(relic.denarii_cost||0)>0;
            const canAffordDenarii = hasDenariiPrice && denarii >= denariiCost;
            const canUseFromStore = owned > 0 && STORE_USABLE_RELICS.has(slug);
            const moneyPriceXaf = tierRelicCash(relic,billingTier,gifting);
            const moneyPrice = formatXaf(moneyPriceXaf);
            const cashBundles = tierRelicBundles(relic,billingTier,gifting);

            return (
              <article key={relic.id} className="flex h-full flex-col rounded-xl border border-border bg-navy-2/60 p-4 shadow-sm backdrop-blur-sm">
                <div className="flex items-start gap-3">
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                    style={{ background: `${color}20` }}>
                    <RelicSymbol slug={slug} size={22} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h5 className="font-display font-semibold text-ink text-sm">{relic.name}</h5>
                      <span className={cn('badge text-[9px]', relic.rarity === 'legendary' ? 'badge-brass' : 'badge-neutral')}>
                        {relic.rarity}
                      </span>
                      {owned > 0 && (
                        <span className="badge badge-sage text-[10px] gap-1" title={`${owned} owned`}>
                          <CheckCircle2 size={10} /> {owned}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone mt-1">
                      {slug === RELIC_SLUGS.LAZARUS_COIN ? lazarusMarketDescription : relic.description}
                    </p>

                    <div className="flex items-center gap-2 mt-3 flex-wrap">
                      {hasDenariiPrice ? (
                        <button
                          onClick={() => buyWithDenarii(slug)}
                          disabled={!canAffordDenarii || purchasing === slug}
                          className="btn-secondary text-xs disabled:opacity-40"
                        >
                          {purchasing === slug ? <Loader2 size={12} className="animate-spin" /> : <Coins size={12} />}
                          {denariiCost===0?'Free':formatDenarii(denariiCost)+' Ð'}
                        </button>
                      ) : (
                        <span className="badge badge-neutral text-[10px]">
                          <Lock size={10} /> Cash only
                        </span>
                      )}
                      {!gifting && (!cashBundles.length || moneyPriceXaf > 0) && (
                      <button
                        onClick={() => moneyPriceXaf===0 ? void claimFreeRelic(slug) : openPaymentModal(relic)}
                        disabled={relicMoneyPriceXaf(relic)<=0 || purchasing===slug}
                        className="btn-primary text-xs disabled:opacity-50"
                      >
                          {moneyPriceXaf > 0 ? moneyPrice : relicMoneyPriceXaf(relic)>0?'Claim free':'Denarii only'}
                      </button>
                      )}
                      {(!gifting || cashGiftId) && moneyPriceXaf > 0 && slug && (
                        <button type="button" className="btn-secondary text-xs" onClick={() => addToCart({
                          key: relic.id, name: relic.name, relicSlug: slug, unitPrice: moneyPriceXaf, quantity: 1,
                        })}>{gifting ? 'Add gift to cart' : 'Add to cart'}</button>
                      )}
                      {(!gifting || cashGiftId) && slug && cashBundles.map(({ size, price }) => (
                        <button key={size} type="button" className="btn-secondary text-xs" onClick={() => price===0 ? void claimFreeRelic(slug,size) : addToCart({
                          key: `${relic.id}:${size}`, name: `${relic.name} (pack of ${size})`,
                          relicSlug: slug, packSize: size, unitPrice: price, quantity: 1,
                        })}>{price===0?'Claim':gifting ? 'Gift' : 'Add'} {size} · {price===0?'Free':formatXaf(price)}</button>
                      ))}
                      {giftRecipientId === 'self' && canUseFromStore && (
                        <button
                          onClick={() => activateOwnedRelic(slug)}
                          disabled={usingRelic === slug}
                          className="btn-secondary text-xs"
                        >
                          {usingRelic === slug ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                          Use
                        </button>
                      )}
                      {hasDenariiPrice && !canAffordDenarii && (
                        <span className="text-[10px] text-stone flex items-center gap-0.5">
                          <Lock size={10} /> Need {denariiCost - denarii} more Ð
                        </span>
                      )}
                      {owned > 0 && slug === RELIC_SLUGS.SWORD_GOLIATH && (
                        <span className="text-[10px] text-stone">Use in Daily Trivia or Quiz</span>
                      )}
                      {owned > 0 && slug === RELIC_SLUGS.LAZARUS_COIN && (
                        <span className="text-[10px] text-stone">Use inside Saturday Quiz before 2:45 PM</span>
                      )}
                      {owned > 0 && slug === RELIC_SLUGS.SIMONS_COIN && (
                        <span className="text-[10px] text-stone">Use once to hold today&apos;s streak steady</span>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
          {relics.length > 0 && relics.every(relic => relicView === 'owned' ? (inventory[relic.id] || 0) === 0 : relicView === 'unowned' ? (inventory[relic.id] || 0) > 0 : false) && (
            <p className="col-span-full rounded-lg border border-border bg-navy-2/55 p-5 text-center text-sm text-ink">No relics in this category. Choose another filter to continue browsing.</p>
          )}
        </div>
      </section>

      {fcxConfirmOpen && fcxExperience && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4" onClick={() => { if (!fcxPurchasing) setFcxConfirmOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="fcx-purchase-title" className="card w-full max-w-sm p-5" onClick={(event) => event.stopPropagation()}>
            <h3 id="fcx-purchase-title" className="font-display text-lg font-semibold text-ink">Confirm FCX ticket</h3>
            <p className="mt-2 text-sm text-stone">{formatFullDenarii(FCX_TICKET_DENARII_COST)} Ð will be deducted for your place in {fcxExperience.title}.</p>
            {fcxPurchaseError && <p role="alert" className="mt-3 text-sm text-coral">{fcxPurchaseError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary text-sm" disabled={fcxPurchasing} onClick={() => setFcxConfirmOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary text-sm" disabled={fcxPurchasing} onClick={() => void buyFcxTicket()}>
                {fcxPurchasing ? <Loader2 size={14} className="animate-spin" /> : <Ticket size={14} />} Confirm purchase
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Payment Method Modal ── */}
      {paymentModalRelic && (
        <div className="fixed inset-0 bg-ink/50 flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setPaymentModalRelic(null)}>
          <div className="card p-6 max-w-lg w-full animate-scale-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-ink">Complete Purchase</h3>
              <button onClick={() => setPaymentModalRelic(null)} className="text-stone hover:text-ink"><X size={20} /></button>
            </div>

            <div className="p-4 rounded-lg bg-surface-2 mb-4 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-sm text-stone">Relic:</span>
                <span className="text-sm font-semibold text-ink">{paymentModalRelic.name}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-stone">Amount:</span>
                <span className="text-sm font-semibold text-gold">{formatXaf(tierRelicCash(paymentModalRelic,billingTier,gifting) * relicPaymentQuantity)}</span>
              </div>
              <p className="text-xs text-stone">This is the amount you will pay at checkout.</p>
            </div>

            {paymentStartError && <p className="text-sm text-coral" role="alert">
              {paymentStartError === 'Insufficient funds.' || paymentStartError === 'Payment approval expired.'
                ? <MobileMoneyFailureMessage reason={paymentStartError} />
                : paymentStartError}
            </p>}
            {paymentResult ? (
              <div className="space-y-4">
                <div key={`${paymentResult.reference}:${paymentResult.status}`} className={cn(
                  'status-surface p-4 rounded-lg border animate-soft-reveal',
                  paymentConfirmed
                    ? 'bg-sage-soft border-sage/30'
                    : paymentRejected
                      ? 'bg-roman/10 border-roman/30'
                      : 'bg-brass/10 border-brass/30',
                )}>
                  <div className="flex items-start gap-3">
                    {paymentConfirmed ? (
                      <CheckCircle2 size={20} className="text-moss flex-shrink-0 mt-0.5" />
                    ) : paymentRejected ? (
                      <X size={20} className="text-roman flex-shrink-0 mt-0.5" />
                    ) : awaitingDirectApproval ? (
                      <Smartphone size={20} className="text-brass flex-shrink-0 mt-0.5" />
                    ) : (
                      <Loader2 size={20} className="text-brass flex-shrink-0 mt-0.5 animate-spin" />
                    )}
                    <div className="space-y-1">
                      <p className="font-display font-semibold text-ink">
                        {paymentConfirmed ? 'Payment Complete' : paymentRejected ? 'Payment unsuccessful' : awaitingDirectApproval ? 'Mobile money approval pending' : 'Awaiting Payment Confirmation'}
                      </p>
                      {awaitingDirectApproval ? <MobileMoneyApprovalHelp key={paymentReference} method={activePaymentMethod} startedAt={paymentResult.approval_started_at} allowAnotherPurchase={checkoutProvider === 'fapshi_direct'} onTimeout={() => void checkPaymentStatus()} /> : (
                        <p className="text-sm text-stone">
                          {paymentRejected && paymentResult.reference.startsWith('fp_')
                            ? <MobileMoneyFailureMessage reason={paymentResult.message} approvalStartedAt={paymentResult.approval_started_at} />
                            : paymentResult.message || 'Approve the prompt on your phone. The relic is added only after the payment is confirmed.'}
                        </p>
                      )}
                      {!awaitingDirectApproval && !paymentConfirmed && !paymentRejected && (
                        <p className="text-xs text-stone">Your inventory is checked automatically while confirmation is pending.</p>
                      )}
                      {(paymentResult.amount_display || paymentResult.amount_local) && (
                        <p className="text-xs text-stone">
                          Amount: <span className="font-semibold text-ink">{paymentResult.amount_display || formatXaf(paymentResult.amount_local)}</span>
                        </p>
                      )}
                      <p className="text-xs text-stone">Reference: <span className="font-mono text-ink">{paymentResult.reference}</span></p>
                      {paymentResult.ussd_code && (
                        <p className="text-xs text-stone">USSD: <span className="font-mono text-ink">{paymentResult.ussd_code}</span></p>
                      )}
                    </div>
                  </div>
                </div>
                {paymentResult.checkout_url && !paymentConfirmed && !paymentRejected && (
                  <a className="btn-primary w-full justify-center" href={paymentResult.checkout_url} target="_blank" rel="noopener noreferrer">
                    Open Fapshi Checkout
                  </a>
                )}
                {awaitingDirectApproval && checkoutProvider === 'fapshi_direct' && (
                  <button type="button" onClick={() => void submitPayment()} disabled={paySubmitting}
                    className="btn-secondary w-full text-sm">
                    {paySubmitting ? 'Requesting payment…' : 'Request another prompt'}
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {paymentRejected ? (
                    <button onClick={retryPayment} className="btn-secondary text-sm">
                      <Smartphone size={14} /> Try Again
                    </button>
                  ) : (
                    <button onClick={checkPaymentStatus} disabled={checkingPayment} className="btn-secondary text-sm">
                      {checkingPayment ? <Loader2 size={14} className="animate-spin" /> : <ShoppingBag size={14} />} Check Status
                    </button>
                  )}
                  <button onClick={() => setPaymentModalRelic(null)} className="btn-primary text-sm">
                    Done
                  </button>
                </div>
              </div>
            ) : checkoutProvider === 'fapshi' ? (
              <div className="space-y-3">
                <p className="text-sm text-stone">Pay with MTN MoMo or Orange Money on Fapshi.</p>
                <button onClick={submitPayment} disabled={paySubmitting} className="btn-primary w-full text-sm disabled:opacity-50">
                  {paySubmitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  {paySubmitting ? 'Preparing checkout…' : 'Continue to Fapshi'}
                </button>
              </div>
            ) : checkoutProvider === 'loading' || checkoutProvider === 'error' ? (
              <p className="text-sm text-stone">{checkoutProvider === 'loading' ? 'Checking payment options…' : 'Checkout is unavailable. Reopen it to try again.'}</p>
            ) : checkoutProvider === 'fapshi_direct' ? (
              <div className="space-y-4">
                <label className="flex items-center justify-between gap-2 text-sm">
                  Quantity
                  <input type="number" min={1} max={2147483647} className="input-field w-20" value={relicPaymentQuantity}
                    disabled={paySubmitting} onChange={event => {
                      const quantity = event.target.valueAsNumber;
                      if (Number.isInteger(quantity)) setRelicPaymentQuantity(Math.max(1, Math.min(2147483647, quantity)));
                    }} />
                </label>
              <DirectMobileMoneyFields userId={profile?.id} countryCode={profile?.country_code}
                method={paymentMethod === 'orange_money' ? paymentMethod : 'mtn_momo'} phone={payPhone}
                busy={paySubmitting} disabled={!canSubmitPayment}
                onMethod={setPaymentMethod} onPhone={setPayPhone} onSubmit={() => void submitPayment()} />
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="text-xs text-stone block mb-2">Payment method</label>
                  <div className="grid grid-cols-3 gap-2">
                    {PAYMENT_METHODS.map((method) => {
                      const MethodIcon = method.icon;
                      return (
                        <button
                          key={method.id}
                          onClick={() => setPaymentMethod(method.id)}
                          className={cn(
                            'p-3 rounded-lg border text-center transition-all text-xs font-medium min-h-[74px]',
                            paymentMethod === method.id
                              ? 'border-brass bg-brass/10 text-ink'
                              : 'border-border bg-surface-2 text-stone hover:border-border-bright',
                          )}
                        >
                          <MethodIcon size={18} className="mx-auto mb-1" />
                          {method.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {paymentMethod === 'other' ? (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-brass/30 bg-brass/10 p-3 text-xs leading-relaxed text-stone">
                      Other providers are not available yet because the app cannot verify them automatically. No request will be recorded and no relic will be granted until a verified provider integration is added.
                    </div>
                    <div>
                      <label className="text-xs text-stone block mb-1">Specify payment method</label>
                      <input
                        className="input-field text-sm"
                        placeholder="PayPal, Apple Pay, bank transfer..."
                        value={otherProvider}
                        onChange={(e) => setOtherProvider(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-stone block mb-1">Account name or payer name</label>
                      <input
                        className="input-field text-sm"
                        placeholder="Name on the payment account"
                        value={otherAccountName}
                        onChange={(e) => setOtherAccountName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-stone block mb-1">Contact for verification</label>
                      <input
                        className="input-field text-sm"
                        placeholder="Email, phone number, or account handle"
                        value={otherContact}
                        onChange={(e) => setOtherContact(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-stone block mb-1">Transaction reference</label>
                      <input
                        className="input-field text-sm"
                        placeholder="Receipt ID, transfer code, PayPal transaction ID..."
                        value={otherTransactionReference}
                        onChange={(e) => setOtherTransactionReference(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-stone block mb-1">Extra note for the instructor</label>
                      <textarea
                        className="input-field text-sm min-h-[80px]"
                        placeholder="Anything else needed to verify this payment"
                        value={paymentNote}
                        onChange={(e) => setPaymentNote(e.target.value)}
                      />
                    </div>
                    <p className="text-[11px] text-stone">The relic will not be added until the payment is verified.</p>
                  </div>
                ) : (
                  <div>
                    <label className="text-xs text-stone block mb-1">{selectedPaymentLabel} phone number</label>
                    <CountryPhoneInput
                      countryCode={profile?.country_code}
                      value={payPhone}
                      onChange={setPayPhone}
                    />
                  </div>
                )}

                <button
                  onClick={submitPayment}
                  disabled={paySubmitting || !canSubmitPayment}
                  className="btn-primary w-full text-sm disabled:opacity-50"
                >
                  {paySubmitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  {paymentMethod === 'other' ? 'Provider Not Available' : `Request ${selectedPaymentLabel} Payment`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
