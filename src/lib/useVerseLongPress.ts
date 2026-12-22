import { useEffect,useRef,type PointerEvent,type TouchEvent,type MouseEvent,type KeyboardEvent } from 'react';

export const VERSE_HOLD_MS=1000;
export const VERSE_HOLD_MOVEMENT=18;
type Hold={id:number;kind:'touch'|'pointer';x:number;y:number;started:number;target:HTMLElement;activate:()=>void;timer:ReturnType<typeof setTimeout>;completed:boolean};

export function useVerseLongPress() {
  const gesture=useRef<Hold|null>(null);
  const suppressClick=useRef<{target:HTMLElement;until:number}|null>(null);
  const clear=()=>{
    const current=gesture.current;
    if(!current)return;
    clearTimeout(current.timer);
    delete current.target.dataset.verseHolding;
    gesture.current=null;
  };
  const complete=(current:Hold)=>{
    if(gesture.current!==current||current.completed)return;
    current.completed=true;
    delete current.target.dataset.verseHolding;
    suppressClick.current={target:current.target,until:Date.now()+1500};
    current.activate();
  };
  const start=(kind:Hold['kind'],id:number,x:number,y:number,target:HTMLElement,activate:()=>void)=>{
    clear();
    suppressClick.current=null;
    target.dataset.verseHolding='true';
    const current:Hold={kind,id,x,y,target,activate,started:performance.now(),completed:false,timer:setTimeout(()=>complete(current),VERSE_HOLD_MS)};
    gesture.current=current;
  };
  const move=(kind:Hold['kind'],id:number,x:number,y:number)=>{
    const current=gesture.current;
    if(current?.kind===kind&&current.id===id&&!current.completed&&Math.hypot(x-current.x,y-current.y)>VERSE_HOLD_MOVEMENT)clear();
  };
  const finish=(kind:Hold['kind'],id:number)=>{
    const current=gesture.current;
    if(current?.kind!==kind||current.id!==id)return;
    // A delayed timer on low-power mobile devices must still count a full hold.
    if(!current.completed&&performance.now()-current.started>=VERSE_HOLD_MS)complete(current);
    if(current.completed)suppressClick.current={target:current.target,until:Date.now()+500};
    clear();
  };
  useEffect(()=>{const stop=()=>clear();window.addEventListener('blur',stop);return()=>{clear();window.removeEventListener('blur',stop)}},[]);
  return (activate:()=>void,enabled:boolean)=>({
    onTouchStart:(event:TouchEvent<HTMLElement>)=>{
      if(!enabled||event.touches.length!==1){clear();return}
      const touch=event.touches[0];
      start('touch',touch.identifier,touch.clientX,touch.clientY,event.currentTarget,activate);
    },
    onTouchMove:(event:TouchEvent<HTMLElement>)=>{
      const current=gesture.current;
      if(current?.kind!=='touch')return;
      if(event.touches.length!==1){clear();return}
      const touch=Array.from(event.touches).find(t=>t.identifier===current.id);
      if(touch)move('touch',touch.identifier,touch.clientX,touch.clientY);
    },
    onTouchEnd:(event:TouchEvent<HTMLElement>)=>{
      const current=gesture.current;
      if(current?.kind!=='touch')return;
      const touch=Array.from(event.changedTouches).find(t=>t.identifier===current.id);
      if(touch){move('touch',touch.identifier,touch.clientX,touch.clientY);finish('touch',touch.identifier)}
    },
    onTouchCancel:()=>{if(gesture.current?.kind==='touch')clear()},
    // Touch is handled separately: Android can cancel pointer events during a long press.
    onPointerDown:(event:PointerEvent<HTMLElement>)=>{
      if(!enabled||event.pointerType==='touch'||!event.isPrimary||event.button!==0)return;
      start('pointer',event.pointerId,event.clientX,event.clientY,event.currentTarget,activate);
    },
    onPointerMove:(event:PointerEvent<HTMLElement>)=>move('pointer',event.pointerId,event.clientX,event.clientY),
    onPointerUp:(event:PointerEvent<HTMLElement>)=>finish('pointer',event.pointerId),
    onPointerCancel:()=>{if(gesture.current?.kind==='pointer')clear()},
    onPointerLeave:()=>{if(gesture.current?.kind==='pointer')clear()},
    onContextMenu:(event:MouseEvent<HTMLElement>)=>{if(enabled)event.preventDefault()},
    onClickCapture:(event:MouseEvent<HTMLElement>)=>{
      const previous=suppressClick.current;
      if(previous?.target===event.currentTarget&&Date.now()<=previous.until){event.preventDefault();event.stopPropagation();suppressClick.current=null}
    },
    onKeyDown:(event:KeyboardEvent<HTMLElement>)=>{if(enabled&&(event.key==='Enter'||event.key===' ')&&!event.repeat){event.preventDefault();event.stopPropagation();activate()}},
  });
}
