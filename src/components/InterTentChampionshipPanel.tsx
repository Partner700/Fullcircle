import { UserAvatar } from './UserAvatar';
import { useEffect, useState } from 'react';
import { ChevronDown, CalendarClock, Trophy, RotateCw, Swords, Shield } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { fetchArenaInvitees } from '../lib/queries';
import { DAVID_GROUPS, interTentMatchLabel, orderedInterTentFixtures, type InterTentChampionship, type InterTentGroup } from '../lib/interTentChampionship';
import type { PanelImageSetting } from '../lib/types';
import { InterTentMatchCard } from './InterTentMatchCard';
import { InterTentPlayerRankings } from './InterTentPlayerRankings';
import { AppSelect } from './AppSelect';
import { useInterTentChampionships } from '../hooks/useInterTentChampionships';
import { PanelImageBackdrop } from './PanelImageBackdrop';
import { TentHouseSymbol, HOUSE_COLORS } from './TentHouseSymbol';
import { useAuth } from '../context/AuthContext';
import { InterTentTournamentSubstitutionControl } from './InterTentSubstitutionControl';

function tentHouse(name: string) {
  if (/laurel|laureat/i.test(name)) return 'laureats';
  if (/spade/i.test(name)) return 'spades';
  if (/square/i.test(name)) return 'squares';
  if (/daric/i.test(name)) return 'darics';
  if (/rh?ude/i.test(name)) return 'rudes';
  return null;
}

const groupKeys: InterTentGroup[] = ['A','B','C','D'];
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Douala',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(value));
const cameroonInput = (value: string) => new Date(Date.parse(value) + 3600000).toISOString().slice(0, 16);
type Candidate = { id: string; name: string };

