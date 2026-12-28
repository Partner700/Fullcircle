import { useState } from 'react';
import { Play, Video } from 'lucide-react';
import type { ScheduledAnnouncement } from '../lib/types';
import { publicAsset } from '../lib/publicAsset';
import { parseAnnouncementVideo, type AnnouncementVideo } from '../lib/videoAnnouncement';

// Keep the foreground image crisp; only the decorative background is blurred.
export function BlurredArtworkBackdrop({ artwork, fallbackArtwork, eager = false }: {
  artwork?: string | null;
  fallbackArtwork?: string | null;
  eager?: boolean;
}) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const source = [artwork, fallbackArtwork, publicAsset('fullcircle-startup-artwork.jpeg')]
    .find((url): url is string => !!url && !failedSources.includes(url));

  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-[#101827]">
    {source && <img key={source} src={source} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async"
      referrerPolicy="no-referrer"
      className="absolute inset-0 h-full w-full object-cover opacity-90"
      style={{ filter: 'blur(40px)', transform: 'scale(1.3)' }}
      onError={() => setFailedSources(current => [...current, source])} />}
    <div className="absolute inset-0" style={{ background: 'linear-gradient(160deg, rgba(10,19,35,.35) 0%, rgba(10,19,35,.58) 60%, rgba(10,19,35,.78) 100%)' }} />
  </div>;
}

export function VideoArtworkBackdrop({ video, fallbackArtwork, eager = false }: {
  video: AnnouncementVideo;
  fallbackArtwork?: string | null;
  eager?: boolean;
}) {
  return <BlurredArtworkBackdrop artwork={video.thumbnailUrl} fallbackArtwork={fallbackArtwork} eager={eager} />;
}

export function AnnouncementVideoPlayer({ video, compact = false, playing: controlledPlaying, onPlayingChange }: {
  video: AnnouncementVideo;
  compact?: boolean;
  playing?: boolean;
  onPlayingChange?: (playing: boolean) => void;
}) {
  const [localPlaying, setLocalPlaying] = useState(false);
  const playing = controlledPlaying ?? localPlaying;
  const setPlaying = (next: boolean) => {
    if (controlledPlaying === undefined) setLocalPlaying(next);
    onPlayingChange?.(next);
  };
  const vertical = video.platform === 'TikTok';
  return <div className="space-y-2">
    <div className={`relative mx-auto overflow-hidden rounded-xl bg-[#101827] ${vertical ? 'aspect-[9/16] w-full max-w-[260px]' : 'aspect-video w-full'}`}
      style={compact ? { width: vertical ? 'min(100%, 20svh)' : 'min(100%, 60svh)' } : undefined}>
      {playing ? <iframe src={video.embedUrl + '?autoplay=1'} title={`${video.platform} video from your instructor`} className="absolute inset-0 h-full w-full border-0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /> :
        <button type="button" onClick={()=>setPlaying(true)} className="absolute inset-0 flex w-full flex-col items-center justify-center gap-2 text-white" aria-label={`Play ${video.platform} video`}>
          {video.thumbnailUrl && <img src={video.thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
          <span className="relative flex h-12 w-16 items-center justify-center rounded-xl border border-white/25 bg-black/70 shadow-lg"><Play size={25} fill="currentColor"/></span>
          {!video.thumbnailUrl && <span className="relative text-sm font-bold">Play {video.platform} video</span>}
        </button>}
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
      {playing && <button type="button" className="btn-ghost text-xs" onClick={()=>setPlaying(false)}>Close player</button>}
      <a href={video.canonicalUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost text-xs" aria-label={`Open video on ${video.platform}`}>Open on {video.platform}</a>
    </div>
  </div>;
}

// The widget and welcome carousel share the same validated video announcements.
export function getAnnouncementVideos(announcements: ScheduledAnnouncement[]) {
  return announcements.filter(a=>a.announcement_type==='video').flatMap(a=>{
    const video=parseAnnouncementVideo(a.content);
    return video?[{id:a.id,video}]:[];
  });
}

export function ResidentVideoWidget({ announcements, fallbackArtwork }: { announcements: ScheduledAnnouncement[]; fallbackArtwork?: string | null }) {
  const videos=getAnnouncementVideos(announcements);
  if (!videos.length) return null;
  return <section className="space-y-3" aria-label="Instructor videos">
    {videos.map(({id,video}) => <div key={id+video.embedUrl} data-artwork-theme="night" className="card relative isolate overflow-hidden p-4">
      <VideoArtworkBackdrop video={video} fallbackArtwork={fallbackArtwork} />
      <div className="relative space-y-3">
        <div className="flex items-center gap-2"><Video size={18} className="text-gold"/><h3 className="font-display text-base font-bold text-ink">Instructor video</h3></div>
        <AnnouncementVideoPlayer video={video}/>
      </div>
    </div>)}
  </section>;
}



