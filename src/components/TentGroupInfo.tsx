import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Loader2, MessageCircle, Pencil, Shield, UserMinus, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { UserAvatar } from './UserAvatar';
import { openProfileCv } from '../lib/profileCv';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';

type GroupMember = { user_id: string; name: string; avatar_url: string | null; role: string };
type GroupInfo = { code: string; name: string; avatar_url?: string | null; camp_code?: string; camp_name?: string; members: GroupMember[]; can_manage: boolean };

export function TentGroupInfo({tentId, viewerId, onBack, onNameChange, children}: {tentId: string; viewerId: string; onBack: () => void; onNameChange: (name: string) => void; children?: ReactNode}) {
  const { requireSubscription } = useSubscriptionAccess();
  const [info, setInfo] = useState<GroupInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [removal, setRemoval] = useState<GroupMember | null>(null);
  const [reason, setReason] = useState('');
  const [requested, setRequested] = useState<Record<string,boolean>>({});
  const loadInfo = useCallback(async () => {
    setError('');
    const {data,error} = await supabase.rpc('get_tent_group_info',{p_tent_id:tentId});
    if(error) {setError('Group information could not be loaded. Please try again.');return;}
    setInfo(data as GroupInfo);
  },[tentId]);
  useEffect(()=>{void loadInfo();},[loadInfo]);
  useEffect(()=>{if(info)onNameChange(info.name);},[info?.name]);
  const rename = async () => {
    if(busy || !name.trim())return;
    setBusy(true);setError('');
    try {
      const {data,error}=await supabase.rpc('rename_tent_group',{p_tent_id:tentId,p_name:name.trim()});
      if(error)throw error;
      const next=String(data);
      setInfo(previous=>previous?{...previous,name:next}:previous);onNameChange(next);setEditing(false);setStatus('Tent name updated.');
    } catch {setError('The tent name could not be saved.');} finally {setBusy(false);}
  };
  const request = async (member:GroupMember,kind:'message'|'removal') => {
    if(busy)return;
    if(kind==='message' && !requireSubscription())return;
    if(kind==='removal'&&!reason.trim())return;
    setBusy(true);setError('');setStatus('');
    try {
      const {error}=await supabase.rpc('request_tent_group_action',{p_tent_id:tentId,p_target_id:member.user_id,p_kind:kind,p_reason:kind==='removal'?reason.trim():''});
      if(error)throw error;
      setRequested(old=>({...old,[kind+member.user_id]:true}));setRemoval(null);setReason('');
      setStatus(kind==='message'?'Message request sent. The resident will receive a pop-up.':'Removal suggested. The Instructor must approve it.');
    } catch (e) {setError((e as {message?:string}).message || 'The request could not be sent.');} finally {setBusy(false);}
  };
  return <div className="relative z-10 flex-1 min-h-0 overflow-y-auto bg-surface/90 p-4 space-y-4">
    <button type="button" onClick={onBack} className="btn-ghost text-xs"><ArrowLeft size={16}/> Back to chat</button>
    {!info && !error && <div className="flex justify-center py-8"><Loader2 className="animate-spin" size={22}/></div>}
    {error && <div role="alert" className="rounded-lg border border-coral/40 p-3 text-sm text-coral">{error}{!info && <button className="btn-ghost ml-2" onClick={()=>void loadInfo()}>Retry</button>}</div>}
    {status && <p role="status" className="text-sm text-sage">{status}</p>}
    {info && <>
      <section className="rounded-2xl border border-border bg-surface p-5 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-gold/30 bg-brass-soft text-brass">{info.avatar_url?<img src={info.avatar_url} alt="" className="h-full w-full object-cover"/>:<Users size={32}/>}</div>
        {editing ? <form className="mt-3 flex gap-2" onSubmit={event=>{event.preventDefault();void rename();}}><input className="input-field min-w-0 flex-1" value={name} maxLength={60} onChange={e=>setName(e.target.value)} aria-label="Tent name"/><button type="submit" disabled={busy||!name.trim()} className="btn-primary p-2" aria-label="Save tent name"><Check size={17}/></button><button type="button" onClick={()=>setEditing(false)} className="btn-ghost text-xs">Cancel</button></form>
        :<div className="mt-3 flex items-center justify-center gap-2"><h3 className="font-display text-xl font-bold text-ink">{info.name}</h3>{info.can_manage&&<button className="icon-btn" type="button" onClick={()=>{setName(info.name);setEditing(true);}} aria-label="Rename tent"><Pencil size={15}/></button>}</div>}
        <p className="mt-1 text-xs text-stone">Tent ID: {info.code}{info.camp_code?' · Camp ID: '+info.camp_code:''}</p>
        {info.camp_name&&info.camp_name!==info.camp_code&&<p className="mt-1 text-sm font-semibold text-ink">{info.camp_name}</p>}
      </section>
      <section className="rounded-2xl border border-border bg-surface p-3">
        <h3 className="px-2 pb-2 font-display font-semibold text-ink">{info.members.length} members</h3>
        {info.members.map(member=><div key={member.user_id} className="flex items-center gap-3 border-t border-border/60 px-2 py-3">
          <UserAvatar userId={member.user_id} name={member.name} avatarUrl={member.avatar_url} className="h-10 w-10 shrink-0"/>
          <button type="button" onClick={()=>openProfileCv(member.user_id,{tentId})} className="min-w-0 flex-1 text-left"><p className="truncate text-sm font-semibold text-ink">{member.name}{member.user_id===viewerId?' (you)':''}</p><p className="flex items-center gap-1 text-xs text-stone">{member.role==='sentry'?<><Shield size={12} className="text-gold"/>Sentry · Admin</>:'Resident'}</p></button>
          {member.user_id!==viewerId&&<button type="button" disabled={busy||requested['message'+member.user_id]} onClick={()=>void request(member,'message')} title="Send message request" aria-label={'Send message request to '+member.name} className="icon-btn text-peri">{requested['message'+member.user_id]?<Check size={17}/>:<MessageCircle size={17}/>}</button>}
          {info.can_manage&&member.role==='cadet'&&member.user_id!==viewerId&&<button type="button" disabled={busy||requested['removal'+member.user_id]} onClick={()=>{setRemoval(member);setReason('');}} title="Suggest removal" aria-label={'Suggest removal of '+member.name} className="icon-btn text-coral">{requested['removal'+member.user_id]?<Check size={17}/>:<UserMinus size={17}/>}</button>}
        </div>)}
      </section>
      {removal&&<form className="rounded-xl border border-coral/40 bg-surface p-4 space-y-3" onSubmit={e=>{e.preventDefault();void request(removal,'removal');}}>
        <h3 className="font-bold text-ink">Suggest removal of {removal.name}</h3><p className="text-xs text-stone">Only the Instructor can approve this request. The resident remains in the tent unless approved.</p><textarea required value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="Reason for requesting removal" className="input-field w-full min-h-24"/>
        <div className="flex gap-2"><button type="submit" className="btn-primary flex-1" disabled={busy||!reason.trim()}>Send request</button><button type="button" className="btn-secondary" onClick={()=>setRemoval(null)}>Cancel</button></div>
      </form>}
      {children}
    </>}
  </div>;
}
