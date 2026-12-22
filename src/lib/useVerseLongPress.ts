import { useEffect,useRef,type PointerEvent,type KeyboardEvent } from 'react';

export const VERSE_HOLD_MS=1000;
export const VERSE_HOLD_MOVEMENT=10;
export function useVerseLongPress() {
  const gesture=useRef<{id:number;x:number;y:number;timer:ReturnType<typeof setTimeout>}|null>(null);
  const cancel=()=>{if(gesture.current)clearTimeout(gesture.current.timer);gesture.current=null};
  useEffect(()=>{const stop=()=>cancel();window.addEventListener('blur',stop);window.addEventListener('scroll',stop,true);return()=>{cancel();window.removeEventListener('blur',stop);window.removeEventListener('scroll',stop,true)}},[]);
  return (activate:()=>void,enabled:boolean)=>({
    onPointerDown:(event:PointerEvent<HTMLElement>)=>{
      if(!enabled||!event.isPrimary||event.button!==0)return;
      cancel();
      const id=event.pointerId;
      gesture.current={id,x:event.clientX,y:event.clientY,timer:setTimeout(()=>{gesture.current=null;activate()},VERSE_HOLD_MS)};
    },
    onPointerMove:(event:PointerEvent<HTMLElement>)=>{
      const current=gesture.current;
      if(current&&current.id===event.pointerId&&Math.hypot(event.clientX-current.x,event.clientY-current.y)>VERSE_HOLD_MOVEMENT)cancel();
    },
    onPointerUp:cancel,onPointerCancel:cancel,onPointerLeave:cancel,
    onContextMenu:(event:React.MouseEvent<HTMLElement>)=>{if(enabled)event.preventDefault()},
    onKeyDown:(event:KeyboardEvent<HTMLElement>)=>{if(enabled&&(event.key==='Enter'||event.key===' ')&&!event.repeat){event.preventDefault();activate()}},
  });
}
