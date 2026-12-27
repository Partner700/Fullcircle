import { useEffect, useState } from 'react';
import { Check, Pencil } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Identity={code:string;name:string;can_manage:boolean};
export function CampIdentityCard(){
 const [camp,setCamp]=useState<Identity|null>(null),[draft,setDraft]=useState(''),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;void supabase.rpc('get_my_camp_identity').then(({data,error})=>{if(active&&!error&&data)setCamp(data as Identity);});return()=>{active=false;};},[]);
 if(!camp)return null;
 const save=async()=>{if(busy||!draft.trim())return;setBusy(true);setError('');try{const {data,error}=await supabase.rpc('rename_my_camp',{p_name:draft.trim()});if(error)throw error;setCamp({...camp,name:String(data)});setEditing(false);}catch{setError('The camp name could not be saved.');}finally{setBusy(false);}};
 return <section className="card p-4 space-y-2"><p className="text-xs text-stone">Camp ID: {camp.code}</p>
 {editing?<form className="flex gap-2" onSubmit={e=>{e.preventDefault();void save();}}><input aria-label="Camp name" value={draft} onChange={e=>setDraft(e.target.value)} className="input-field flex-1 min-w-0" maxLength={60}/><button type="submit" disabled={busy||!draft.trim()} className="btn-primary" aria-label="Save camp name"><Check size={16}/></button><button type="button" onClick={()=>setEditing(false)} className="btn-ghost text-xs">Cancel</button></form>:<div className="flex items-center gap-2"><h2 className="font-display text-lg font-bold text-ink">{camp.name}</h2>{camp.can_manage&&<button className="icon-btn" aria-label="Rename camp" onClick={()=>{setDraft(camp.name);setEditing(true);}}><Pencil size={15}/></button>}</div>}
 {error&&<p role="alert" className="text-coral text-xs">{error}</p>}</section>;
}
