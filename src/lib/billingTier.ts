import { useEffect, useState } from 'react';
import { supabase } from './supabase';
export type BillingTier = 'legacy' | 'free' | 'standard' | 'premium';
export function useBillingTier(): BillingTier {
  const [tier,setTier]=useState<BillingTier>('legacy');
  useEffect(()=>{let cancelled=false; const refresh=()=>{void supabase.rpc('get_my_billing_tier').then(({data,error})=>{if(!cancelled&&!error&&['legacy','free','standard','premium'].includes(data))setTier(data as BillingTier);});};refresh();window.addEventListener('focus',refresh);window.addEventListener('full-circle:billing-changed',refresh);const timer=window.setInterval(refresh,60000);return()=>{cancelled=true;window.removeEventListener('focus',refresh);window.removeEventListener('full-circle:billing-changed',refresh);window.clearInterval(timer);};},[]);
  return tier;
}
export function tierPrice(tier:BillingTier,base:number,expensive:boolean,cash=false,gift=false):number {
 if(base<=0||gift||tier==='legacy'||tier==='free')return base;
 if(tier==='premium'&&!expensive)return 0;
 const amount=Math.ceil(base/(tier==='premium'?4:2));
 return cash?Math.min(base,Math.max(100,amount)):amount;
}
