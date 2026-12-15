import * as m from 'react';
import { supabase as c } from './lib/supabase';

type Invite = { invitation_id:string; tent_name:string; sentry_name:string; has_space:boolean; can_accept:boolean; longest_streak:number };
type Props = { children:m.ReactNode; signOut:()=>unknown; fr:boolean };

export function TentInvitationGate({children, signOut, fr}: Props) {
  const [state, set] = m.useState({ready:false, list:[] as Invite[], busy:true, error:''});
  const control = m.useRef<(invite?:Invite,accept?:boolean)=>Promise<void>>(async()=>{});
  const dialog = m.useRef<HTMLDialogElement>(null);
  const blocked = state.busy || !!state.error || state.list.length > 0;
  m.useLayoutEffect(() => {
    const node = dialog.current!;
    if (blocked && !node.open) node.showModal();
    if (!blocked && node.open) node.close();
  }, [blocked]);
  m.useEffect(() => {
    let active = true, running = false;
    async function check(invite?:Invite, accept?:boolean) {
      if (running || !active) return;
      running = true;
      set(prev => ({...prev,busy:true,error:''}));
      const controller = new AbortController();
      const signal = controller.signal;
      const timeout = setTimeout(()=>controller.abort(), 20000);
      let failure = '';
      try {
        if (invite) {
          const result = await c.rpc('respond_to_tent_invitation', {
            p_invitation_id: invite.invitation_id, p_accept: accept
          }).abortSignal(signal);
          if (result.error) failure = result.error.message;
        }
        const {data,error} = await c.rpc('get_my_tent_invitations').abortSignal(signal);
        if (error || !Array.isArray(data)) throw error;
        if (!active) return;
        if (invite && accept && !failure && !data.length) {
          window.location.reload();
          return;
        }
        set(prev => ({ready:prev.ready || !data.length, list:data, busy:false,
          error:data.some(item => item.invitation_id === invite?.invitation_id) ? failure : ''}));
      } catch {
        if (active) set(prev => ({...prev,busy:false,error:fr ? 'Vérification impossible. Vérifiez votre connexion.' : 'Could not verify invitations. Check your connection.'}));
      } finally { clearTimeout(timeout); running = false; }
    }
    control.current = check;
    const resume = () => { if (!document.hidden) void check(); };
    const restore = (event:PageTransitionEvent) => { if (event.persisted) resume(); };
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('pageshow',restore);
    void check();
    return () => {
      active = false;
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pageshow',restore);
    };
  }, [fr]);
  const h = m.createElement;
  const button = (label:string, action:()=>unknown, primary=false) => h('button',{type:'button',className:primary?'btn-primary':'btn-secondary',disabled:state.busy,onClick:action},label);
  return h(m.Fragment,null,state.ready ? children : null,
    h('dialog',{ref:dialog,'aria-labelledby':'tent-gate-title',onCancel:(event:m.SyntheticEvent)=>event.preventDefault(),
      style:{padding:0,margin:'auto',border:0,borderRadius:20,width:'min(92vw, 440px)',maxHeight:'85vh',overflowY:'auto',background:'transparent'}},
      h('section',{className:'card p-5 space-y-4 text-ink'},
        h('h1',{id:'tent-gate-title',className:'font-display text-xl font-bold'},fr?'Invitations à rejoindre une tente':'Tent invitations'),
        state.busy && h('p',{role:'status'},fr?'Vérification en cours…':'Checking invitations…'),
        state.error && h('div',{role:'alert',className:'space-y-2'},h('p',null,state.error),button(fr?'Réessayer':'Check again',()=>control.current())),
        !state.busy && state.list.length>0 && h('p',null,fr?'Répondez avant de continuer.':'Respond before continuing.'),
        ...state.list.map(item=>h('article',{key:item.invitation_id,className:'border-t border-border pt-3 space-y-2'},
          h('h2',{className:'font-bold'},item.tent_name),
          h('p',null,(fr?'Invitation de ':'Invited by ')+item.sentry_name),
          !item.has_space && h('p',null,fr?'Cette tente est complète.':'This tent is full.'),
          item.longest_streak<5 && h('p',null,(fr?'Série requise pour accepter : ':'Streak needed to accept · ')+item.longest_streak+'/5 '+(fr?'jours':'days')),
          h('div',{className:'flex flex-wrap gap-2'},
            item.can_accept && button(fr?'Accepter':'Accept invitation',()=>control.current(item,true),true),
            button(fr?'Refuser':'Decline',()=>{if(window.confirm((fr?'Refuser cette invitation à rejoindre ':'Decline the invitation from ')+item.tent_name+'?')) void control.current(item,false);})
          ))),
        state.list.length>0 && !state.list.some(item=>item.can_accept) && !state.error &&
          button(fr?'Compris, garder en attente':'Understood, keep pending',()=>set({...state,ready:true,list:[]}),true),
        blocked && button(fr?'Se déconnecter':'Sign out',()=>void signOut())
      )));
}