import {useCallback,useEffect,useState} from 'react';
import {supabase} from '../lib/supabase';
import {useAuth} from '../context/AuthContext';
import type {PanelImageSetting} from '../lib/types';
import {PanelImageBackdrop} from './PanelImageBackdrop';
type Benefit={tier:string;fcx_ticket_available:boolean;shirt:{size:string|null;requested_at:string|null;fulfilled_at:string|null}|null};
export function useInternationalBenefits(){
 const {profile}=useAuth();const [benefits,setBenefits]=useState<Benefit|null>(null);
 const refresh=useCallback(async()=>{if(!profile?.id){setBenefits(null);return;}const {data,error}=await supabase.rpc('get_my_international_benefits');if(!error)setBenefits(data as Benefit);},[profile?.id]);
 useEffect(()=>{void refresh();const timer=window.setInterval(refresh,60000);window.addEventListener('focus',refresh);return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);};},[refresh]);
 return {benefits,refresh};
}
export function InternationalBenefitsPanel({panelImage}: {panelImage?: PanelImageSetting | null} = {}){
 const {benefits,refresh}=useInternationalBenefits();const [size,setSize]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const shirt=benefits?.shirt;
 if(!shirt&&benefits?.tier!=='international')return null;
 async function request(){setBusy(true);setError('');try{const {error}=await supabase.rpc('request_international_shirt',{p_size:size});if(error)throw error;await refresh();}catch(e){setError((e as {message?:string}).message||'Could not request your shirt.');}finally{setBusy(false);}}
 return <section data-artwork-theme={panelImage?.url ? 'night' : undefined} className="card relative isolate overflow-hidden p-4 text-sm"><PanelImageBackdrop image={panelImage} veilClassName="welcome-slide-veil" opacityFallback={35}/><div className="relative z-10 space-y-3"><h3 className="font-display font-bold">International benefits</h3>
 {benefits?.tier==='international'&&<><p>Unlimited personal Denarii spending · earned Denarii remain separate for transfers and rankings.</p><p>{benefits.fcx_ticket_available?'Your included FCX ticket is available in the Market.':'No unused included FCX ticket for the current subscription period.'}</p></>}
 {shirt&&<><p className="font-semibold">Welcome T-shirt</p>{shirt.fulfilled_at?<p>Your included T-shirt has been fulfilled.</p>:<><p className="text-xs text-stone">{shirt.requested_at?'Size '+shirt.size+' requested. Staff will arrange collection.':'Choose your welcome T-shirt size. Included once when you first join International.'}</p><div className="flex gap-2"><select className="input-field flex-1" value={size||shirt.size||''} onChange={e=>setSize(e.target.value)} aria-label="T-shirt size"><option value="">Select size</option>{['XS','S','M','L','XL','XXL','XXXL'].map(s=><option key={s}>{s}</option>)}</select><button type="button" disabled={busy||!size} className="btn-primary text-xs" onClick={()=>void request()}>{busy?'Saving…':'Request shirt'}</button></div></>}</>}
 {error&&<p role="alert" className="text-coral">{error}</p>}</div></section>;
}
type Order={user_id:string;display_name:string;size:string;requested_at:string;fulfilled_at:string|null};
export function InternationalShirtOrders(){
 const [orders,setOrders]=useState<Order[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const load=useCallback(async()=>{const {data,error}=await supabase.rpc('get_international_shirt_orders');if(error)setError(error.message);else setOrders((data||[]) as Order[]);},[]);
 useEffect(()=>{void load();},[load]);
 async function fulfill(id:string){if(!window.confirm('Mark this T-shirt as physically handed over?'))return;setBusy(id);setError('');const {error}=await supabase.rpc('fulfill_international_shirt',{p_user_id:id});if(error)setError(error.message);else await load();setBusy('');}
 return <section className="card p-5 space-y-3"><h2 className="text-lg font-semibold">International T-shirt orders</h2>{error&&<p role="alert" className="text-coral">{error}</p>}{orders.length===0?<p className="text-sm text-stone">No requests yet.</p>:orders.map(order=><div key={order.user_id} className="flex justify-between gap-3 border-b border-border py-2"><div><strong>{order.display_name}</strong><p className="text-xs text-stone">Size {order.size}</p></div>{order.fulfilled_at?<span className="text-xs text-stone">Fulfilled</span>:<button type="button" className="btn-secondary text-xs" disabled={!!busy} onClick={()=>void fulfill(order.user_id)}>Mark fulfilled</button>}</div>)}</section>;
}