export function InterTentChampionshipPanel({ instructor, viewerId, arenaImage, witnessOnly, onScheduled, onOpenRoom, onShareRoom }: { instructor: boolean; viewerId: string; arenaImage?: PanelImageSetting | null; witnessOnly?: boolean; onScheduled: () => void | Promise<void>; onOpenRoom: (id:string,participant:boolean,status:'waiting'|'playing') => Promise<void>; onShareRoom?: (id:string) => void | Promise<void> }) {
  const {role}=useAuth();
  const {events,refresh,available:enabled,failed,scores}=useInterTentChampionships(viewerId);
  const [players,setPlayers] = useState<Candidate[]>([]);
  const [avatars,setAvatars] = useState<Record<string,string|null>>({});
  const [groups,setGroups] = useState<Record<string,string[]>>({});
  const [firstTuesday,setFirstTuesday] = useState('2026-11-24');
  const [editing,setEditing] = useState<string|null>(null);
  const [selectedFixture,setSelectedFixture] = useState('');
  const [newTime,setNewTime] = useState('');
  const [scheduleFeedback,setScheduleFeedback] = useState('');
  const reschedulable = events.filter(e=>e.can_manage && ['scheduled','playing'].includes(e.status)).flatMap(e=>e.fixtures.filter(f=>!f.result && f.sides.some(s=>s.players.length>0) && f.room_status!=='playing' && f.room_status!=='completed')).sort((a,b)=>Date.parse(a.planned_at)-Date.parse(b.planned_at));
  const chosenFixture = reschedulable.find(f=>f.id===selectedFixture) || reschedulable.find(f=>Date.parse(f.planned_at)>Date.now()) || reschedulable[0];
  const chosenId = chosenFixture?.id;
  const chosenTime = chosenFixture?.planned_at;
  useEffect(()=>{setNewTime(chosenTime ? cameroonInput(chosenTime) : '');},[chosenId,chosenTime]);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  useEffect(()=>{if(failed&&instructor&&!enabled)setMessage('The Inter-Tent Championship service is not available yet.');},[failed,instructor,enabled]);
  // Group positions belong to tents, not individual residents. Weigh each
  // resident's points by their actual played matches before ranking tents.
  const tentStandings = (standings: InterTentChampionship['standings'], initialTents: {tent_id:string;tent_name:string}[] = []) => {
    const byTent = new Map<string, { tent_id: string; name: string; points: number; matches: number }>();
    for(const tent of initialTents)byTent.set(tent.tent_id,{tent_id:tent.tent_id,name:tent.tent_name,points:0,matches:0});
    for (const person of standings) {
      const prior = byTent.get(person.tent_id) || { tent_id: person.tent_id, name: person.tent_name, points: 0, matches: 0 };
      prior.points += Number(person.points) || 0;
      prior.matches += Number(person.matches) || 0;
      byTent.set(person.tent_id, prior);
    }
    return [...byTent.values()].map(row => ({ ...row, average: row.matches ? row.points / row.matches : 0 }))
      .sort((a, b) => b.points - a.points || b.average - a.average || a.name.localeCompare(b.name));
  };
  const fixturePlayerIds = [...new Set(events.flatMap(e=>[...e.fixtures.flatMap(f=>f.sides.flatMap(s=>s.players.map(p=>p.id))),...(e.player_rankings||[]).map(p=>p.id),...(e.group_qualifiers||[]).flatMap(p=>p.id?[p.id]:[])]))].sort().join(',');
  useEffect(() => {
    if (!fixturePlayerIds) return;
    let alive=true;
    void supabase.from('profiles').select('id,avatar_url').in('id',fixturePlayerIds.split(',')).then(({data,error})=>{
      if (alive && !error) setAvatars(Object.fromEntries((data||[]).map(p=>[p.id,p.avatar_url])));
    });
    return ()=>{alive=false;};
  },[fixturePlayerIds]);
  useEffect(() => {
    if (!instructor || !enabled) return;
    let alive=true;
    void fetchArenaInvitees().then(rows => {
      if(!alive) return;
      const options=rows.filter(p=>p.role==='cadet').map(p=>({id:p.user_id,name:p.profiles.display_name || 'Cadet'}));
      setPlayers(options);
      setGroups(Object.fromEntries(groupKeys.map(g=>[g,DAVID_GROUPS[g].map(name=>{
        const matches=options.filter(p=>p.name===name);return matches.length===1?matches[0].id:'';
      })])));
    }).catch(()=>setMessage('The cadet roster could not load.'));
    return ()=>{alive=false;};
  },[instructor,enabled]);

  const create = async () => {
    setBusy(true);setMessage('');
    try {
      if(groupKeys.some(g=>!groups[g] || groups[g].length!==4 || groups[g].some(id=>!id) || new Set(groups[g]).size!==4)) throw new Error('Select four different cadets for each group.');
      const {error}=await supabase.rpc('create_intertent_david_championship',{p_groups:groups,p_first_tuesday:firstTuesday,p_existing:editing});
      if(error) throw new Error(error.message);
      setEditing(null);await refresh();setMessage('The fixture list is published as a qualification-pending draft.');
    }catch(e){setMessage(e instanceof Error?e.message:'The championship could not be created.');}finally{setBusy(false);}
  };
  const activate = async (id:string) => {
    setBusy(true);setMessage('');
    try {
      const {error}=await supabase.rpc('activate_intertent_championship',{p_championship:id});
      if(error) throw new Error(error.message);
      await Promise.all([refresh(),onScheduled()]);setMessage('Championship activated. Qualified players have been notified.');
    }catch(e){setMessage(e instanceof Error?e.message:'The championship could not be activated.');}finally{setBusy(false);}
  };
  const editDraft = (event:InterTentChampionship) => {
    setGroups(Object.fromEntries(groupKeys.map(g=>[g,event.fixtures.find(f=>f.group_key===g&&f.leg===1)?.sides.flatMap(side=>side.players.map(p=>p.id))||[]])));
    const first=event.fixtures.find(f=>f.sequence===2);
    if(first) setFirstTuesday(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Douala',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(first.planned_at)));
    setEditing(event.id);
  };
  const reschedule=async(id:string)=>{
    setSelectedFixture(id);setBusy(true);setScheduleFeedback('');
    try {
      const value=newTime;
      if(!value || Date.parse(`${value}:00+01:00`)<Date.now()+120000) throw new Error('Choose a Cameroon start time at least two minutes in the future.');
      const {error}=await supabase.rpc('reschedule_intertent_fixture',{p_fixture:id,p_planned_at:`${value}:00+01:00`});
      if(error) throw new Error(error.message);
      await Promise.all([refresh(),onScheduled()]);setScheduleFeedback(`Match rescheduled to ${dateLabel(`${value}:00+01:00`)} (Cameroon). The match schedule has been updated.`);
    }catch(e){setScheduleFeedback(e instanceof Error?e.message:'The fixture could not be rescheduled.');}finally{setBusy(false);}
  };
  if(!enabled && !instructor) return null;
  if(!events.length && !instructor) return null;
  return <section data-artwork-theme="night" className="relative isolate overflow-hidden rounded-2xl border border-gold/40 bg-[#0b1830] p-3 text-white shadow-xl sm:p-5">
    <PanelImageBackdrop image={arenaImage} opacityOverride={80} modeFilter={false} textGradient={false} simple veilClassName="bg-gradient-to-b from-[#071326]/45 via-[#071326]/65 to-[#071326]/90" />
    <div className="relative z-10 space-y-4">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300/40 bg-[#10223a]/70 text-amber-300"><Swords size={25}/></span><div><p className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-300">Journey Trivia · Arena</p><h3 className="font-display text-xl font-black leading-tight text-white sm:text-2xl">Inter-Tent Championship</h3></div></div>
      <button type="button" onClick={()=>void refresh()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-[#10223a]/70 text-white" aria-label="Refresh championship"><RotateCw size={16}/></button>
    </div>
    {instructor && enabled && reschedulable.length>0 && chosenFixture && <section className="rounded-xl border border-amber-300/50 bg-[#08172c]/90 p-3 space-y-3" aria-label="Change match start time">
      <h4 className="font-display font-bold text-amber-300"><CalendarClock size={17} className="mr-2 inline"/>Change match start time</h4>
      <label className="block text-xs font-semibold text-white">Select match
        <AppSelect ariaLabel="Select match" searchable disabled={busy} value={chosenFixture.id} onChange={id=>{setSelectedFixture(id);setScheduleFeedback('');}} options={reschedulable.map(f=>({value:f.id,label:`Match ${f.sequence} · ${interTentMatchLabel(f)}`,description:dateLabel(f.planned_at)}))}/>
      </label>
      <label className="block text-xs font-semibold text-white">New date and start time (Cameroon)
        <input type="datetime-local" className="input-field mt-1 w-full" value={newTime} disabled={busy} onChange={e=>{setNewTime(e.target.value);setScheduleFeedback('');}}/>
      </label>
      <button type="button" className="btn-primary w-full sm:w-auto text-xs" disabled={busy||!newTime||newTime===cameroonInput(chosenFixture.planned_at)} onClick={()=>void reschedule(chosenFixture.id)}>{busy?'Saving…':'Save new start time'}</button>
      {scheduleFeedback&&<p role="status" className="text-xs text-white">{scheduleFeedback}</p>}
      <p className="text-xs text-slate-300">Changes only the selected match. The schedule and countdown update for everyone.</p>
    </section>}
    {instructor && enabled && (editing || !events.some(e=>e.status!=='completed')) && <div className="space-y-3 border-b border-border pb-4">
      <label className="block text-xs font-semibold text-stone">First Tuesday (Cameroon)<input type="date" className="input-field mt-1" value={firstTuesday} onChange={e=>setFirstTuesday(e.target.value)}/></label>
      {groupKeys.map(g=><div key={g}><p className="font-display font-bold text-ink text-sm mb-1">Group {g}</p><div className="grid grid-cols-2 gap-2">{[0,1,2,3].map(i=><AppSelect key={i} ariaLabel={`Group ${g} player ${i+1}`} searchable value={groups[g]?.[i]||''} placeholder="Choose cadet" options={[{value:'',label:'Choose cadet'},...players.map(p=>({value:p.id,label:p.name}))]} onChange={id=>setGroups(prev=>({...prev,[g]:Array.from({length:4},(_,j)=>j===i?id:prev[g]?.[j]||'')}))}/>)}</div></div>)}
      <button type="button" className="btn-primary" disabled={busy || !players.length} onClick={()=>void create()}><CalendarClock size={15}/> {editing?'Save draft changes':'Publish draft fixtures'}</button>
      {editing&&<button type="button" className="btn-secondary" onClick={()=>setEditing(null)}>Cancel editing</button>}
    </div>}
    {events.map(event=><div key={event.id} className="space-y-3">
      {event.duel&&role==='sentry'&&['scheduled','playing'].includes(event.status)&&<InterTentTournamentSubstitutionControl championshipId={event.id} onChanged={()=>{void refresh();void onScheduled();}}/>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 pb-2"><span className="text-[11px] font-black uppercase tracking-widest text-amber-200">{event.title.includes('(archived)')?'Previous format · Archived results':event.status==='completed'?'Final standings':event.finalist_tent_name?'Knockout stage':'Group stage'}{event.duel?' · 1v1':''}</span><span className="rounded-full border border-white/20 bg-[#08172c]/70 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-white">{event.status==='draft'?'Qualification pending':event.status==='completed'?'Completed':'Championship active'}</span></div>
      {event.finalist_tent_name&&event.status!=='completed'&&<p className="text-gold font-bold text-sm"><Trophy size={16} className="inline mr-1"/> {event.finalist_tent_name} · Qualified directly for the final</p>}
      {event.group_qualifiers?.length===3&&<section className="rounded-xl border border-white/15 bg-[#09182c]/75 p-3" aria-label="Group stage qualifiers">
        <h4 className="mb-3 text-center font-display text-sm font-bold text-white">Group-stage qualifiers</h4>
        <div className="grid grid-cols-3 items-end gap-2">{[2,1,3].map(place=>{const q=event.group_qualifiers!.find(row=>row.place===place)!;return <div key={place} className={`flex min-w-0 flex-col items-center gap-1 rounded-xl border p-2 text-center ${place===1?'border-amber-300/80 bg-amber-300/10 pb-4':'border-white/15 bg-white/5'}`}>
          <span className={`text-[11px] font-black uppercase ${place===1?'text-amber-300':'text-slate-200'}`}>{place===1?'1st':place===2?'2nd':'3rd'}</span>
          <UserAvatar userId={q.id||undefined} name={q.name||q.tent_name} avatarUrl={q.id?avatars[q.id]:null} className={`${place===1?'h-16 w-16':'h-12 w-12'} border-2 border-amber-300/50`}/>
          <p className="w-full break-words text-xs font-bold text-white">{q.name||q.tent_name}</p><p className="text-[10px] text-slate-300">{q.tent_name}</p><p className="font-display font-bold text-amber-300">{q.points} pts</p><p className="text-[10px] text-slate-200">{place===1?'Finalist':'Semifinalist'}</p>
        </div>})}</div>
      </section>}
      {event.champion && <p className="text-gold font-bold"><Trophy size={16} className="inline mr-1"/> Champion: {event.champion}</p>}
      {(event.standings.length>0||event.duel) && <div aria-label="Tent challenge standings" className="space-y-2">
        <div className="flex items-center justify-between px-2 text-[10px] font-black uppercase tracking-[0.16em] text-slate-200"><span>Rank · Tent</span><span>Points</span></div>
        {tentStandings(event.standings,event.duel?event.fixtures.filter(f=>f.stage==='group').flatMap(f=>f.sides):[]).map((tent, index)=>{const house=tentHouse(tent.name);const accent=house?HOUSE_COLORS[house]:'#F5B731';return <div key={tent.tent_id} className={`relative overflow-hidden rounded-xl border ${index===0?'border-amber-300/70 bg-[#13253b]/85':'border-white/15 bg-[#09182c]/75'} p-2.5 shadow-lg sm:p-3`}>
          <div className="absolute inset-y-0 left-0 w-1" style={{backgroundColor:accent}} aria-hidden="true"/>
          <div className="flex items-center gap-3"><span className={`w-7 shrink-0 text-center font-display text-xl font-black tabular-nums ${index===0?'text-amber-300':'text-slate-300'}`}>{String(index+1).padStart(2,'0')}</span>{house?<TentHouseSymbol houseId={house} size={46}/>:<Shield size={40} className="shrink-0 text-amber-200"/>}<div className="min-w-0 flex-1"><p className="break-words font-display text-base font-black leading-tight text-white sm:text-lg">{tent.name}</p>{index===0&&<span className="text-[9px] font-black uppercase tracking-wider text-amber-300"><Trophy size={11} className="mr-1 inline"/>Leader</span>}</div><div className="shrink-0 text-right"><p className="font-display text-3xl font-black leading-none tabular-nums text-amber-300">{tent.points}</p><p className="mt-1 text-[10px] font-semibold tabular-nums text-slate-300">Avg {tent.average.toFixed(2)}</p></div></div>
        </div>})}
      </div>}
      {event.can_manage && event.status==='draft' && <div className="rounded-md border border-border p-3 text-xs space-y-2">
        <p className="font-bold text-ink">Qualification · 500 Figs and 3 Rhudes required</p>
        {event.eligibility.map(p=><p key={p.user_id} className={p.qualified?'text-sage':'text-coral'}>{p.name} · {p.qualified?'Qualified':'Pending qualification'}</p>)}
        <button type="button" className="btn-primary text-xs" disabled={busy||Boolean(editing)||!event.eligibility.length||event.eligibility.some(p=>!p.qualified)} onClick={()=>void activate(event.id)}>Activate and notify players</button>
        <button type="button" className="btn-secondary text-xs" disabled={busy} onClick={()=>editDraft(event)}>Edit draft players and dates</button>
      </div>}
      {orderedInterTentFixtures(event).filter(f => f.room_status === 'playing').map(f => {
        const participant = !witnessOnly && f.sides.some(side => side.players.some(player => player.id === viewerId));
        return <InterTentMatchCard key={f.id} fixture={f} finalist={event.group_qualifiers?.find(q=>q.place===1)} avatars={avatars} arenaImage={arenaImage}
          participant={participant} draft={false} livePlayers={f.room_id ? scores.get(f.room_id) : undefined}
          onOpen={() => void onOpenRoom(f.room_id!, participant, 'playing')}
          onShare={onShareRoom && f.room_id ? () => void onShareRoom(f.room_id!) : undefined}></InterTentMatchCard>;
      })}
      <details className="group rounded-xl border border-border bg-surface/30" aria-label={`${event.title} scheduled matches`}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl p-3 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <h5 className="font-display text-sm font-bold text-white"><CalendarClock size={15} className="mr-1.5 inline text-amber-300"/> Fixtures & results</h5>
            <p className="mt-0.5 text-xs text-slate-300">{event.fixtures.filter(f => f.room_status === 'playing').length} live · {event.fixtures.filter(f => Boolean(f.result?.length)).length}/{event.fixtures.length} played</p>
          </div>
          <ChevronDown size={18} className="shrink-0 text-gold transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-3 border-t border-border p-3">
        {orderedInterTentFixtures(event).filter(f => f.room_status !== 'playing').map(f=>{const participant=!witnessOnly&&f.sides.some(s=>s.players.some(p=>p.id===viewerId));return <InterTentMatchCard key={f.id} fixture={f} finalist={event.group_qualifiers?.find(q=>q.place===1)} avatars={avatars} arenaImage={arenaImage} participant={participant} draft={event.status==='draft'} livePlayers={f.room_id?scores.get(f.room_id):undefined} onOpen={()=>void onOpenRoom(f.room_id!,participant,f.room_status as 'waiting'|'playing')} onShare={onShareRoom&&f.room_id?()=>void onShareRoom(f.room_id!):undefined}>
          
        </InterTentMatchCard>})}
        </div>
      </details>
      {event.semifinal_standings?.length>0&&<><h4 className="font-display font-bold text-ink">Semifinal standings</h4><p className="text-xs text-stone">{event.duel?'Two-leg combined tent points. The winner advances.':'Two-leg combined points. The two highest advance.'}</p><div className="divide-y divide-border">{event.duel?tentStandings(event.semifinal_standings.map(p=>({...p,tent_id:p.tent_id||p.tent_name,average:p.matches?p.points/p.matches:0}))).map(tent=><div key={tent.tent_id} className="flex justify-between py-2"><span className="font-bold text-ink">{tent.name}</span><span className="text-gold font-bold">{tent.points} pts</span></div>):event.semifinal_standings.map(p=><div key={p.user_id} className="py-2 flex justify-between gap-2 text-xs"><div><p className="font-semibold text-ink">{p.name}</p><p className="text-stone">{p.tent_name} · {p.matches}/2 legs played</p></div><p className="text-gold font-bold">{p.points} pts</p></div>)}</div></>}
    </div>)}
    <InterTentPlayerRankings events={events} avatars={avatars} onChanged={async()=>{await Promise.all([refresh(),onScheduled()]);}}/>
    <details className="rounded-xl border border-white/15 bg-[#08172c]/70 p-3 text-sm leading-relaxed text-slate-200"><summary className="cursor-pointer font-display font-bold text-white">Championship rules</summary>
      <div className="mt-4 space-y-4">
        <section><h5 className="font-bold text-amber-300">1. Group stage and qualification</h5><p>Each pairing plays a first leg and return leg, swapping home and away. A win earns 3 tournament points; second place earns 1. Tents rank by total points, with score and correct answers breaking ties. The group leader qualifies directly for the final. The second and third tents play two semifinal legs; their combined points decide who advances.</p></section>
        <section><h5 className="font-bold text-amber-300">2. Match timing</h5><p>Each signed-in human adds 20 minutes. A tie at the deadline adds five minutes once. The first 15 minutes after kickoff are free; late entry costs 5,000 Denarii once and is not paid to the opponent. A player who never enters a completed match loses 5,000 Denarii to the attending opponent after the grace period, and every member of the absent player's tent (including the sentry) loses 500 Denarii.</p></section>
        <section><h5 className="font-bold text-amber-300">3. Home advantage</h5><p>Home players press Pray to choose one same-tent witness permanently. The Spirit Player can answer at most five requested questions and assist with relics. Sentries may substitute only between matches. Each tent has one substitution per original tournament representative for the entire tournament. An outgoing player cannot return, and their tournament points transfer to the replacement. Both finalists play away, so neither receives a Spirit Player.</p></section>
        <section><h5 className="font-bold text-amber-300">4. Championship prizes</h5><p>Group-stage winning representative: 10,000 Denarii. Each semifinal leg winner: 4,000 Denarii. Grand final winner: 300,000 Denarii. The champion's tent receives 5,000 Denarii per cadet and 10,000 Denarii for its sentry.</p></section>
        <section><h5 className="font-bold text-amber-300">5. Gameplay</h5><p>A player has 45 seconds to act. Three inactivity skips result in forfeiture. Players cannot witness their own match.</p></section>
      </div>
    </details>
    {message&&<p role="status" className="text-xs text-stone">{message}</p>}
    </div>
  </section>;
}
