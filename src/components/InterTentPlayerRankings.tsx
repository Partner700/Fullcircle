import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { TentHouseSymbol } from './TentHouseSymbol';
import { formatPlayerNumber } from '../lib/utils';
import type { InterTentChampionship } from '../lib/interTentChampionship';
import { useInterTentChampionships } from '../hooks/useInterTentChampionships';
import { supabase } from '../lib/supabase';

function tentHouse(name: string) {
  if (/laurel|laureat/i.test(name)) return 'laureats';
  if (/spade/i.test(name)) return 'spades';
  if (/square/i.test(name)) return 'squares';
  if (/daric/i.test(name)) return 'darics';
  if (/rh?ude/i.test(name)) return 'rudes';
  return null;
}


export function InterTentPlayerRankings({events, avatars, expanded=false}:{events:InterTentChampionship[];avatars:Record<string,string|null>;expanded?:boolean}) {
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
        <div className="mt-3 space-y-2">{[...ranking.values()].sort((a,b)=>Number(a.removed||false)-Number(b.removed||false)||b.points-a.points||Number(b.figs||0)-Number(a.figs||0)||a.name.localeCompare(b.name)).map((p,index)=>{const house=tentHouse(p.tent);return <div key={p.id} className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#10223a] p-2">
          <span className="w-6 text-center font-bold text-amber-300">{index+1}</span><UserAvatar userId={p.id} name={p.name} avatarUrl={avatars[p.id]} className="h-10 w-10 shrink-0"/>{house&&<TentHouseSymbol houseId={house} size={26}/>}<div className="min-w-0 flex-1"><p className="truncate font-bold text-white">{p.name.trim().split(/\s+/)[0]}</p><p className="text-xs text-slate-300">{formatPlayerNumber(p.number)}{p.removed?' · Removed':''}</p></div><div className="text-right shrink-0"><p className="font-display text-lg font-black text-amber-300">{p.points} <small className="text-xs">pts</small></p><p className="text-xs font-bold text-white">{p.figs??0} figs</p></div>
        </div>})}</div>
      </details>
    })}
</>;
}
export function InterTentChallengeBoard({viewerId}:{viewerId:string}) {
  const {events,available,failed}=useInterTentChampionships(viewerId);
  const [avatars,setAvatars]=useState<Record<string,string|null>>({});
  const ids=[...new Set(events.filter(e=>e.duel&&!e.title.includes('(archived)')).flatMap(e=>e.fixtures.flatMap(f=>f.sides.flatMap(s=>s.players.map(p=>p.id)))))].sort().join(',');
  useEffect(()=>{if(!ids)return;let alive=true;void supabase.from('profiles').select('id,avatar_url').in('id',ids.split(',')).then(({data,error})=>{if(!error&&alive)setAvatars(Object.fromEntries((data||[]).map(p=>[p.id,p.avatar_url])));});return()=>{alive=false;};},[ids]);
  if(!available)return <p className="card p-4 text-sm text-stone">{failed?'Championship rankings could not load.':'Loading championship rankings…'}</p>;
  if(!events.some(e=>e.duel&&!e.title.includes('(archived)')))return <p className="card p-4 text-sm text-stone">No championship rankings yet.</p>;
  return <InterTentPlayerRankings events={events} avatars={avatars} expanded/>;
}
