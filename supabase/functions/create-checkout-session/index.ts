import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { normalizeCampayPhone } from "./_shared/campay.ts";
import { assertFapshiConfigured, fapshiCheckoutUrl, findFapshiPayment, findPendingFapshiPayment, startFapshiPayment, verifyFapshiPayment } from "./_shared/fapshi.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, apikey",
};

type Relic = {
  id: string;
  slug: string;
  name: string;
  description: string;
  money_price_xaf: string | number | null;
  money_price_usd: string | number | null;
};

type SubscriptionPlan = {
  id: string;
  name: string;
  amount_xaf: string | number;
  demo_amount_xaf: string | number;
  duration_days: number;
  is_active: boolean;
};

type CheckoutProduct = {
  slug: string;
  name: string;
  description: string;
  amountXaf: number;
  amountUsd: number;
  purchaseKind: "relic" | "subscription";
  metadata: Record<string, unknown>;
  planId?: string;
  durationDays?: number;
  checkoutMode?: "demo" | "live";
};

type CampayCollectResponse = {
  reference?: string;
  external_reference?: string;
  status?: string;
  message?: string;
  ussd_code?: string;
  operator?: string;
  code?: string;
  operator_reference?: string;
  transaction_reference?: string;
  state?: string;
  data?: Record<string, unknown> | Array<Record<string, unknown>>;
};

type PaymentFinalization = {
  payment_id: string;
  status: string;
  newly_granted?: boolean;
};

type MobileMoneySettings = {
  payout_enabled?: boolean;
  payout_phone_number?: string | null;
  payout_max_amount_xaf?: string | number | null;
};

type SupabaseAuthUserResponse = {
  id?: string;
  email?: string;
};

function optionalEnv(name: string): string | undefined {
  const value = Deno.env.get(name)?.trim();
  return value ? value : undefined;
}

function requiredEnv(name: string): string {
  const value = optionalEnv(name);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Unexpected error";
}

const supabaseUrl = requiredEnv("SUPABASE_URL");
const supabaseServiceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");

const campayEnvironment = (optionalEnv("CAMPAY_ENVIRONMENT") || "PROD").toUpperCase();
const campayBaseUrl =
  optionalEnv("CAMPAY_BASE_URL") ||
  (campayEnvironment === "DEV" ? "https://demo.campay.net" : "https://www.campay.net");
const campayAccessToken = optionalEnv("CAMPAY_ACCESS_TOKEN");
const campayAppUsername = optionalEnv("CAMPAY_APP_USERNAME") || optionalEnv("CAMPAY_APP_ID");
const campayAppPassword = optionalEnv("CAMPAY_APP_PASSWORD") || optionalEnv("CAMPAY_APP_SECRET");
const useFapshi = optionalEnv("PAYMENT_PROVIDER")?.toLowerCase() === "fapshi";
// Enable only after Fapshi authorizes Direct Pay for the live service.
const useFapshiDirect = useFapshi && (optionalEnv("FAPSHI_CHECKOUT_MODE") ?? "direct").toLowerCase() === "direct";
const paymentProvider = useFapshiDirect ? "fapshi_direct" : useFapshi ? "fapshi" : "campay";
const checkoutCurrency = "XAF";
const defaultXafPerUsd = 575;
const configuredXafPerUsd = Number(optionalEnv("XAF_PER_USD") || defaultXafPerUsd);

