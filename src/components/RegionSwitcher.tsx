import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import { AppSelect } from './AppSelect';
import { Globe2,X,MapPin,Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import { supabase } from '../lib/supabase';
import { countryName,countries,cityKey,canSwitchCity,requiredCityTier,type CityRegion } from '../lib/regionAccess';
const countryOptions = countries.map(({code,name})=>({value:code,label:name}));
type Choice={ id:string;country_code:string;city:string };
export function RegionSwitcher(){
 const {profile}=useAuth();const {openSubscription}=useSubscriptionAccess();
 const [active,setActive]=useState<CityRegion|null>(null);
 const [loaded,setLoaded]=useState(false),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [country,setCountry]=useState(profile?.country_code||'CM'),[city,setCity]=useState(''),[choices,setChoices]=useState<Choice[]>([]);
 const last=useRef<string|null>(null);
 useEffect(()=>{let cancelled=false;last.current=null;setLoaded(false);
  const refresh=async()=>{const {data,error}=await supabase.rpc('get_my_region');if(cancelled||error)return;
    const next=data as CityRegion|null;
    if(last.current&&next?.id&&last.current!==next.id){window.location.reload();return;}
    last.current=next?.id||null;setActive(next);setLoaded(true);};
  void refresh();const timer=window.setInterval(refresh,30000);window.addEventListener('focus',refresh);
  return()=>{cancelled=true;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
 },[profile?.id]);
 const show=async()=>{setError('');setCountry(active?.country_code||profile?.country_code||'CM');setCity(active?.city||'');setOpen(true);
 if(active){const {data,error}=await supabase.rpc('list_community_regions');if(!error)setChoices((data||[]) as Choice[]);}};
 const close=()=>{if(!busy)setOpen(false);};
 const commit=async(candidateCountry=country,candidateCity=city)=>{
  if(busy||candidateCity.trim().length<2)return;
  if(active&&!canSwitchCity(active.tier,active.home_country_code,active.home_city,candidateCountry,candidateCity)){
    const required=requiredCityTier(active.home_country_code,candidateCountry);setOpen(false);openSubscription(required==='international'?'International subscription to switch countries':'Premium subscription to switch cities nationally');return;
  }
  if(!active&&!window.confirm('Confirm '+candidateCity.trim()+', '+countryName(candidateCountry)+' as your permanent home city? Your tent and account history will stay unchanged.'))return;
  setBusy(true);setError('');
  try{const {error}=await supabase.rpc(active?'switch_my_region':'confirm_my_region',{p_country:candidateCountry,p_city:candidateCity});
     if(error)throw error;window.location.reload();
  }catch(e:unknown){setError((e as {message?:string})?.message||'Could not change your city.');setBusy(false);}
 };
 const candidates=choices.filter(item=>item.country_code===country&&(!city||cityKey(item.city).includes(cityKey(city)))).slice(0,30);
 if(!profile||!loaded)return null;
 return <>
 <button type="button" onClick={()=>void show()} aria-label="Choose active community city" className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full border border-border-bright bg-surface/80 px-2 py-1 text-[10px] font-bold text-peri"><Globe2 size={13}/><span className="truncate">{active?countryName(active.country_code)+' · '+active.city:'Confirm home city'}</span></button>
 {open&&createPortal(<div role="presentation" className="fixed inset-0 z-[2147483620] flex items-center justify-center bg-black/60 p-3" onClick={e=>{if(e.target===e.currentTarget)close();}}><section role="dialog" aria-modal="true" aria-label="Community region" className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border border-border bg-surface p-4 shadow-xl">
 <div className="flex items-center justify-between mb-3"><h3 className="font-display font-bold">{active?'Switch community':'Confirm your home city'}</h3><button type="button" aria-label="Close" onClick={close}><X size={19}/></button></div>
 {active&&<div className="mb-3 rounded-lg border border-border p-3"><p className="text-xs text-stone">Home: {countryName(active.home_country_code)} · {active.home_city}</p><p className="text-sm font-bold">Viewing {countryName(active.country_code)} · {active.city}</p>{active.id!==active.home_id&&<button type="button" className="btn-secondary mt-2 text-xs" disabled={busy} onClick={()=>void commit(active.home_country_code,active.home_city)}>Return home</button>}</div>}
 <p className="mb-3 text-xs text-stone">{active?'Explore one city at a time. Your personal progress and tent stay at home.':'Choose the city where you normally live. Community access is local until you confirm.'}</p>
 <div className="block text-xs font-bold"><span className="mb-1 block">Country</span><AppSelect value={country} options={countryOptions} disabled={busy} ariaLabel="Country" placeholder="Choose country" searchable searchPlaceholder="Search countries" emptyText="No countries found." onChange={value=>{setCountry(value);setCity('');}} /></div>
 <label className="mt-3 block text-xs font-bold">City<input className="input-field mt-1 w-full" disabled={busy} value={city} maxLength={100} placeholder="e.g. Yaoundé" onChange={e=>setCity(e.target.value)}/></label>
 {active&&<div className="my-2 space-y-1">{candidates.map(r=><button key={r.id} type="button" onClick={()=>setCity(r.city)} className="flex items-center gap-2 rounded-lg p-2 text-xs w-full text-left hover:bg-surface-2"><MapPin size={13}/>{r.city}{!canSwitchCity(active.tier,active.home_country_code,active.home_city,r.country_code,r.city)&&<Lock size={12}/>}</button>)}</div>}
 {error&&<p role="alert" className="text-xs text-coral my-2">{error}</p>}
 <button className="btn-primary mt-3 w-full" disabled={busy||!country||city.trim().length<2} onClick={()=>void commit()}>{busy?'Updating…':active?'Switch to city':'Confirm home city'}</button>
 </section></div>,document.body)}
 </>;
}
