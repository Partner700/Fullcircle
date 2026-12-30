import { safeStorageGet, safeStorageSet, safeStorageRemove } from './safeStorage.ts';

// Remember only the authenticated email identifiers, scoped to this app session.
// Passwords, access tokens, refresh tokens, and profile data are never stored here.
const KEY = 'full-circle-account-switch-emails';
export function normalizedAccountEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string')
    .map(item => item.trim().toLowerCase())
    .filter(item => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item)))].slice(0, 6);
}
export function recentAccountEmails(): string[] {
  try { return normalizedAccountEmails(JSON.parse(safeStorageGet('session', KEY) || '[]')); }
  catch { return []; }
}
export function rememberAccountEmail(email: string | null | undefined) {
  const next = normalizedAccountEmails([email, ...recentAccountEmails()]);
  safeStorageSet('session', KEY, JSON.stringify(next));
  return next;
}
export function forgetAccountEmail(email: string) {
  const next = recentAccountEmails().filter(item => item !== email);
  safeStorageSet('session', KEY, JSON.stringify(next));
  return next;
}
export function clearRecentAccountEmails() { safeStorageRemove('session', KEY); }
