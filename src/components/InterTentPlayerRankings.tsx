import { useEffect, useState } from 'react';
import { ChevronDown, ArrowLeftRight, X } from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { TentHouseSymbol } from './TentHouseSymbol';
import { formatPlayerNumber } from '../lib/utils';
import type { InterTentChampionship } from '../lib/interTentChampionship';
import { useInterTentChampionships } from '../hooks/useInterTentChampionships';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { AppSelect } from './AppSelect';

function tentHouse(name: string) {
  if (/laurel|laureat/i.test(name)) return 'laureats';
  if (/spade/i.test(name)) return 'spades';
  if (/square/i.test(name)) return 'squares';
  if (/daric/i.test(name)) return 'darics';
  if (/rh?ude/i.test(name)) return 'rudes';
  return null;
}


type SubstitutionOptions={remaining:number;limit:number;active:boolean;outgoing:{id:string;name:string}[];incoming:{id:string;name:string}[]};
export function InterTentPlayerRankings({events, avatars, expanded=false,onChanged}:{events:InterTentChampionship[];avatars:Record<string,string|null>;expanded?:boolean;onChanged?:()=>void|Promise<void>}) {
  const {role,profile}=useAuth();
  const [options,setOptions]=useState<Record<string,SubstitutionOptions|null>>({});
  const [selection,setSelection]=useState<{eventId:string;playerId:string;name:string}|null>(null);
  const [replacement,setReplacement]=useState('');
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState('');
  const ids=events.filter(e=>e.duel&&['scheduled','playing'].includes(e.status)&&!e.title.includes('(archived)')).map(e=>e.id).sort().join(',');
  const rosterKey=events.map(e=>`${e.id}:${(e.player_rankings||[]).filter(p=>!p.removed).map(p=>p.id).sort().join(',')}`).sort().join('|');
  useEffect(()=>{
    let alive=true;setOptions({});setSelection(null);
    if(role!=='sentry'||!profile?.id||!ids)return;
    void Promise.all(ids.split(',').map(async id=>{const {data,error}=await supabase.rpc('get_intertent_tournament_substitution_options',{p_championship:id});return [id,error?null:data] as [string,SubstitutionOptions|null];})).then(rows=>{if(alive)setOptions(Object.fromEntries(rows));}).catch(()=>{});
    return()=>{alive=false;};
  },[ids,role,profile?.id,rosterKey]);
  const openSubstitution=async(eventId:string,playerId:string,name:string)=>{
    setReplacement('');setFeedback('');setSelection({eventId,playerId,name});
    const {data,error}=await supabase.rpc('get_intertent_tournament_substitution_options',{p_championship:eventId});
    setOptions(prev=>({...prev,[eventId]:error?null:data as SubstitutionOptions|null}));
    if(error)setFeedback(error.message);
  };
  const confirmSubstitution=async()=>{
    if(!selection||!replacement||busy)return;
    if(!window.confirm('Permanently remove '+selection.name+' from this tournament and transfer their points and remaining fixtures?'))return;
    setBusy(true);setFeedback('');
    try{
      const {error}=await supabase.rpc('substitute_intertent_tournament_player',{p_championship:selection.eventId,p_outgoing:selection.playerId,p_incoming:replacement});
      if(error)throw error;
      const {data}=await supabase.rpc('get_intertent_tournament_substitution_options',{p_championship:selection.eventId});
      setOptions(prev=>({...prev,[selection.eventId]:data as SubstitutionOptions|null}));
      setSelection(null);setReplacement('');setFeedback('Tournament representative substituted.');
      await onChanged?.();
    }catch(e){setFeedback(e instanceof Error?e.message:typeof e==='object'&&e&&'message' in e?String(e.message):'Substitution failed.');}finally{setBusy(false);}
  };
  return <>    {events.filter(e=>e.duel && !e.title.includes('(archived)')).map(event=>{
      const ranking=new Map<string,{id:string;name:string;number?:number|null;tent:string;points:number;figs?:number;removed?:boolean}>();
      for(const f of event.fixtures)for(const side of f.sides)for(const player of side.players){
        const row=ranking.get(player.id)||{id:player.id,name:player.name,number:player.player_number,tent:side.tent_name,points:0};
        row.points+=f.result?.find(r=>r.tent_id===side.tent_id)?.points||0;
        ranking.set(player.id,row);
      }
      if(event.player_rankings) {ranking.clear();for(const row of event.player_rankings) ranking.set(row.id,row);}
      return <details open={expanded||undefined} key={event.id} className="group rounded-xl border border-white/15 bg-[#08172c]/70 p-3">
        <summary className="flex cursor-pointer list-none items-center justify-between font-display font-bold text-white">Player rankings<ChevronDown size={18} className="text-gold group-open:rotate-180"/></summary>
        <div className="mt-3 space-y-2">{[...ranking.values()].sort((a,b)=>Number(a.removed||false)-Number(b.removed||false)||b.points-a.points||Number(b.figs||0)-Number(a.figs||0)||a.name.localeCompare(b.name)).map((p,index)=>{const house=tentHouse(p.tent);const canSelect=role==='sentry'&&!p.removed&&options[event.id]?.outgoing.some(x=>x.id===p.id);return <div key={p.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#10223a] p-2">
          <span className="w-6 text-center font-bold text-amber-300">{index+1}</span>{canSelect?<button type="button" className="relative shrink-0 rounded-full ring-2 ring-amber-300/80" aria-label={`Substitute ${p.name}`} title="Substitute representative" disabled={busy} onClick={()=>void openSubstitution(event.id,p.id,p.name)}><UserAvatar userId={p.id} name={p.name} avatarUrl={avatars[p.id]} className="h-10 w-10"/><span className="absolute -bottom-1 -right-1 rounded-full bg-amber-300 p-0.5 text-[#08172c]"><ArrowLeftRight size={11}/></span></button>:<UserAvatar userId={p.id} name={p.name} avatarUrl={avatars[p.id]} className="h-10 w-10 shrink-0"/>}{house&&<TentHouseSymbol houseId={house} size={26}/>}<div className="min-w-0 flex-1"><p className="truncate font-bold text-white">{p.name.trim().split(/\s+/)[0]}</p><p className="text-xs text-slate-300">{formatPlayerNumber(p.number)}{p.removed?' · Removed':''}</p></div><div className="text-right shrink-0"><p className="font-display text-lg font-black text-amber-300">{p.points} <small className="text-xs">pts</small></p><p className="text-xs font-bold text-white">{p.figs??0} figs</p></div>
        </div>})}</div>
        {role==='sentry'&&options[event.id]&&<p className="mt-3 text-xs text-amber-200">Tap a highlighted avatar to substitute your tent's representative.</p>}
        {selection?.eventId===event.id&&<div className="mt-3 space-y-3 rounded-xl border border-amber-300/50 bg-[#10223a] p-3 text-sm" aria-label="Tournament substitution">
          <div className="flex items-center justify-between gap-2"><p className="font-bold text-amber-300">Replace {selection.name}</p><button type="button" className="btn-ghost text-white" aria-label="Close substitution" disabled={busy} onClick={()=>{setSelection(null);setFeedback('');}}><X size={17}/></button></div>
          <p className="text-xs text-slate-300">{options[event.id]?.remaining??0} substitutions remaining. Removal is permanent; tournament points and future fixtures transfer.</p>
          {options[event.id]?.active?<p className="text-amber-200">Wait for your tent's match to finish.</p>:!options[event.id]?.remaining?<p className="text-slate-300">No substitutions remaining.</p>:!options[event.id]?.incoming.length?<p className="text-slate-300">No eligible replacement from your tent is currently available.</p>:<><AppSelect ariaLabel="Choose replacement" placeholder="Choose a tent member" value={replacement} onChange={setReplacement} options={(options[event.id]?.incoming||[]).map(p=>({value:p.id,label:p.name}))} disabled={busy}/><button className="btn-primary w-full" disabled={busy||!replacement} onClick={()=>void confirmSubstitution()}>{busy?'Saving…':'Confirm substitution'}</button></>}
          {feedback&&<p role="status" className="text-xs text-white">{feedback}</p>}
        </div>}
        {!selection&&feedback&&<p role="status" className="mt-2 text-xs text-white">{feedback}</p>}
      </details>
    })}
</>;
}
export function InterTentChallengeBoard({viewerId}:{viewerId:string}) {
  const {events,available,failed,refresh}=useInterTentChampionships(viewerId);
  const [avatars,setAvatars]=useState<Record<string,string|null>>({});
  const ids=[...new Set(events.filter(e=>e.duel&&!e.title.includes('(archived)')).flatMap(e=>[...e.fixtures.flatMap(f=>f.sides.flatMap(s=>s.players.map(p=>p.id))),...(e.player_rankings||[]).map(p=>p.id)]))].sort().join(',');
  useEffect(()=>{if(!ids)return;let alive=true;void supabase.from('profiles').select('id,avatar_url').in('id',ids.split(',')).then(({data,error})=>{if(!error&&alive)setAvatars(Object.fromEntries((data||[]).map(p=>[p.id,p.avatar_url])));});return()=>{alive=false;};},[ids]);
  if(!available)return <p className="card p-4 text-sm text-stone">{failed?'Championship rankings could not load.':'Loading championship rankings…'}</p>;
  if(!events.some(e=>e.duel&&!e.title.includes('(archived)')))return <p className="card p-4 text-sm text-stone">No championship rankings yet.</p>;
  return <InterTentPlayerRankings events={events} avatars={avatars} expanded onChanged={refresh}/>;
}
