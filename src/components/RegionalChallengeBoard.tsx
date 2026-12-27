import { useEffect, useState } from 'react';
import { Globe2, Trophy, Lock } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { countries, countryName, type CityRegion } from '../lib/regionAccess';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import type { PanelImageSetting } from '../lib/types';
import { ChallengeBoardPanel } from './ChallengeBoardPanel';
import { BoardList, BoardRow } from './BoardRow';
import { EmptyState } from './AppShell';
import { AppSelect } from './AppSelect';
import { StatePicker, stateName } from './StatePicker';
import { cn } from '../lib/utils';

type Scope='city'|'national'|'country'|'global'|'nations';
type Region={id:string;country_code:string;city:string};
type Row={user_id:string;display_name:string;avatar_url:string|null;country_code:string;region_name:string|null;score:number;rank:number|null};
type Nation={country_code:string;score:number;residents:number;rank:number};
type Bracket={id:number;label:string};
type View={rows:Row[];nations:Nation[];brackets:Bracket[];own_bracket:number;selected_bracket:number};
const countryOptions=countries.map(c=>({value:c.code,label:c.name}));
const scopeOptions:{id:Scope;label:string;access:'local'|'premium'|'international'}[]=[
 {id:'city',label:'Local region',access:'local'},{id:'national',label:'National',access:'premium'},
 {id:'country',label:'By nation',access:'international'},{id:'global',label:'Global Top 10',access:'international'},{id:'nations',label:'Nation rankings',access:'international'}];

