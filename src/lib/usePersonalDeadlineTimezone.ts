import { useEffect,useState } from 'react';
import { supabase } from './supabase';
import { acceptPersonalDeadlineClock,clearPersonalDeadlineClock,getPersonalClock,type DeadlineClockStatus } from './personalDeadlineClock';

export function usePersonalDeadlineTimezone(userId:string|null){
 const [,refresh]=useState(0);
 useEffect(()=>{
  clearPersonalDeadlineClock();
  if(!userId)return;
  let active=true,busy=false,lastZone='',lastKey='';
  const tick=()=>{
   const clock=getPersonalClock(),key=clock.date+'|'+clock.timezone;
   if(key!==lastKey){lastKey=key;refresh(value=>value+1);}
  };
  const sync=async(force=false)=>{
   if(!active||busy||document.hidden)return;
   const zone=new Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
   tick();if(!force&&lastZone===zone)return;
   busy=true;
   try{
    const {data,error}=await supabase.rpc('sync_my_deadline_timezone',{p_timezone:zone});
    if(!active||error||!data)return;
    acceptPersonalDeadlineClock(data as DeadlineClockStatus);lastZone=zone;tick();refresh(value=>value+1);
   }catch{/* Offline: retain the last confirmed clock. */}
   finally{busy=false;}
  };
  const resume=()=>{if(!document.hidden)void sync(true);};
  void sync(true);
  const interval=window.setInterval(()=>void sync(),30000);
  window.addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
  return()=>{active=false;window.clearInterval(interval);window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);clearPersonalDeadlineClock();};
 },[userId]);
}
