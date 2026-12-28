import type { ScheduledAnnouncement } from './types';

type FlyerRecord = Pick<ScheduledAnnouncement, 'announcement_type' | 'content'>;

// A tagged general announcement works with the existing production schema.
// The same prefix is used by the dedicated flyer query, avoiding a new table or column.
export const WELCOME_FLYER_CONTENT_PATTERN = '{"kind":"welcome-flyer",%';
const WELCOME_FLYER_PREFIX = '{"kind":"welcome-flyer",';

export function serializeWelcomeFlyer(title: string, imageUrl: string): string {
  return JSON.stringify({ kind: 'welcome-flyer', title: title.trim(), imageUrl });
}

export function isWelcomeFlyerAnnouncement(item: FlyerRecord): boolean {
  return item.announcement_type === 'general' && item.content.startsWith(WELCOME_FLYER_PREFIX);
}

export function parseWelcomeFlyer(item: FlyerRecord): { imageUrl: string; alt: string } | null {
  if (!isWelcomeFlyerAnnouncement(item)) return null;
  try {
    const content = JSON.parse(item.content);
    if (typeof content.imageUrl !== 'string' || typeof content.title !== 'string') return null;
    const url = new URL(content.imageUrl);
    // Flyers are uploaded into the existing instructor-managed public asset folder.
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^\/storage\/v1\/object\/public\/avatars\/panel-images\/[a-zA-Z0-9_-]+\/welcome-flyer-[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|avif)$/i.test(url.pathname)) return null;
    return { imageUrl: url.href, alt: content.title.trim() || 'Welcome flyer' };
  } catch {
    return null;
  }
}