export function RegionalChallengeBoard({viewerId,image,audience,initialCountry}:{viewerId:string;image:PanelImageSetting|null;audience:'cadet'|'sentry';initialCountry?:string|null}){
 const {openSubscription}=useSubscriptionAccess();
 const [region,setRegion]=useState<CityRegion|null>(null),[choices,setChoices]=useState<Region[]>([]);
 const [loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [country,setCountry]=useState(initialCountry||'CM'),[city,setCity]=useState('');
 const [scope,setScope]=useState<Scope>('city'),[countryView,setCountryView]=useState(initialCountry||'CM'),[regionView,setRegionView]=useState('');
 const [metric,setMetric]=useState('streak'),[bracket,setBracket]=useState<number|null>(null),[view,setView]=useState<View|null>(null);
 const refreshRegion=()=>supabase.rpc('get_my_region');
 useEffect(()=>{let alive=true;void refreshRegion().then(r=>{if(!alive)return;if(r.error)setError(r.error.message);else{const next=r.data as CityRegion|null;setRegion(next);setCountryView(next?.home_country_code||initialCountry||'CM');setLoaded(true);}setLoading(false);});return()=>{alive=false;};},[viewerId,initialCountry]);
 const accessible=(access:'local'|'premium'|'international')=>access==='local'||region?.tier==='international'||access==='premium'&&region?.tier==='premium';
 useEffect(()=>{
  if(!region)return;
  let alive=true;setView(null);setLoading(true);setError('');
  const refresh=async()=>{const {data,error}=await supabase.rpc('get_expanded_challenge_board',{p_metric:metric,p_audience:audience,p_scope:scope,p_country:scope==='country'?countryView:null,p_region:regionView||null,p_bracket:bracket});
   if(!alive)return;if(error){setView(null);setError(error.message);}else{setError('');setView(data as View);}setLoading(false);};
  void refresh();const timer=window.setInterval(refresh,60000);return()=>{alive=false;window.clearInterval(timer);};
 },[region,metric,audience,scope,countryView,regionView,bracket]);
 const chooseScope=(next:typeof scopeOptions[number])=>{
  if(!accessible(next.access)){openSubscription(next.access==='international'?'International subscription for worldwide rankings':'Premium subscription for national rankings');return;}
  setScope(next.id);setRegionView('');setBracket(null);setView(null);
 };
 async function confirm(){
  if(busy||!city||!window.confirm('Confirm '+stateName(country,city)+', '+countryName(country)+' as your permanent home region?'))return;
  setBusy(true);setError('');try{const {error}=await supabase.rpc('confirm_my_region',{p_country:country,p_city:city});if(error)throw error;const r=await refreshRegion();if(r.error)throw r.error;setRegion(r.data as CityRegion);setCountryView(country);}
  catch(e){setError((e as {message?:string}).message||'Could not confirm your region.');}finally{setBusy(false);}
 }
 const tabs=audience==='sentry'?[['streak','Streak'],['figs','Fig'],['marks','Marks'],['rhudes','Valley'],['command','Command'],['rite','Rite']]:[['streak','Streak'],['figs','Fig'],['denarii','Denarii'],['marks','Marks'],['rhudes','Valley']];
 const selectedCountry=scope==='national'?region?.home_country_code:countryView;
 useEffect(()=>{let current=true;setChoices([]);if(selectedCountry&&(scope==='national'||scope==='country'))void supabase.rpc('list_community_states',{p_country:selectedCountry}).then(({data,error})=>{if(current&&!error)setChoices((data||[]) as Region[]);});return()=>{current=false;};},[selectedCountry,scope]);
 const regionOptions=[{value:'',label:'Entire nation'},...choices.filter(c=>c.country_code===selectedCountry).map(c=>({value:c.id,label:c.city}))];
 const bracketOptions=(view?.brackets||[]).map(b=>({value:String(b.id),label:b.label+(b.id===view?.own_bracket?' · Your bracket':'')}));
 return <div className="space-y-4">
  <ChallengeBoardPanel image={image}>
   <div className="flex items-center gap-2 mb-2"><Globe2 size={20} className="text-gold"/><h3 className="font-display font-semibold text-ink">Geographical Challenge Boards</h3></div>
   {region?<><p className="text-xs text-stone">{countryName(region.home_country_code)} · {region.home_city}</p>
    <div className="flex gap-2 overflow-x-auto py-3">{scopeOptions.map(option=><button key={option.id} type="button" aria-pressed={scope===option.id} className={cn('flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-bold whitespace-nowrap',scope===option.id?'border-brass bg-brass-soft text-brass':'border-border bg-surface/70 text-stone')} onClick={()=>chooseScope(option)}>{!accessible(option.access)&&<Lock size={12}/>} {option.label}</button>)}</div>
    <div className="flex gap-2 overflow-x-auto pb-2">{tabs.map(([key,label])=><button key={key} type="button" aria-pressed={metric===key} className={cn('rounded-lg border px-3 py-2 text-xs font-bold whitespace-nowrap',metric===key?'border-brass bg-brass-soft text-brass':'border-border bg-surface/70 text-stone')} onClick={()=>{setMetric(key);setBracket(null);}}>{label}</button>)}</div>
    {scope==='country'&&<div className="mt-2"><AppSelect value={countryView} options={countryOptions} searchable ariaLabel="Nation" searchPlaceholder="Search nations" onChange={v=>{setCountryView(v);setRegionView('');setBracket(null);}}/></div>}
    {(scope==='national'||scope==='country')&&<div className="mt-2"><AppSelect value={regionView} options={regionOptions} searchable ariaLabel="Region / state filter" placeholder="Entire nation" searchPlaceholder="Search regions / states" emptyText="No matching regions or states." onChange={v=>{setRegionView(v);setBracket(null);}}/></div>}
   </>:<p className="text-xs text-stone">Confirm your country and region to open community rankings.</p>}
  </ChallengeBoardPanel>
  <ChallengeBoardPanel image={image}>
   {error&&<p role="alert" className="text-coral text-sm mb-3">{error}</p>}
   {loading?<p className="text-stone text-sm">Loading rankings…</p>:!region&&loaded?<div className="space-y-3">
    <AppSelect value={country} options={countryOptions} searchable ariaLabel="Country" onChange={v=>{setCountry(v);setCity('');}}/>
    <StatePicker country={country} value={city} onChange={setCity} disabled={busy}/>
    <button className="btn-primary" disabled={busy||!city} onClick={()=>void confirm()}>{busy?'Confirming…':'Confirm my region'}</button>
   </div>:region&&view&&!error?<div className="space-y-3">
    {bracketOptions.length>0&&<AppSelect value={String(view.selected_bracket)} options={bracketOptions} ariaLabel="Rank bracket" onChange={v=>setBracket(Number(v))}/>}
    {scope==='global'&&<p className="text-sm font-bold">Global Top 10 · {tabs.find(t=>t[0]===metric)?.[1]}</p>}
    {scope==='nations'?<><p className="text-xs text-stone">Countries ranked by combined resident score in this category.</p>{view.nations.length?<BoardList>{view.nations.map(n=><div key={n.country_code} className="flex items-center justify-between gap-3 border-b border-border/60 py-3"><span className="w-7 font-bold text-stone">{n.rank}</span><div className="flex-1"><p className="font-bold text-ink">{countryName(n.country_code)}</p><p className="text-xs text-stone">{n.residents} residents</p></div><strong>{Number(n.score).toLocaleString()}</strong></div>)}</BoardList>:<EmptyState icon={Trophy} title="No national rankings yet" message="Rankings appear as residents participate."/>}</>:view.rows.length?<BoardList>{view.rows.map(row=><BoardRow key={row.user_id} userId={row.user_id} rank={row.rank} name={row.display_name} avatarUrl={row.avatar_url} isCurrentUser={row.user_id===viewerId} currentUserId={viewerId} value={Number(row.score).toLocaleString()} valueLabel={scope==='global'||scope==='country'||scope==='national'?countryName(row.country_code)+(row.region_name?' · '+row.region_name:''):undefined}/>)}</BoardList>:<EmptyState icon={Trophy} title="No rankings in this bracket" message="Rankings appear as residents participate."/>}
   </div>:null}
  </ChallengeBoardPanel>
 </div>;
}
