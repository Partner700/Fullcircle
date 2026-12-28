import { useState } from 'react';
import { Play, Video } from 'lucide-react';
import type { ScheduledAnnouncement } from '../lib/types';
import { parseAnnouncementVideo, type AnnouncementVideo } from '../lib/videoAnnouncement';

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

export function ResidentVideoWidget({ announcements }: { announcements: ScheduledAnnouncement[] }) {
  const videos=getAnnouncementVideos(announcements);
  if (!videos.length) return null;
  return <section className="card space-y-3 p-4" aria-label="Instructor videos">
    <div className="flex items-center gap-2"><Video size={18} className="text-gold"/><h3 className="font-display text-base font-bold text-ink">Instructor video</h3></div>
    {videos.map(({id,video})=><AnnouncementVideoPlayer key={id+video.embedUrl} video={video}/>)}
  </section>;
}

