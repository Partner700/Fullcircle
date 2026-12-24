import { useState } from 'react';
import { AtSign, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSubscriptionAccess } from '../context/SubscriptionAccessContext';
import { fetchCampMentionCandidates, type CampMentionCandidate } from '../lib/queries';
import { UserAvatar } from './UserAvatar';

export function CommentMentionPicker({ onSelect, disabled }: { onSelect: (candidate: CampMentionCandidate) => void; disabled?: boolean }) {
  const { profile, role } = useAuth();
  const { requirePremiumAccess } = useSubscriptionAccess();
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [items,setItems] = useState<CampMentionCandidate[]>([]);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const show = async () => {
    if (open) {setOpen(false);return;}
    if (role !== 'instructor' && !requirePremiumAccess('Tag someone in a comment')) return;
    setOpen(true);setQuery('');setError('');setLoading(true);
    try {setItems((await fetchCampMentionCandidates()).filter(item=>item.user_id!==profile?.id));}
    catch {setError('Could not load camp members. Close and try again.');}
    finally {setLoading(false);}
  };
  const visible = items.filter(item=>item.display_name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice(0,15);
  return <div className="relative shrink-0">
    <button type="button" className="icon-btn h-9 w-9 p-0" title="Tag a member (subscription)" aria-label="Tag an individual" aria-expanded={open} disabled={disabled} onClick={()=>void show()}><AtSign size={16}/></button>
    {open && <div className="absolute bottom-full left-0 z-[90] mb-2 w-[min(18rem,75vw)] rounded-xl border border-border bg-surface p-2 shadow-2xl" role="dialog" aria-label="Tag an individual">
      <div className="mb-2 flex items-center justify-between gap-2"><strong className="text-xs">Tag a member</strong><button type="button" aria-label="Close member picker" onClick={()=>setOpen(false)}><X size={16}/></button></div>
      <input autoFocus className="input-field w-full text-xs" placeholder="Search members" aria-label="Search members" value={query} onChange={e=>setQuery(e.target.value)}/>
      <div className="max-h-48 overflow-y-auto">{loading ? <p className="p-2 text-xs">Loading members…</p> : error ? <p role="alert" className="p-2 text-xs text-coral">{error}</p> : visible.length ? visible.map(item=><button type="button" key={item.user_id} className="flex w-full items-center gap-2 rounded-lg p-2 text-left hover:bg-peri-soft" onClick={()=>{onSelect(item);setOpen(false);}}><UserAvatar userId={item.user_id} name={item.display_name} avatarUrl={item.avatar_url} className="h-7 w-7 shrink-0 rounded-full"/><span className="min-w-0"><span className="block truncate text-xs font-bold">{item.display_name}</span><span className="block text-[10px] text-stone">{item.role}</span></span></button>) : <p className="p-2 text-xs">No matching members.</p>}</div>
    </div>}
  </div>;
}
