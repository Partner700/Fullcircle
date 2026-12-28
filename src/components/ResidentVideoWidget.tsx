import { useState } from 'react';
import { Play, Video } from 'lucide-react';
import type { ScheduledAnnouncement } from '../lib/types';
import { parseAnnouncementVideo, type AnnouncementVideo } from '../lib/videoAnnouncement';

export function AnnouncementVideoPlayer({ video }: { video: AnnouncementVideo }) {
  const [playing,setPlaying] = useState(false);
  return <div className="space-y-2">
    <div className={`relative mx-auto overflow-hidden rounded-xl bg-[#101827] ${video.platform === 'TikTok' ? 'aspect-[9/16] w-full max-w-[260px]' : 'aspect-video w-full'}`}>
      {playing ? <iframe src={video.embedUrl} title={`${video.platform} video from your instructor`} className="absolute inset-0 h-full w-full border-0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" /> :
        <button type="button" onClick={()=>setPlaying(true)} className="absolute inset-0 flex w-full flex-col items-center justify-center gap-3 text-white" aria-label={`Play ${video.platform} video`}>
          <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-white/10"><Play size={25} fill="currentColor"/></span><span className="text-sm font-bold">Play {video.platform} video</span>
        </button>}
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2">
      {playing && <button type="button" className="btn-ghost text-xs" onClick={()=>setPlaying(false)}>Close player</button>}
      <a href={video.canonicalUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost text-xs" aria-label={`Open video on ${video.platform}`}>Open on {video.platform}</a>
    </div>
  </div>;
}

export function ResidentVideoWidget({ announcements }: { announcements: ScheduledAnnouncement[] }) {
  const videos=announcements.filter(a=>a.announcement_type==='video').flatMap(a=>{
    const video=parseAnnouncementVideo(a.content);
    return video?[{id:a.id,video}]:[];
  });
  if (!videos.length) return null;
  return <section className="card space-y-3 p-4" aria-label="Instructor videos">
    <div className="flex items-center gap-2"><Video size={18} className="text-gold"/><h3 className="font-display text-base font-bold text-ink">Instructor video</h3></div>
    {videos.map(({id,video})=><AnnouncementVideoPlayer key={id+video.embedUrl} video={video}/>)}
  </section>;
}
