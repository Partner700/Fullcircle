import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

export function EmailCommunicationSettings() {
  const { profile } = useAuth();
  const french = profile?.language_code?.toLowerCase().startsWith('fr');
  const [prefs, setPrefs] = useState({ reward_emails: false, community_emails: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    if (!profile?.id) return;
    setLoading(true);
    setError('');
    supabase.from('email_communication_preferences').select('reward_emails,community_emails').eq('user_id', profile.id).maybeSingle().then(({ data, error }) => {
      if (!live) return;
      if (error) setError(french ? 'Préférences indisponibles.' : 'Preferences unavailable.');
      else setPrefs(data || {reward_emails:false,community_emails:false});
      setLoading(false);
    });
    return () => { live = false; };
  }, [profile?.id, french]);
  async function change(key: 'reward_emails' | 'community_emails', value: boolean) {
    if (!profile?.id || saving || loading) return;
    setSaving(true);
    setError('');
    const next = {...prefs, [key]:value};
    try {
      const {error} = await supabase.from('email_communication_preferences').upsert({user_id:profile.id,...next},{onConflict:'user_id'});
      if (error) throw error;
      setPrefs(next);
      if (next.reward_emails || next.community_emails) {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (timezone) void supabase.rpc('record_email_activity',{p_timezone:timezone}).then(() => {}, () => {});
      }
    } catch {
      setError(french ? 'Échec de l’enregistrement.' : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  }
  return <section className="card p-5 space-y-4" aria-busy={loading || saving}>
    <h3 className="font-display text-xl text-peri">{french ? 'Préférences e-mail' : 'Email preferences'}</h3>
    <label className="flex items-center gap-3 text-peri"><input type="checkbox" checked={prefs.reward_emails} disabled={loading || saving} onChange={e => void change('reward_emails',e.target.checked)} /><span>{french ? 'Distinctions et bonus personnels' : 'Personal awards and bonuses'}</span></label>
    <label className="flex items-center gap-3 text-peri"><input type="checkbox" checked={prefs.community_emails} disabled={loading || saving} onChange={e => void change('community_emails',e.target.checked)} /><span>{french ? 'Actualités, événements et rappels Full Circle' : 'Full Circle news, events and reminders'}</span></label>
    {error && <p role="alert" className="text-coral text-sm">{error}</p>}
  </section>;
}
