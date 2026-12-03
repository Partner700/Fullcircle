import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { AppSelect } from './AppSelect';

type Person={id:string;name:string};
type Options={remaining:number;limit:number;used:number;active:boolean;outgoing:Person[];incoming:Person[]};
export function InterTentTournamentSubstitutionControl({championshipId,onChanged}:{championshipId:string;onChanged:()=>void}){
  const [options,setOptions]=useState<Options|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [outgoing,setOutgoing]=useState('');
  const [incoming,setIncoming]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const load=async()=>{const {data,error}=await supabase.rpc('get_intertent_tournament_substitution_options',{p_championship:championshipId});setLoaded(true);setOptions(error?null:data as Options|null);if(error)setMessage(error.message);};
  const substitute=async()=>{if(!outgoing||!incoming||busy)return;if(!window.confirm('This permanently removes the outgoing player from this tournament and transfers their tournament points and remaining fixtures. Continue?'))return;setBusy(true);setMessage('');try{const {error}=await supabase.rpc('substitute_intertent_tournament_player',{p_championship:championshipId,p_outgoing:outgoing,p_incoming:incoming});if(error)throw error;setOutgoing('');setIncoming('');await load();onChanged();setMessage('Tournament representative substituted.');}catch(e){setMessage(e instanceof Error?e.message:typeof e==='object'&&e&&'message' in e?String(e.message):'Substitution failed.');}finally{setBusy(false);}};
  return <details className="rounded-xl border border-amber-300/40 bg-[#08172c]/80 p-3 text-sm text-white" onToggle={e=>{if(e.currentTarget.open)void load();}}><summary className="cursor-pointer font-bold text-amber-300">Sentry · Tournament substitution</summary>{loaded&&!options?<p className="mt-2 text-slate-300">No substitution controls for your tent.</p>:options?<div className="mt-3 space-y-3"><p>{options.remaining} of {options.limit} tournament substitutions remaining.</p><p className="text-xs text-slate-300">The outgoing resident cannot return during this championship. Their tournament points and remaining fixtures transfer to the replacement; personal figs stay with the earner.</p>{options.active?<p className="text-amber-300">Wait until your tent's active match is finished.</p>:options.remaining>0&&<><AppSelect ariaLabel="Outgoing representative" placeholder="Choose outgoing player" value={outgoing} onChange={setOutgoing} options={options.outgoing.map(p=>({value:p.id,label:p.name}))} disabled={busy}/><AppSelect ariaLabel="Incoming representative" placeholder="Choose replacement" value={incoming} onChange={setIncoming} options={options.incoming.map(p=>({value:p.id,label:p.name}))} disabled={busy}/><button className="btn-primary" disabled={!outgoing||!incoming||busy} onClick={()=>void substitute()}>{busy?'Saving…':'Confirm permanent substitution'}</button></>}</div>:<p className="mt-2 text-slate-300">Loading…</p>}{message&&<p role="status" className="mt-2">{message}</p>}</details>;
}
