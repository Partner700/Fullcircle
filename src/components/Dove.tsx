import { useEffect, useState } from 'react';
import { CHRISTMAS_END, CHRISTMAS_START, christmasBranding } from '../lib/christmasBranding';
import { cn } from '../lib/utils';
import { publicAsset } from '../lib/publicAsset';
import doveArtwork from '../assets/brand-real/dove-clean.png';

const stableDoveArtwork = publicAsset('icons/fullcircle-dove-clean.png');

type DoveArtworkProps = {size?: number; className?: string; decorative?: boolean};

function DoveArtwork({size=120,className,decorative=false}: DoveArtworkProps) {
  return (
    <img
      src={stableDoveArtwork}
      width={size}
      height={size}
      className={cn('block object-contain', className)}
      alt={decorative?"":"Full Circle dove"}
      loading="eager"
      decoding="sync"
      onError={(event) => {
        if (event.currentTarget.dataset.fallbackLoaded === 'true') return;
        event.currentTarget.dataset.fallbackLoaded = 'true';
        event.currentTarget.src = doveArtwork;
      }}
    />
  );
}

/** Resident/guest placeholder: always the original artwork, never seasonal branding. */
export function AvatarDove(props: DoveArtworkProps) {
  return <DoveArtwork {...props} />;
}

/**
 * Dove — the supplied Full Circle dove artwork, including its cloud.
 */
export function Dove({ size = 120, className, decorative = false }: {
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const [festive,setFestive]=useState(()=>christmasBranding());
  useEffect(()=>{
    let timer:number|undefined;
    const refresh=()=>{
      window.clearTimeout(timer);
      const now=Date.now();
      setFestive(christmasBranding(now));
      const next=now<CHRISTMAS_START?CHRISTMAS_START:CHRISTMAS_END;
      if(now<next)timer=window.setTimeout(refresh,Math.min(next-now+10,2147483647));
    };
    refresh();
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return()=>{window.clearTimeout(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)};
  },[]);
  const artwork=<DoveArtwork size={size} className={!festive?className:undefined} decorative={decorative}/>;
  if(!festive)return artwork;
  return <span className={cn('fc-festive-dove',className)} style={{width:size,height:size}}>{artwork}<span className="fc-dove-hat" aria-hidden="true"><span className="fc-dove-hat-crown"/><span className="fc-dove-hat-brim"/><span className="fc-dove-hat-pom"/></span></span>;
}

/**
 * DoveMark — compact transparent dove for navigation and branding.
 */
export function DoveMark({ size = 44, className }: { size?: number; className?: string }) {
  return (
    <div
      className={cn('inline-flex items-center justify-center flex-shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <Dove size={size} />
    </div>
  );
}

/**
 * FullCircleWordmark — compact brand text using the app's standard typeface.
 */
export function FullCircleWordmark({ size = 'md', className, color }: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  color?: string;
}) {
  const fullSizes = { sm: 'text-3xl', md: 'text-5xl', lg: 'text-7xl' };
  const circleSizes = { sm: 'text-[10px]', md: 'text-xs', lg: 'text-sm' };
  const circleSpacing = { sm: '0.35em', md: '0.38em', lg: '0.4em' };

  return (
    <div className={cn('flex flex-col items-center leading-none', className)}>
      <span
        className={cn('font-display font-extrabold text-peri', fullSizes[size])}
        style={{ fontFamily: 'var(--font-body)', fontWeight: 800, letterSpacing: '0.01em', color: color || 'var(--color-peri)' }}
      >
        FULL
      </span>
      <span
        className={cn('font-display font-bold text-peri', circleSizes[size])}
        style={{
          fontFamily: 'var(--font-body)',
          fontWeight: 600,
          letterSpacing: circleSpacing[size],
          marginTop: size === 'lg' ? '2px' : '0px',
          color: color || 'var(--color-peri)',
        }}
      >
        CIRCLE
      </span>
    </div>
  );
}
