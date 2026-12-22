import { useEffect,useState } from 'react';
import { fetchReactedDailyScriptures,dailyScriptureLocation,likeKey } from './bibleLikes';

// Daily scripture reactions are date-based; match their published verse references.
export function useReactedScriptureKeys(userId?:string) {
  const [snapshot,setSnapshot]=useState<{userId:string;keys:Set<string>}|null>(null);
  useEffect(()=>{
    if(!userId)return;
    let active=true;
    const refresh=()=>void fetchReactedDailyScriptures().then(rows=>{
      const keys=new Set<string>();
      for(const row of rows){
        const location=dailyScriptureLocation(row.reference);
        if(location?.verse===undefined)continue;
        const range=row.reference.match(/:(\d+)\s*[-–]\s*(\d+)\s*$/);
        const last=range?Math.min(Number(range[2]),176):location.verse;
        for(let verse=location.verse;verse<=last;verse++)keys.add(likeKey(location.bookIndex,location.chapter,verse));
      }
      if(active)setSnapshot({userId,keys});
    }).catch(()=>{});
    refresh();
    const onFocus=()=>{if(document.visibilityState==='visible')refresh()};
    window.addEventListener('focus',onFocus);window.addEventListener('full-circle-daily-scripture-reactions-changed',refresh);
    return()=>{active=false;window.removeEventListener('focus',onFocus);window.removeEventListener('full-circle-daily-scripture-reactions-changed',refresh)};
  },[userId]);
  return snapshot?.userId===userId?snapshot?.keys||new Set<string>():new Set<string>();
}