async function getCampayToken(): Promise<string> {
  if (campayAppUsername && campayAppPassword) {
    const res = await fetch(`${campayBaseUrl}/api/token/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: campayAppUsername, password: campayAppPassword }),
    });
    if (!res.ok) {
      const body = await res.text();
      if (!campayAccessToken) throw new Error(`Campay auth failed: ${res.status} ${body}`);
    } else {
      const data = await res.json();
      const token = data.token || data.access || data.access_token;
      if (token) return token;
      if (!campayAccessToken) throw new Error("Campay auth failed: token response did not include a token.");
    }
  }

  if (campayAccessToken) return campayAccessToken;
  throw new Error("Missing CamPay credentials. Set CAMPAY_APP_USERNAME/CAMPAY_APP_PASSWORD or CAMPAY_ACCESS_TOKEN.");
}

async function getAuthenticatedUser(req: Request): Promise<SupabaseAuthUserResponse & { id: string }> {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("Missing authenticated user token.");
  }

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: supabaseServiceKey,
      Authorization: authorization,
    },
  });
  if (!res.ok) {
    throw new Error("Invalid authenticated user token.");
  }

  const user: SupabaseAuthUserResponse = await res.json();
  if (!user.id) throw new Error("Authenticated user not found.");
  return { ...user, id: user.id };
}

function providerFor(method?: string, otherProvider?: string): string {
  if (method === "mtn_momo") return "MTN MoMo";
  if (method === "orange_money") return "Orange Money";
  if (method === "mobile_money") return "CamPay Mobile Money";
  if (method === "other") return `Other${otherProvider ? `: ${otherProvider}` : ""}`;
  if (method === "card") return "Card";
  return "Other";
}

function isMobileMoneyCollect(method?: string): boolean {
  return method === "mtn_momo" || method === "orange_money" || method === "mobile_money";
}

function normalizeStatus(status?: string): string {
  const value = (status || "").toLowerCase();
  if (["successful", "success", "completed", "confirmed", "complete", "paid"].includes(value)) return "confirmed";
  if (["failed", "cancelled", "canceled", "expired"].includes(value)) return "rejected";
  return "pending";
}

function objectValue(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (Array.isArray(value) && value[0] && typeof value[0] === "object") {
    return value[0] as Record<string, unknown>;
  }
  return {};
}

function isSuccessful(status?: string): boolean {
  return normalizeStatus(status) === "confirmed";
}

async function finalizePayment(
  paymentId: string,
  providerReference: string | null,
  amountXaf: number,
  verification: Record<string, unknown>,
  purchaseKind: "relic" | "subscription",
): Promise<PaymentFinalization> {
  const rpcName = purchaseKind === "subscription"
    ? "finalize_subscription_payment"
    : "finalize_campay_payment";
  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/${rpcName}`, {
    method: "POST",
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_payment_id: paymentId,
      p_provider_reference: providerReference,
      p_verified_amount: amountXaf,
      p_verified_currency: checkoutCurrency,
      p_verification: verification,
    }),
  });
  if (!rpcRes.ok) {
    const body = await rpcRes.text();
    throw new Error(`${rpcName} failed: ${rpcRes.status} ${body}`);
  }
  return await rpcRes.json();
}

async function fetchMobileMoneySettings(): Promise<MobileMoneySettings | null> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/mobile_money_settings?id=eq.1&select=payout_enabled,payout_phone_number,payout_max_amount_xaf`,
    {
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
      },
    },
  );
  if (!res.ok) return null;
  const rows: MobileMoneySettings[] = await res.json();
  return rows[0] || null;
}

async function updatePaymentPayout(
  paymentId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await fetch(`${supabaseUrl}/rest/v1/mobile_money_payments?id=eq.${paymentId}`, {
    method: "PATCH",
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ ...patch, payout_attempted_at: new Date().toISOString() }),
  });
}

async function createPaymentRecord(payload: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${supabaseUrl}/rest/v1/mobile_money_payments`, {
    method: "POST",
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Failed to record payment: ${response.status} ${await response.text()}`);
  }
  const rows: Array<{ id?: string }> = await response.json();
  const id = rows[0]?.id;
  if (!id) throw new Error("Payment record was created without an identifier.");
  return id;
}

async function updatePaymentRecord(paymentId: string, patch: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/mobile_money_payments?id=eq.${paymentId}`, {
    method: "PATCH",
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    throw new Error(`Failed to update payment: ${response.status} ${await response.text()}`);
  }
}

async function rejectPayment(
  paymentId: string,
  providerReference: string | null,
  reason: string,
  verification: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/reject_campay_payment`, {
    method: "POST",
    headers: {
      apikey: supabaseServiceKey,
      Authorization: `Bearer ${supabaseServiceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_payment_id: paymentId,
      p_provider_reference: providerReference,
      p_reason: reason,
      p_verification: verification,
    }),
  });
  if (!response.ok) {
    throw new Error(`reject_campay_payment failed: ${response.status} ${await response.text()}`);
  }
}

