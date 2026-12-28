import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Image, Loader2, Save, Trash2, Upload } from 'lucide-react';
import { APP_TIME_ZONE } from '../lib/constants';
import { createAnnouncement, deleteAnnouncement, updateAnnouncement } from '../lib/queries';
import { uploadAppFile } from '../lib/storageUploads';
import { supabase } from '../lib/supabase';
import type { ScheduledAnnouncement } from '../lib/types';
import { prepareImageUpload } from '../lib/uploads';
import { isWelcomeFlyerAnnouncement, parseWelcomeFlyer, serializeWelcomeFlyer } from '../lib/welcomeFlyers';
import { AppSelect } from './AppSelect';
import { BlurredArtworkBackdrop } from './ResidentVideoWidget';

const AUDIENCES = [
  { value: 'all', label: 'Everyone' },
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

function errorMessage(error: unknown) {
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message) : 'The flyer could not be saved. Please try again.';
}

export function WelcomeFlyerManager({ announcements, loading, reload, toLocalTime, toISOString }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [audience, setAudience] = useState('all');
  const [publishAt, setPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const editorRef = useRef<HTMLFormElement>(null);
  const saved = announcements.filter(isWelcomeFlyerAnnouncement);
  const preview = previewUrl || imageUrl;

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const reset = () => {
    setEditingId(null); setTitle(''); setImageUrl(''); setFile(null);
    setAudience('all'); setPublishAt(''); setExpiresAt(''); setActive(true); setError('');
  };

  const edit = (item: ScheduledAnnouncement) => {
    const flyer = parseWelcomeFlyer(item);
    setEditingId(item.id); setTitle(flyer?.alt || ''); setFile(null);
    setImageUrl(flyer?.imageUrl || '');
    setAudience(item.audience); setPublishAt(toLocalTime(item.publish_at));
    setExpiresAt(item.expires_at ? toLocalTime(item.expires_at) : '');
    setActive(item.is_active !== false); setError(''); setNotice('');
    editorRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError(''); setNotice('');
    if (!title.trim() || (!file && !imageUrl)) { setError('Add a title and choose a flyer image.'); return; }
    if (!AUDIENCES.some(option => option.value === audience)) { setError('Choose a valid dashboard audience.'); return; }
    setBusy(true);
    try {
      const start = publishAt ? toISOString(publishAt) : new Date().toISOString();
      const end = expiresAt ? toISOString(expiresAt) : null;
      if (end && Date.parse(end) <= Date.parse(start)) throw new Error('The end time must be after the publish time.');
      let url = imageUrl;
      if (file) {
        // Preserve flyer proportions and text readability without oversized mobile downloads.
        const prepared = await prepareImageUpload(file, { maxDimension: 2400, outputMaxBytes: 1536 * 1024, quality: 0.9 });
        const { data, error: authError } = await supabase.auth.getUser();
        if (authError || !data.user) throw authError || new Error('Please sign in again before uploading.');
        const name = Date.now() + '-' + Math.random().toString(36).slice(2, 9);
        url = await uploadAppFile(`panel-images/${data.user.id}/welcome-flyer-${name}.${prepared.extension}`, prepared.file);
        // Retain a successful upload if the subsequent announcement save fails.
        setImageUrl(url); setFile(null);
      }
      const payload = {
        announcement_type: 'general',
        content: serializeWelcomeFlyer(title, url),
        audience, publish_at: start, expires_at: end, is_active: active,
      };
      if (!parseWelcomeFlyer(payload)) throw new Error('The uploaded flyer URL is invalid. Please upload the image again.');
      if (editingId) await updateAnnouncement(editingId, payload);
      else await createAnnouncement(payload);
      setNotice(editingId ? 'Flyer updated.' : 'Flyer saved.');
      reset();
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  const changeSaved = async (item: ScheduledAnnouncement, remove = false) => {
    if (busy || (remove && !window.confirm('Remove this flyer from the welcome dashboard?'))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (remove) await deleteAnnouncement(item.id);
      else await updateAnnouncement(item.id, { is_active: !item.is_active });
      if (editingId === item.id) reset();
      setNotice(remove ? 'Flyer removed.' : item.is_active ? 'Flyer paused.' : 'Flyer activated.');
      await reload();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };

  return <section className="card space-y-4 p-5" aria-label="Welcome flyer settings">
    <div className="flex items-start gap-3">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brass/15 text-brass"><Image size={22} /></div>
      <div><h3 className="font-display text-lg font-semibold text-ink">Welcome Flyers</h3><p className="text-sm text-stone">Upload and schedule flyers for the welcome carousel. Each flyer automatically gets its own blurred artwork backdrop.</p></div>
    </div>
    <form ref={editorRef} onSubmit={save} className="space-y-3 scroll-mt-24">
      <label className="block text-xs font-semibold text-ink">Flyer title
        <input className="input-field mt-1 w-full" value={title} onChange={e => setTitle(e.target.value)} placeholder="Merry Christmas" maxLength={160} disabled={busy} required />
      </label>
      <label className="btn-secondary cursor-pointer text-sm w-fit">
        <Upload size={15} /> {file || imageUrl ? 'Replace flyer image' : 'Choose flyer image'}
        <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif" disabled={busy} onChange={e => { const chosen = e.target.files?.[0]; e.target.value = ''; if (chosen) { setFile(chosen); setError(''); } }} />
      </label>
      {file && <p className="text-xs text-stone break-all">{file.name}</p>}
      {preview && <div className="relative isolate overflow-hidden rounded-xl p-4" data-artwork-theme="night">
        <BlurredArtworkBackdrop artwork={preview} />
        <img src={preview} alt={title || 'Flyer preview'} className="relative mx-auto block max-h-[280px] max-w-full rounded-lg object-contain" />
      </div>}
      <div className="grid gap-3 md:grid-cols-3">
        <div><label className="block text-xs text-stone mb-1">Audience</label><AppSelect ariaLabel="Flyer audience" value={audience} onChange={setAudience} options={AUDIENCES} disabled={busy} /></div>
        <div><label htmlFor="welcome-flyer-start" className="block text-xs text-stone mb-1">Publish time ({APP_TIME_ZONE})</label><input id="welcome-flyer-start" className="input-field w-full" type="datetime-local" value={publishAt} onChange={e => setPublishAt(e.target.value)} disabled={busy} /><p className="text-xs text-stone mt-1">Leave empty to publish now.</p></div>
        <div><label htmlFor="welcome-flyer-end" className="block text-xs text-stone mb-1">End time (optional)</label><input id="welcome-flyer-end" className="input-field w-full" type="datetime-local" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} disabled={busy} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" className="accent-brass" checked={active} onChange={e => setActive(e.target.checked)} disabled={busy} /> Active flyer</label>
      {error && <p role="alert" className="text-sm text-coral">{error}</p>}
      {notice && <p role="status" className="text-sm text-moss">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary text-sm" disabled={busy || !title.trim() || (!file && !imageUrl)}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}{editingId ? 'Save changes' : !active ? 'Save paused flyer' : publishAt ? 'Schedule flyer' : 'Publish flyer'}</button>
        {editingId && <button type="button" className="btn-secondary text-sm" onClick={reset} disabled={busy}>Cancel edit</button>}
      </div>
    </form>
    <div className="space-y-2 border-t border-border pt-3">
      <h4 className="font-display text-sm font-semibold text-ink">Saved flyers</h4>
      {loading ? <Loader2 size={18} className="animate-spin text-brass" /> : saved.length === 0 ? <p className="text-sm text-stone">No flyers uploaded yet.</p> : saved.map(item => {
        const flyer = parseWelcomeFlyer(item);
        const status = !item.is_active ? 'Paused' : item.expires_at && Date.parse(item.expires_at) <= Date.now() ? 'Expired' : Date.parse(item.publish_at) > Date.now() ? 'Scheduled' : 'Published';
        return <article key={item.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-surface-2 p-3">
          {flyer && <img src={flyer.imageUrl} alt="" loading="lazy" className="h-16 w-16 object-contain rounded-md bg-surface" />}
          <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-ink break-words">{flyer?.alt || 'Invalid flyer'}</p><p className="text-xs text-stone">{status} · {AUDIENCES.find(a => a.value === item.audience)?.label || item.audience}</p><p className="text-xs text-stone">Starts {toLocalTime(item.publish_at).replace('T', ' ')}{item.expires_at ? ' · Ends ' + toLocalTime(item.expires_at).replace('T', ' ') : ''}</p></div>
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn-ghost text-xs" onClick={() => edit(item)} disabled={busy}>Edit</button>
            <button type="button" className="btn-ghost text-xs" onClick={() => void changeSaved(item)} disabled={busy}>{item.is_active ? 'Pause' : 'Activate'}</button>
            <button type="button" aria-label="Remove flyer" className="btn-ghost text-coral" onClick={() => void changeSaved(item, true)} disabled={busy}><Trash2 size={16} /></button>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
