import { useRef, useState, type FormEvent } from 'react';
import { Video, Loader2, Save, Trash2 } from 'lucide-react';
import { createAnnouncement, updateAnnouncement, deleteAnnouncement } from '../lib/queries';
import { getTikTokShortShareUrl, parseAnnouncementVideo } from '../lib/videoAnnouncement';
import type { ScheduledAnnouncement } from '../lib/types';
import { AnnouncementVideoPlayer } from './ResidentVideoWidget';
import { AppSelect } from './AppSelect';
import { APP_TIME_ZONE } from '../lib/constants';

const AUDIENCES = [
  { value: 'all', label: 'Everyone (residents and sentries)' },
  { value: 'cadets', label: 'Residents' },
  { value: 'sentries', label: 'Sentries' },
];

type Props = {
  announcements: ScheduledAnnouncement[];
  loading: boolean;
  reload: () => Promise<void>;
  toLocalTime: (value: string) => string;
  toISOString: (value: string) => string;
};

function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return 'The video could not be saved. Please try again.';
}

export function VideoAnnouncementManager({ announcements, loading, reload, toLocalTime, toISOString }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [audience, setAudience] = useState('all');
  const [publishAt, setPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState(false);
  const editorRef = useRef<HTMLFormElement>(null);
  const video = parseAnnouncementVideo(url);
  const shortUrl = getTikTokShortShareUrl(url);
  const saved = announcements.filter(item => item.announcement_type === 'video');

  const reset = () => {
    setEditingId(null);
    setUrl('');
    setAudience('all');
    setPublishAt('');
    setExpiresAt('');
    setActive(true);
    setPreview(false);
    setError('');
  };

  const edit = (item: ScheduledAnnouncement) => {
    setEditingId(item.id);
    setUrl(item.content);
    setAudience(item.audience);
    setPublishAt(toLocalTime(item.publish_at));
    setExpiresAt(item.expires_at ? toLocalTime(item.expires_at) : '');
    setActive(item.is_active !== false);
    setPreview(false);
    setError('');
    setNotice('');
    editorRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    setNotice('');
    if (!video) {
      setError(shortUrl
        ? 'Open this short TikTok link, copy the full video address from the browser, and paste it here.'
        : 'Paste a complete public TikTok or YouTube video URL.');
      return;
    }
    if (!AUDIENCES.some(option => option.value === audience)) {
      setError('Choose an audience that can see the dashboard widget.');
      return;
    }
    setBusy(true);
    try {
      const start = publishAt ? toISOString(publishAt) : new Date().toISOString();
      const end = expiresAt ? toISOString(expiresAt) : null;
      if (end && new Date(end).getTime() <= new Date(start).getTime()) throw new Error('The end time must be after the publish time.');
      const payload = {
        announcement_type: 'video',
        content: video.canonicalUrl,
        audience,
        publish_at: start,
        expires_at: end,
        is_active: active,
      };
      if (editingId) await updateAnnouncement(editingId, payload);
      else await createAnnouncement(payload);
      setNotice(editingId ? 'Video widget updated.' : active ? 'Video widget saved.' : 'Video saved as paused.');
      reset();
      await reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const changeSaved = async (item: ScheduledAnnouncement, mode: 'toggle' | 'remove') => {
    if (busy || (mode === 'remove' && !window.confirm('Remove this video from the dashboard widget?'))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'toggle') await updateAnnouncement(item.id, { is_active: !item.is_active });
      else await deleteAnnouncement(item.id);
      if (editingId === item.id) reset();
      setNotice(mode === 'remove' ? 'Video removed.' : item.is_active ? 'Video paused.' : 'Video activated.');
      await reload();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return <section className="card space-y-4 p-5" aria-label="Video widget settings">
    <div className="flex items-start gap-3">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brass/15 text-brass"><Video size={22} /></div>
      <div className="min-w-0">
        <h3 className="font-display text-lg font-semibold text-ink">Video Widget</h3>
        <p className="text-sm text-stone">Post TikTok or YouTube videos for residents and sentries to watch directly in their dashboard.</p>
      </div>
    </div>
    <form ref={editorRef} onSubmit={save} noValidate className="space-y-3 scroll-mt-24">
      <div>
        <label htmlFor="announcement-video-url" className="block text-xs font-semibold text-ink mb-1">TikTok or YouTube video link</label>
        <input id="announcement-video-url" className="input-field w-full" type="url" placeholder="https://www.tiktok.com/@username/video/..." value={url} onChange={event => { setUrl(event.target.value); setPreview(false); setError(''); setNotice(''); }} disabled={busy} />
        <p className="mt-1 text-xs text-stone">Use a public video that allows embedding. No upload is needed.</p>
        {shortUrl && <p className="mt-2 text-xs text-ink">This is a short share link. <a className="underline text-brass font-semibold" href={shortUrl} target="_blank" rel="noopener noreferrer">Open it</a> and copy the full video address into the field above.</p>}
        {video && <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="badge badge-moss text-[10px]">{video.platform} video detected</span>
          <button type="button" className="btn-secondary text-xs" onClick={() => setPreview(value => !value)}>{preview ? 'Hide preview' : 'Preview widget'}</button>
        </div>}
      </div>
      {video && preview && <div className="rounded-xl border border-border bg-surface-2 p-3"><AnnouncementVideoPlayer key={video.embedUrl} video={video} /></div>}
      <div className="grid gap-3 md:grid-cols-3">
        <div><label className="block text-xs text-stone mb-1">Audience</label><AppSelect ariaLabel="Video audience" value={audience} onChange={setAudience} options={AUDIENCES} disabled={busy} /></div>
        <div><label htmlFor="announcement-video-start" className="block text-xs text-stone mb-1">Publish time ({APP_TIME_ZONE})</label><input id="announcement-video-start" type="datetime-local" className="input-field w-full" value={publishAt} onChange={e => setPublishAt(e.target.value)} disabled={busy} /><p className="mt-1 text-[11px] text-stone">Leave empty to publish now.</p></div>
        <div><label htmlFor="announcement-video-end" className="block text-xs text-stone mb-1">End time (optional)</label><input id="announcement-video-end" type="datetime-local" className="input-field w-full" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} disabled={busy} /><p className="mt-1 text-[11px] text-stone">Leave empty to keep it visible until paused.</p></div>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" className="accent-brass" checked={active} onChange={event => setActive(event.target.checked)} disabled={busy} /> Active widget</label>
      {error && <p className="rounded-md border border-coral/30 p-2 text-sm text-coral" role="alert">{error}</p>}
      {notice && <p className="text-sm text-moss" role="status">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary text-sm" disabled={busy || !url.trim()}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}{editingId ? 'Save changes' : !active ? 'Save paused video' : publishAt ? 'Schedule video widget' : 'Publish video widget'}</button>
        {editingId && <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={() => { reset(); setNotice(''); }}>Cancel edit</button>}
      </div>
    </form>
    <div className="space-y-2 border-t border-border pt-3">
      <h4 className="font-display text-sm font-semibold text-ink">Saved videos</h4>
      <p className="text-xs text-stone">The dashboard shows the latest three eligible active videos for each audience.</p>
      {loading ? <Loader2 size={18} className="animate-spin text-brass" /> : saved.length === 0 ? <p className="text-sm text-stone">No videos published yet.</p> : saved.map(item => {
        const parsed = parseAnnouncementVideo(item.content);
        const expired = !!item.expires_at && Date.parse(item.expires_at) <= Date.now();
        const scheduled = Date.parse(item.publish_at) > Date.now();
        const status = !item.is_active ? 'Paused' : expired ? 'Expired' : scheduled ? 'Scheduled' : 'Published';
        return <article key={item.id} className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-1.5 text-xs"><span className="badge badge-neutral">{parsed?.platform || 'Invalid video'}</span><span className="badge badge-peri">{AUDIENCES.find(option => option.value === item.audience)?.label || item.audience}</span><span className={status === 'Published' ? 'badge badge-moss' : 'badge badge-neutral'}>{status}</span></div>
            <p className="mt-1 break-all text-xs text-ink">{item.content}</p>
            <p className="mt-1 text-[11px] text-stone">Starts {toLocalTime(item.publish_at).replace('T', ' ')}{item.expires_at ? ' · Ends ' + toLocalTime(item.expires_at).replace('T', ' ') : ''}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => edit(item)}>Edit</button>
            <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => void changeSaved(item, 'toggle')}>{item.is_active ? 'Pause' : 'Activate'}</button>
            <button type="button" aria-label="Remove video" className="btn-ghost text-coral" disabled={busy} onClick={() => void changeSaved(item, 'remove')}><Trash2 size={16} /></button>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