async function attemptCampayPayout(
  paymentId: string,
  amountXaf: number,
  externalReference: string,
  token: string,
): Promise<void> {
  const settings = await fetchMobileMoneySettings();
  if (!settings?.payout_enabled || !settings.payout_phone_number) return;

  const payoutPhone = normalizeCampayPhone(settings.payout_phone_number);
  if (!payoutPhone) {
    await updatePaymentPayout(paymentId, {
      payout_status: "failed",
      payout_error: "The configured payout phone number is not a valid Cameroon mobile money number.",
    });
    return;
  }

  const configuredMax = Number(settings.payout_max_amount_xaf);
  const payoutAmount = Number.isFinite(configuredMax) && configuredMax > 0
    ? Math.min(amountXaf, Math.round(configuredMax))
    : amountXaf;
  if (payoutAmount <= 0) return;

  await updatePaymentPayout(paymentId, {
    payout_status: "pending",
    payout_amount_xaf: payoutAmount,
    payout_error: null,
  });

  const payoutRes = await fetch(`${campayBaseUrl}/api/withdraw/`, {
    method: "POST",
    headers: {
      "Authorization": `Token ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: payoutAmount.toString(),
      currency: checkoutCurrency,
      to: payoutPhone,
      description: `Full Circle payout for payment ${externalReference}`,
      external_reference: `${externalReference}_payout`,
    }),
  });

  const payoutBody = await payoutRes.text();
  let payoutJson: Record<string, unknown> = {};
  try {
    payoutJson = payoutBody ? JSON.parse(payoutBody) : {};
  } catch {
    payoutJson = { message: payoutBody };
  }

  if (!payoutRes.ok) {
    await updatePaymentPayout(paymentId, {
      payout_status: "failed",
      payout_error: `Campay withdraw error: ${payoutRes.status} ${payoutBody}`,
    });
    return;
  }

  const payoutStatus = String(payoutJson.status || "").toLowerCase();
  await updatePaymentPayout(paymentId, {
    payout_status: payoutStatus === "successful" || payoutStatus === "success" ? "successful" : "pending",
    payout_reference: payoutJson.reference || null,
    payout_amount_xaf: payoutAmount,
    payout_error: null,
  });
}

function formatXaf(amountXaf: number): string {
  return `${amountXaf.toLocaleString("en-US")} FCFA`;
}

function moneyPriceXafForRelic(relic: Relic): number {
  const explicitXaf = Number(relic.money_price_xaf);
  if (Number.isFinite(explicitXaf) && explicitXaf > 0) return Math.round(explicitXaf);

  const legacyUsd = Number(relic.money_price_usd);
  if (Number.isFinite(legacyUsd) && legacyUsd > 0) return Math.round(legacyUsd * xafPerUsdForLegacy());

  throw new Error("Relic has no real-money price");
}

function xafPerUsdForLegacy(): number {
  if (Number.isFinite(configuredXafPerUsd) && configuredXafPerUsd > 0) return configuredXafPerUsd;
  return defaultXafPerUsd;
}

function legacyUsdForRecord(relic: Relic, amountXaf: number): number {
  const legacyUsd = Number(relic.money_price_usd);
  if (Number.isFinite(legacyUsd) && legacyUsd > 0) return legacyUsd;
  return Number((amountXaf / xafPerUsdForLegacy()).toFixed(2));
}

async function fetchRelicProduct(relicSlug: string): Promise<CheckoutProduct> {
  const relicRes = await fetch(
    `${supabaseUrl}/rest/v1/relic_types?slug=eq.${encodeURIComponent(relicSlug)}&is_active=eq.true&select=id,slug,name,description,money_price_xaf,money_price_usd`,
    {
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
      },
    },
  );
  if (!relicRes.ok) throw new Error(`Failed to fetch relic: ${relicRes.status}`);
  const relics: Relic[] = await relicRes.json();
  const relic = relics[0];
  if (!relic) throw new Error("Relic not found");
  const amountXaf = moneyPriceXafForRelic(relic);
  return {
    slug: relic.slug,
    name: relic.name,
    description: relic.description || relic.name,
    amountXaf,
    amountUsd: legacyUsdForRecord(relic, amountXaf),
    purchaseKind: "relic",
    metadata: {},
  };
}

async function fetchSubscriptionProduct(planId: string): Promise<CheckoutProduct> {
  const planRes = await fetch(
    `${supabaseUrl}/rest/v1/subscription_plans?id=eq.${encodeURIComponent(planId)}&is_active=eq.true&select=id,name,amount_xaf,demo_amount_xaf,duration_days,is_active`,
    {
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
      },
    },
  );
  if (!planRes.ok) throw new Error(`Failed to fetch subscription plan: ${planRes.status}`);
  const plans: SubscriptionPlan[] = await planRes.json();
  const plan = plans[0];
  if (!plan) throw new Error("The subscription plan is not available.");
  const checkoutMode = !useFapshi && campayEnvironment === "DEV" ? "demo" : "live";
  const amountXaf = Math.round(Number(
    checkoutMode === "demo" ? plan.demo_amount_xaf : plan.amount_xaf,
  ));
  if (!Number.isFinite(amountXaf) || amountXaf <= 0) {
    throw new Error("The subscription plan has no valid checkout price.");
  }
  return {
    slug: `subscription-${plan.id}`,
    name: plan.name,
    description: `${plan.name} subscription for ${plan.duration_days} days`,
    amountXaf,
    amountUsd: Number((amountXaf / xafPerUsdForLegacy()).toFixed(2)),
    purchaseKind: "subscription",
    metadata: { plan_id: plan.id, duration_days: plan.duration_days, checkout_mode: checkoutMode },
    planId: plan.id,
    durationDays: plan.duration_days,
    checkoutMode,
  };
}

function isDirectPaymentMethod(method: unknown): method is "mtn_momo" | "orange_money" {
  return method === "mtn_momo" || method === "orange_money";
}

async function startFcxCheckout(
  user: SupabaseAuthUserResponse & { id: string }, eventId: string, amount: number,
  method: unknown, customerPhone: unknown, retryRejected = true,
): Promise<Response> {
  if (!useFapshi) return Response.json({ error: "FCX checkout is unavailable." }, { status: 503, headers: corsHeaders });
  if (!/^[0-9a-f-]{36}$/i.test(eventId) || !Number.isInteger(amount) || amount < 300) {
    return Response.json({ error: "Refresh FCX details and confirm the ticket price." }, { status: 400, headers: corsHeaders });
  }
  if (useFapshiDirect && !isDirectPaymentMethod(method)) {
    return Response.json({ error: "Refresh Full Circle and choose MTN MoMo or Orange Money." }, { status: 409, headers: corsHeaders });
  }
  const phone = useFapshiDirect ? normalizeCampayPhone(customerPhone) : null;
  if (useFapshiDirect && !phone) {
    return Response.json({ error: "Enter a valid Cameroon mobile money number." }, { status: 400, headers: corsHeaders });
  }
  const mobileMoney = phone ? { phone: phone.slice(3), method: isDirectPaymentMethod(method) ? method : undefined } : undefined;
  assertFapshiConfigured();
  const reservation = await fetch(`${supabaseUrl}/rest/v1/rpc/reserve_fcx_fapshi_checkout`, {
    method: "POST",
    headers: { apikey: supabaseServiceKey, Authorization: `Bearer ${supabaseServiceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_user_id: user.id, p_event_id: eventId, p_reference: `fp_${crypto.randomUUID()}`, p_displayed_amount: amount }),
  });
  if (!reservation.ok) {
    const problem = await reservation.json().catch(() => ({}));
    return Response.json({ error: problem.code === "P0001" ? problem.message : "FCX checkout is unavailable." }, {
      status: 409, headers: corsHeaders,
    });
  }
  const payment = await reservation.json() as {
    id: string; reference: string; amount: number; title: string; checkout_url?: string; created: boolean;
  };
  let checkoutUrl = fapshiCheckoutUrl(payment.checkout_url);
  let approvalStartedAt: string | undefined;
  let status = "pending";
  let paymentMethod = method;
  if (useFapshiDirect && !payment.created) {
    const existing = await findFapshiPayment(payment.reference);
    if (existing?.user_id === user.id) {
      paymentMethod = existing.payment_method;
      status = await verifyFapshiPayment(existing).catch(() => "pending");
      if (status === "rejected" && retryRejected) {
        return startFcxCheckout(user, eventId, amount, method, customerPhone, false);
      }
    }
  }
  if (payment.created) {
    if (mobileMoney) {
      try {
        await updatePaymentRecord(payment.id, { sender_phone: phone, payment_method: method });
      } catch (error) {
        await rejectPayment(payment.id, null, "Could not prepare this FCX payment.", {});
        throw error;
      }
    }
    const result = await startFapshiPayment({
      amount: payment.amount, reference: payment.reference, name: payment.title, mobileMoney,
    });
    if (result.declined) {
      await rejectPayment(payment.id, result.transId ?? null, result.reason ?? "Fapshi could not start this payment.", {});
      return Response.json({ error: result.reason ?? "Fapshi could not start this payment. Try again later." }, { status: 502, headers: corsHeaders });
    }
    if (result.transId) {
      if (mobileMoney) approvalStartedAt = new Date().toISOString();
      await updatePaymentRecord(payment.id, {
        provider_reference: result.transId, fapshi_checkout_url: result.checkoutUrl,
      }).catch(() => {});
    }
    checkoutUrl = result.checkoutUrl ?? null;
  }
  return Response.json({
    status, reference: payment.reference, payment_id: payment.id, provider: "Fapshi",
    approval_started_at: approvalStartedAt, payment_method: paymentMethod,
    amount_local: payment.amount, currency_code: "XAF", checkout_url: checkoutUrl,
  }, { headers: corsHeaders });
}

