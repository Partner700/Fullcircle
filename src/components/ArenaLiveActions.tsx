import { Eye, Swords } from 'lucide-react';
import { requestAppNavigation } from '../lib/appNavigation';

export function ArenaLiveActions({ metadata, onRespond }: {
  metadata?: Record<string, unknown> | null;
  onRespond?: () => void;
}) {
  if (typeof metadata?.room_id !== 'string') return null;
  const respond = (intent: 'witness' | 'challenge') => {
    onRespond?.();
    requestAppNavigation('arena', { ...metadata, arena_intent: intent });
  };
  return <div className="mt-2 grid grid-cols-2 gap-2">
    <button type="button" className="btn-secondary justify-center text-xs" onClick={() => respond('witness')}><Eye size={15}/> Witness</button>
    <button type="button" className="btn-primary justify-center text-xs" onClick={() => respond('challenge')}><Swords size={15}/> Challenge</button>
  </div>;
}
