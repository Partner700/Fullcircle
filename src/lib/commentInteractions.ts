export type SelectedMention = { user_id: string; display_name: string };
export const hasMention = (text: string) => /(^|[^\p{L}\p{N}_])@[\p{L}\p{N}_]/u.test(text);
export function selectedMentionIds(body: string, selected: SelectedMention[]): string[] {
  return [...new Set(selected.filter(item => body.toLocaleLowerCase().includes('@'+item.display_name.toLocaleLowerCase())).map(item=>item.user_id))];
}
export function newestComments<T extends { created_at: string; id: string }>(comments: T[]): T[] {
  return [...comments].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id));
}
export const SUBSCRIPTION_REQUIRED_EVENT = 'full-circle-subscription-required';
export function isSubscriptionRequired(message: string): boolean { return /SUBSCRIPTION_REQUIRED|requires a subscription|subscription or free trial has expired|subscription required/i.test(message) && !/TOURNAMENT_ENTRY_REQUIRED/i.test(message); }
