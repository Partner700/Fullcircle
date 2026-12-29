import { safeJsonStorageGet, safeStorageRemove, safeStorageSet } from './safeStorage';

const SCRIPTURE_TARGET_KEY = 'full-circle-scripture-target';

export type ScriptureNavigationTarget = {
  narrativeId?: string;
  verseReference?: string;
  insightId?: string;
  commentId?: string;
  notificationId?: string;
  narrativeDate?: string;
};

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function scriptureTargetFromMetadata(metadata: Record<string, unknown> | null | undefined): ScriptureNavigationTarget | null {
  const target = {
    narrativeId: clean(metadata?.narrative_id ?? metadata?.narrativeId),
    verseReference: clean(metadata?.verse_reference ?? metadata?.verseReference),
    insightId: clean(metadata?.insight_id ?? metadata?.insightId),
    commentId: clean(metadata?.comment_id ?? metadata?.commentId),
    notificationId: clean(metadata?.notification_id ?? metadata?.notificationId),
    narrativeDate: clean(metadata?.narrative_date ?? metadata?.narrativeDate),
  };
  return target.narrativeId || target.verseReference || target.insightId || target.commentId || target.narrativeDate ? target : null;
}

export function scriptureTargetUrl(actionKey: string | null | undefined, metadata?: Record<string, unknown> | null) {
  const params = new URLSearchParams();
  if (actionKey) params.set('fc-tab', actionKey);
  if (actionKey==='arena' && typeof metadata?.room_id==='string') { params.set('fc-room',metadata.room_id);params.set('fc-intent',metadata.arena_intent==='challenge'?'challenge':'witness'); }
  const target = scriptureTargetFromMetadata(metadata);
  if (target?.narrativeId) params.set('fc-narrative', target.narrativeId);
  if (target?.verseReference) params.set('fc-verse', target.verseReference);
  if (target?.insightId) params.set('fc-insight', target.insightId);
  if (target?.commentId) params.set('fc-comment', target.commentId);
  if (target?.narrativeDate) params.set('fc-date', target.narrativeDate);
  const base = import.meta.env.BASE_URL;
  return params.size ? `${base}#${params.toString()}` : base;
}

export function storeScriptureTarget(target: ScriptureNavigationTarget | null) {
  if (typeof window === 'undefined' || !target) return;
  safeStorageSet('session', SCRIPTURE_TARGET_KEY, JSON.stringify(target));
  // Replace old deep-link fields, so a second reply cannot inherit the first reply's verse.
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  for (const [key, value] of [['fc-narrative',target.narrativeId],['fc-verse',target.verseReference],['fc-insight',target.insightId],['fc-comment',target.commentId],['fc-date',target.narrativeDate],['fc-note',target.notificationId]] as const) {
    if (value) hash.set(key, value); else hash.delete(key);
  }
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${hash.toString()}`);
  window.dispatchEvent(new CustomEvent<ScriptureNavigationTarget>('full-circle-open-scripture', { detail: target }));
}

export function readScriptureTarget(): ScriptureNavigationTarget | null {
  if (typeof window === 'undefined') return null;
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const hashTarget: ScriptureNavigationTarget = {
    narrativeId: clean(hash.get('fc-narrative')),
    verseReference: clean(hash.get('fc-verse')),
    insightId: clean(hash.get('fc-insight')),
    commentId: clean(hash.get('fc-comment')),
    narrativeDate: clean(hash.get('fc-date')),
    notificationId: clean(hash.get('fc-note')),
  };
  if (hashTarget.narrativeId || hashTarget.verseReference || hashTarget.insightId || hashTarget.commentId || hashTarget.narrativeDate) return hashTarget;
  return scriptureTargetFromMetadata(safeJsonStorageGet<Record<string, unknown> | null>('session', SCRIPTURE_TARGET_KEY, null));
}

export function clearScriptureTarget() {
  if (typeof window === 'undefined') return;
  safeStorageRemove('session', SCRIPTURE_TARGET_KEY);
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  params.delete('fc-narrative');
  params.delete('fc-verse');
  params.delete('fc-insight');
  params.delete('fc-comment');
  params.delete('fc-date');
  params.delete('fc-note');
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${params.size ? `#${params.toString()}` : ''}`);
}
