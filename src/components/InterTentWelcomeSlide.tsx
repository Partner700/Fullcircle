import { useEffect,useState } from 'react';
import { supabase } from '../lib/supabase';
import { currentInterTentFixture, interTentMatchIsTomorrow } from '../lib/interTentChampionship';
import { useInterTentChampionships } from '../hooks/useInterTentChampionships';
import { InterTentMatchCard } from './InterTentMatchCard';

export function useInterTentWelcomeSlide(viewerId: string|undefined, openArena:()=>void) {
  const {events,scores}=useInterTentChampionships(viewerId);
  const current=currentInterTentFixture(events);
  const fixture=current?.fixture;
  const [avatars,setAvatars]=useState<Record<string,string|null>>({});
  const finalist=current?.event.group_qualifiers?.find(q=>q.place===1);
  const ids=[...new Set([...(fixture?.sides.flatMap(s=>s.players.map(p=>p.id))||[]),...(finalist?.id?[finalist.id]:[])])].sort().join(',');
  useEffect(()=>{if(!ids)return;let active=true;void supabase.from('profiles').select('id,avatar_url').in('id',ids.split(',')).then(({data,error})=>{if(active&&!error)setAvatars(Object.fromEntries((data||[]).map(p=>[p.id,p.avatar_url])));});return()=>{active=false;};},[ids]);
  if(!current||!fixture)return null;
  const finalMatch = fixture.stage === 'final';
  const participant = fixture.sides.some(s=>s.players.some(p=>p.id===viewerId));
  const tomorrow = interTentMatchIsTomorrow(fixture.planned_at);
  const openCurrentMatch = () => {
    if (fixture.room_id && ['waiting', 'playing'].includes(fixture.room_status || '')) {
      try { window.sessionStorage.setItem('full-circle-welcome-match-room', fixture.room_id); } catch { /* Browser may deny storage. */ }
    }
    openArena();
  };
  return <div className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><p className="eyebrow text-gold">{fixture.room_status==='playing'?'Live championship':finalMatch?'Championship Grand Final':'Next championship match'}</p><button type="button" onClick={openArena} className="btn-ghost text-[11px] font-semibold text-ink">View Arena fixtures</button></div>{finalMatch && participant && fixture.room_status!=='playing' && <p role="status" className="rounded-lg border border-gold/40 bg-gold/10 p-2 text-center text-xs font-bold text-gold">{tomorrow?'You are playing tomorrow!':'You have qualified for the grand final!'}</p>}<InterTentMatchCard compact fixture={fixture} finalist={finalist} avatars={avatars} participant={participant} draft={current.event.status==='draft'} livePlayers={fixture.room_id?scores.get(fixture.room_id):undefined} onOpen={openCurrentMatch}/></div>;
}