async function startCartCheckout(
  userId: string, method: unknown, customerPhone: unknown, amount: unknown,
  relics: unknown, eventId: unknown, ticketQuantity: unknown, attendeeKind?: unknown, attendeeId?: unknown, giftRecipientId?: unknown,
): Promise<Response> {
  const phone = normalizeCampayPhone(customerPhone);
  if (!useFapshiDirect) {
    return Response.json({ error: "Mobile money cart checkout is unavailable." }, { status: 503, headers: corsHeaders });
  }
  const quantity = ticketQuantity ?? 0;
  if (!phone || !isDirectPaymentMethod(method) || typeof amount !== "number" ||
      !Number.isSafeInteger(amount) || amount < 100 || typeof quantity !== "number" ||
      !Number.isInteger(quantity) || quantity < 0 || quantity > 2147483647 ||
      (quantity > 0 && (typeof eventId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(eventId))) ||
      !Array.isArray(relics) || (!relics.length && !quantity) ||
      relics.some(item => !item || typeof item.slug !== "string" ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 2147483647 || (item.pack_size != null &&
        (!Number.isInteger(item.pack_size) || item.pack_size < 1 || item.pack_size > 2147483647)))) {
    return Response.json({ error: "Review the cart and enter a valid Cameroon mobile money number." }, {
      status: 400, headers: corsHeaders,
    });
  }

  assertFapshiConfigured();
  const reference = `fp_${crypto.randomUUID()}`;
  const attendeeSelected = attendeeKind !== undefined;
  if (attendeeSelected && (!quantity || !["self", "member", "guest"].includes(String(attendeeKind)) ||
    (attendeeKind === "member" && (typeof attendeeId !== "string" || !/^[0-9a-f-]{36}$/i.test(attendeeId))))) {
    return Response.json({ error: "Choose who the FCX ticket is for." }, { status: 400, headers: corsHeaders });
  }
  const reservationRpc = attendeeSelected ? "reserve_fcx_attendee_cart" : "reserve_fapshi_cart";
  const reservation = await fetch(`${supabaseUrl}/rest/v1/rpc/${reservationRpc}`, {
    method: "POST",
    headers: { apikey: supabaseServiceKey, Authorization: `Bearer ${supabaseServiceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_user_id: userId, p_reference: reference, p_phone: phone, p_method: method,
      p_displayed_amount: amount, p_relics: relics.map(({ slug, quantity, pack_size }) => ({ slug, quantity, pack_size })),
      p_event_id: quantity ? eventId : null, p_ticket_quantity: quantity, p_xaf_per_usd: xafPerUsdForLegacy(),
      ...(attendeeSelected ? {} : { p_gift_recipient_id: giftRecipientId === undefined || giftRecipientId === null ? null : giftRecipientId }),
      ...(attendeeSelected ? { p_attendee_kind: attendeeKind, p_attendee_id: attendeeKind === "member" ? attendeeId : null } : {}),
    }),
  });
  if (!reservation.ok) {
    const problem = await reservation.json().catch(() => ({}));
    return Response.json({ error: problem.code === "P0001" ? problem.message : "Cart checkout is unavailable." }, {
      status: 409, headers: corsHeaders,
    });
  }
  const payment = await reservation.json() as { id: string; amount: number };
  const result = await startFapshiPayment({
    amount: payment.amount, reference, name: "Market cart", mobileMoney: { phone: phone.slice(3), method },
  });
  if (result.declined) {
    await rejectPayment(payment.id, result.transId ?? null, result.reason ?? "Fapshi could not start this payment.", {});
    return Response.json({ error: result.reason ?? "The payment prompt could not be sent. Try again." }, { status: 502, headers: corsHeaders });
  }
  const approvalStartedAt = result.transId ? new Date().toISOString() : undefined;
  if (result.transId) await updatePaymentRecord(payment.id, { provider_reference: result.transId }).catch(() => {});
  return Response.json({
    status: "pending", reference, payment_id: payment.id, payment_method: method, provider: "Fapshi",
    amount_local: payment.amount, currency_code: "XAF", approval_started_at: approvalStartedAt,
  }, { headers: corsHeaders });
}

async function startTournamentEntry(userId:string,roomId:unknown,method:unknown,customerPhone:unknown,amount:unknown):Promise<Response>{
 const phone=normalizeCampayPhone(customerPhone);
 if(!useFapshiDirect||!phone||!isDirectPaymentMethod(method)||typeof roomId!=="string"||! /^[0-9a-f-]{36}$/i.test(roomId)||amount!==200) return Response.json({error:"Review your tournament entry and mobile money number."},{status:400,headers:corsHeaders});
 assertFapshiConfigured();
 const reference=`fp_${crypto.randomUUID()}`;
 const reservation=await fetch(`${supabaseUrl}/rest/v1/rpc/reserve_tournament_entry`,{method:"POST",headers:{apikey:supabaseServiceKey,Authorization:`Bearer ${supabaseServiceKey}`,"Content-Type":"application/json"},body:JSON.stringify({p_user_id:userId,p_room_id:roomId,p_reference:reference,p_phone:phone,p_method:method,p_displayed_amount:amount})});
 if(!reservation.ok){const problem=await reservation.json().catch(()=>({}));return Response.json({error:problem.code==="P0001"?problem.message:"Tournament entry unavailable."},{status:409,headers:corsHeaders});}
 const payment=await reservation.json() as {id:string;reference:string;amount:number;created:boolean};
 let approvalStartedAt:string|undefined;let status="pending";
 if(!payment.created){const existing=await findFapshiPayment(payment.reference);if(existing?.user_id===userId)status=await verifyFapshiPayment(existing).catch(()=>"pending");}
 else {
 const result=await startFapshiPayment({amount:payment.amount,reference:payment.reference,name:"Tournament entry",mobileMoney:{phone:phone.slice(3),method}});
 if(result.declined){await rejectPayment(payment.id,result.transId??null,result.reason??"The payment prompt could not be sent.",{});return Response.json({error:result.reason??"The payment prompt could not be sent."},{status:502,headers:corsHeaders});}
 if(result.transId){approvalStartedAt=new Date().toISOString();await updatePaymentRecord(payment.id,{provider_reference:result.transId}).catch(()=>{});}
 }
 return Response.json({status,reference:payment.reference,payment_id:payment.id,provider:"Fapshi",payment_method:method,amount_local:payment.amount,currency_code:"XAF",approval_started_at:approvalStartedAt},{headers:corsHeaders});
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const {
      relic_slug, user_id, payment_method, customer_phone, other_provider, payment_note,
      displayed_amount_xaf, purchase_kind, subscription_plan_id, quote_only, provider_only, fcx_event_id, cart_relics, ticket_quantity, attendee_kind, attendee_id, gift_recipient_id, tournament_room_id,
    } = await req.json();

    const purchaseKind: "relic" | "subscription" = purchase_kind === "subscription"
      ? "subscription"
      : "relic";

    if (!user_id || (purchase_kind !== "fcx_ticket" && purchase_kind !== "cart" && purchaseKind === "relic" && !relic_slug && provider_only !== true)) {
      return new Response(JSON.stringify({ error: "A product and user_id are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authenticatedUser = await getAuthenticatedUser(req);
    if (authenticatedUser.id !== user_id) {
      return new Response(JSON.stringify({ error: "Checkout user mismatch" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (purchase_kind === "cart") {
      if(tournament_room_id) return await startTournamentEntry(user_id,tournament_room_id,payment_method,customer_phone,displayed_amount_xaf);
      return await startCartCheckout(user_id, payment_method, customer_phone, displayed_amount_xaf, cart_relics, fcx_event_id, ticket_quantity, attendee_kind, attendee_id, gift_recipient_id);
    }

    if (purchase_kind === "fcx_ticket") {
      return await startFcxCheckout(authenticatedUser, String(fcx_event_id ?? ""), Number(displayed_amount_xaf), payment_method, customer_phone);
    }

    if (provider_only === true) {
      return Response.json({ payment_provider: paymentProvider }, { headers: corsHeaders });
    }

    const product = purchaseKind === "subscription"
      ? await fetchSubscriptionProduct(String(subscription_plan_id || "monthly"))
      : await fetchRelicProduct(String(relic_slug));
    let amountXaf = product.amountXaf;
    let amountUsd = product.amountUsd;
    // Validate the target on the server before creating a charge.
    // The buyer remains the authenticated payment owner; only the purchased
    // relic is delivered to the chosen cadet after verification.
    let giftRecipientId: string | null = null;
    if (gift_recipient_id !== undefined && gift_recipient_id !== null && gift_recipient_id !== '' && gift_recipient_id !== user_id) {
      if (purchaseKind !== 'relic' || typeof gift_recipient_id !== 'string' ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(gift_recipient_id)) {
        return Response.json({ error: 'Choose a valid cadet recipient for a relic gift.' }, { status: 400, headers: corsHeaders });
      }
      const permission = await fetch(`${supabaseUrl}/rest/v1/rpc/assert_cash_gift_recipient`, {
        method: 'POST',
        headers: { apikey: supabaseServiceKey, Authorization: `Bearer ${supabaseServiceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_buyer: user_id, p_recipient: gift_recipient_id }),
      });
      if (!permission.ok) return Response.json({ error: 'This cadet is not eligible to receive your gift.' }, { status: 403, headers: corsHeaders });
      giftRecipientId = gift_recipient_id;
    }

    if (product.purchaseKind === "relic") {
      const quote = await fetch(`${supabaseUrl}/rest/v1/rpc/fc_cash_relic_quote`, {
        method: "POST", headers: { apikey: supabaseServiceKey, Authorization: `Bearer ${supabaseServiceKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_user: user_id, p_slug: relic_slug, p_gift: Boolean(giftRecipientId) }),
      });
      if (!quote.ok) throw new Error("Relic price unavailable. Try again.");
      const price = await quote.json();
      if (price === 0) return Response.json({ error: "Claim your free Premium relic in the Market." }, {status:409,headers:corsHeaders});
      if (!Number.isInteger(price) || price<=0) throw new Error("Relic cash price unavailable.");
      amountXaf=price;
      amountUsd=Number((price/xafPerUsdForLegacy()).toFixed(2));
    }
    if (quote_only === true) {
      if (product.purchaseKind !== "subscription") {
        return new Response(JSON.stringify({ error: "Quote-only checkout is available for subscriptions." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        status: "quote",
        plan_id: product.planId,
        name: product.name,
        amount_local: amountXaf,
        currency_code: checkoutCurrency,
        amount_display: formatXaf(amountXaf),
        duration_days: product.durationDays,
        checkout_mode: product.checkoutMode,
        payment_provider: paymentProvider,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const displayedAmountXaf = Number(displayed_amount_xaf);
    if (
      Number.isFinite(displayedAmountXaf) &&
      Math.round(displayedAmountXaf) !== amountXaf
    ) {
      return new Response(JSON.stringify({
        error: `Price changed. Please reopen checkout and confirm ${formatXaf(amountXaf)}.`,
        amount_local: amountXaf,
        currency_code: checkoutCurrency,
        amount_display: formatXaf(amountXaf),
      }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const externalReference = `fc_${crypto.randomUUID()}`;
    const provider = providerFor(payment_method, other_provider);
    const localAmount = amountXaf.toString();

    if (!useFapshi && payment_method === "other") {
      return new Response(JSON.stringify({
        error: "This payment provider is not connected for automatic verification yet. Choose MTN MoMo or Orange Money.",
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (useFapshi) {
      const directMethod = isDirectPaymentMethod(payment_method);
      if (useFapshiDirect ? !directMethod : payment_method !== "fapshi_hosted") {
        return Response.json({ error: "Payment options changed. Refresh Full Circle and choose a payment method." }, {
          status: 409, headers: corsHeaders,
        });
      }
      const phone = useFapshiDirect ? normalizeCampayPhone(customer_phone) : null;
      if (useFapshiDirect && !phone) {
        return Response.json({ error: "Enter a valid Cameroon mobile money number." }, {
          status: 400, headers: corsHeaders,
        });
      }
      if (!Number.isInteger(amountXaf) || amountXaf < (useFapshiDirect && product.purchaseKind === "relic" ? 100 : 300) || displayedAmountXaf !== amountXaf) {
        return Response.json({ error: `Reopen checkout to confirm the price of ${formatXaf(amountXaf)}.` }, {
          status: 409, headers: corsHeaders,
        });
      }
      assertFapshiConfigured();
      const mobileMoney = phone ? { phone: phone.slice(3), method: isDirectPaymentMethod(payment_method) ? payment_method : undefined } : undefined;
      const reference = `fp_${crypto.randomUUID()}`;
      const paymentResponse = (
        id: string, ref: string, amount: number, checkoutUrl: string | null | undefined,
        approvalStartedAt?: string, status = "pending", method = payment_method,
      ) =>
        Response.json({
          status,
          reference: ref,
          payment_id: id,
          payment_method: method,
          approval_started_at: approvalStartedAt,
          provider: "Fapshi",
          amount_local: amount,
          currency_code: checkoutCurrency,
          amount_display: formatXaf(amount),
          checkout_url: checkoutUrl,
          message: checkoutUrl
            ? "Open Fapshi to pay with MTN MoMo or Orange Money."
            : approvalStartedAt
              ? "Approve the mobile money prompt on your phone with your PIN. Full Circle will confirm the payment here."
              : "A checkout is pending. Check its status before trying again.",
        }, { headers: corsHeaders });
      const reservePayment = () => createPaymentRecord({
        user_id,
        relic_slug: product.slug,
        relic_name: product.name,
        purchase_kind: product.purchaseKind,
        purchase_metadata: giftRecipientId ? { ...product.metadata, gift_recipient_id: giftRecipientId } : product.metadata,
        amount_usd: amountUsd,
        amount_local: amountXaf,
        currency_code: checkoutCurrency,
        provider: "Fapshi",
        sender_phone: phone ?? "",
        status: "pending",
        reference,
        external_reference: reference,
        payment_method,
      });
      let paymentId: string;
      try {
        paymentId = await reservePayment();
      } catch (error) {
        if (useFapshiDirect && product.purchaseKind === "relic") throw error;
        const existing = await findPendingFapshiPayment(user_id, product.slug);
        if (!existing) throw error;
        const status = useFapshiDirect ? await verifyFapshiPayment(existing).catch(() => "pending") : "pending";
        if (status === "rejected") {
          try {
            paymentId = await reservePayment();
          } catch (retryError) {
            const concurrent = await findPendingFapshiPayment(user_id, product.slug);
            if (!concurrent) throw retryError;
            return paymentResponse(concurrent.id, concurrent.reference, Number(concurrent.amount_local),
              fapshiCheckoutUrl(concurrent.fapshi_checkout_url), undefined,
              concurrent.status, concurrent.payment_method ?? payment_method);
          }
        } else {
          return paymentResponse(existing.id, existing.reference, Number(existing.amount_local),
            fapshiCheckoutUrl(existing.fapshi_checkout_url), undefined,
            status, existing.payment_method ?? payment_method);
        }
      }
      const result = await startFapshiPayment({
        amount: amountXaf,
        reference,
        name: product.name,
        mobileMoney,
      });
      if (result.declined) {
        await rejectPayment(paymentId, result.transId ?? null, result.reason ?? "Fapshi could not start this payment.", {});
        return Response.json({ error: result.reason ?? "Fapshi could not start this payment. Try again later." }, {
          status: 502, headers: corsHeaders,
        });
      }
      const approvalStartedAt = mobileMoney && result.transId ? new Date().toISOString() : undefined;
      if (result.transId) {
        await updatePaymentRecord(paymentId, {
          provider_reference: result.transId,
          fapshi_checkout_url: result.checkoutUrl,
        }).catch(() => {});
      }
      return paymentResponse(paymentId, reference, amountXaf, result.checkoutUrl, approvalStartedAt);
    }

    const token = await getCampayToken();

    if (isMobileMoneyCollect(payment_method)) {
      const campayPhone = normalizeCampayPhone(customer_phone);
      if (!campayPhone) {
        return new Response(JSON.stringify({
          error: "Enter a valid Cameroon mobile money number, for example 6XX XXX XXX.",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const collectData: Record<string, unknown> = {
        amount: localAmount,
        currency: checkoutCurrency,
        from: campayPhone,
        description: product.description,
        external_reference: externalReference,
      };

      // Persist the expected amount and our external reference before asking
      // CamPay to collect. This guarantees that even an immediate webhook has
      // a transaction to verify and settle.
      const paymentId = await createPaymentRecord({
        user_id,
        relic_slug: product.slug,
        relic_name: product.name,
        purchase_kind: product.purchaseKind,
        purchase_metadata: giftRecipientId ? { ...product.metadata, gift_recipient_id: giftRecipientId } : product.metadata,
        amount_usd: amountUsd,
        amount_local: amountXaf,
        currency_code: checkoutCurrency,
        provider,
        sender_phone: campayPhone,
        status: "pending",
        reference: externalReference,
        external_reference: externalReference,
        provider_reference: null,
        payment_method,
        payment_details: payment_note || null,
      });

      const collectRes = await fetch(`${campayBaseUrl}/api/collect/`, {
        method: "POST",
        headers: {
          "Authorization": `Token ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(collectData),
      });

      const collectBody = await collectRes.text();
      let collectJson: CampayCollectResponse = {};
      try {
        collectJson = collectBody ? JSON.parse(collectBody) : {};
      } catch {
        collectJson = { message: collectBody };
      }

      if (!collectRes.ok) {
        await rejectPayment(
          paymentId,
          String(collectJson.reference || "") || null,
          `Campay collect error: ${collectRes.status}`,
          collectJson as Record<string, unknown>,
        );
        return new Response(JSON.stringify({
          error: collectJson.message || "CamPay could not start this payment. Please try again.",
          status: "rejected",
          reference: externalReference,
        }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const collectDetails = objectValue(collectJson.data);
      const collectStatus = String(
        collectDetails.status || collectDetails.state || collectJson.status || collectJson.state || "",
      );
      const providerReference = String(
        collectDetails.reference || collectDetails.transaction_reference
          || collectJson.reference || collectJson.transaction_reference || "",
      ) || null;
      const collectPaymentStatus = normalizeStatus(collectStatus);
      const operator = String(collectDetails.operator || collectJson.operator || "") || null;
      const ussdCode = String(collectDetails.ussd_code || collectJson.ussd_code || "") || null;
      const collectMessage = String(collectDetails.message || collectJson.message || "");

      await updatePaymentRecord(paymentId, {
        provider_reference: providerReference,
        operator,
        ussd_code: ussdCode,
      });

      let finalization: PaymentFinalization | null = null;
      if (isSuccessful(collectStatus)) {
        finalization = await finalizePayment(
          paymentId,
          providerReference,
          amountXaf,
          collectJson as Record<string, unknown>,
          product.purchaseKind,
        );
        if (finalization.newly_granted) {
          await attemptCampayPayout(paymentId, amountXaf, externalReference, token);
        }
      } else if (collectPaymentStatus === "rejected") {
        await rejectPayment(
          paymentId,
          providerReference,
          String(collectStatus || collectMessage || "Payment was rejected."),
          collectJson as Record<string, unknown>,
        );
      }

      return new Response(JSON.stringify({
        status: finalization?.status || collectStatus || collectPaymentStatus || "pending",
        payment_id: paymentId,
        reference: externalReference,
        amount_local: amountXaf,
        currency_code: checkoutCurrency,
        amount_display: formatXaf(amountXaf),
        provider_reference: providerReference,
        provider,
        operator,
        ussd_code: ussdCode,
        message: isSuccessful(collectStatus)
          ? product.purchaseKind === "subscription"
            ? "Payment confirmed. Your Full Circle subscription is active."
            : "Payment confirmed. Your relic has been added to your inventory."
          : collectMessage || (product.purchaseKind === "subscription"
            ? "Payment request sent. Approve the prompt on your phone. Your subscription will activate after confirmation."
            : "Payment request sent. Approve the prompt on your phone. The relic will be added after confirmation."),
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      error: "This payment method is not connected for automatic verification.",
    }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: errorMessage(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
