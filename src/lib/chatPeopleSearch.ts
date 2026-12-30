/** Search only the public identities already returned by the authenticated directory. */
function normalizeName(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}
export function searchChatPeople<T extends { user_id: string; display_name: string }>(
  people: readonly T[], query: string, viewerId: string, limit = 30,
): T[] {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (!words.length || !viewerId || limit <= 0) return [];
  const seen = new Set<string>();
  const results: T[] = [];
  for (const person of people) {
    if (!person.user_id || person.user_id === viewerId || seen.has(person.user_id)) continue;
    const name = normalizeName(person.display_name || '');
    if (!words.every(word => name.includes(word))) continue;
    seen.add(person.user_id);
    results.push(person);
    if (results.length >= limit) break;
  }
  return results;
}
