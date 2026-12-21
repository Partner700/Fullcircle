import type { RelicType } from './types';

export function relicMoneyPriceXaf(relic: Pick<RelicType, 'money_price_xaf' | 'money_price_usd'>): number {
  const explicitXaf = Number(relic.money_price_xaf);
  if (Number.isFinite(explicitXaf) && explicitXaf > 0) return Math.round(explicitXaf);
  const legacyUsd = Number(relic.money_price_usd);
  return Number.isFinite(legacyUsd) && legacyUsd > 0 ? Math.round(legacyUsd * 575) : 0;
}

export function relicCashBundles(relic: Pick<RelicType, 'cash_bundles'>) {
  return Object.entries(relic.cash_bundles ?? {}).map(([size, price]) => ({
    size: Number(size),
    price,
  })).sort((first, second) => first.size - second.size);
}

import { tierPrice, type BillingTier } from './billingTier';
type PricedRelic = Pick<RelicType,'denarii_cost'|'money_price_xaf'|'money_price_usd'>;
export function expensiveRelic(relic:PricedRelic){return (Number(relic.denarii_cost)||relicMoneyPriceXaf(relic)*20)>=5000;}
export function tierRelicDenarii(relic:PricedRelic,tier:BillingTier,gift=false){return tierPrice(tier,Number(relic.denarii_cost||0),expensiveRelic(relic),false,gift);}
export function tierRelicCash(relic:PricedRelic,tier:BillingTier,gift=false){return tierPrice(tier,relicMoneyPriceXaf(relic),expensiveRelic(relic),true,gift);}
export function tierRelicBundles(relic:PricedRelic & Pick<RelicType,'cash_bundles'>,tier:BillingTier,gift=false){return relicCashBundles(relic).map(b=>({...b,price:tierPrice(tier,Number(b.price),expensiveRelic(relic),true,gift)}));}
