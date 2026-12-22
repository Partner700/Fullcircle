// This Christmas decoration is for the 2026 season only. Cameroon is UTC+1.
export const CHRISTMAS_START = Date.parse('2026-11-30T23:00:00Z');
export const CHRISTMAS_END = Date.parse('2027-01-03T23:00:00Z');
export function christmasBranding(now = Date.now()) {
  return now >= CHRISTMAS_START && now < CHRISTMAS_END;
}
export function seasonalIconPath(path: string, now = Date.now()) {
  return christmasBranding(now) ? path.replace(/^icons\//, 'icons/christmas-') : path;
}
