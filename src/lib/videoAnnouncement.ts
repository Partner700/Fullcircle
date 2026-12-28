export type AnnouncementVideo = { platform: 'YouTube' | 'TikTok'; embedUrl: string; canonicalUrl: string; thumbnailUrl?: string };

// Only trusted HTTPS hosts and well-formed video IDs may become iframe sources.
export function parseAnnouncementVideo(value: string): AnnouncementVideo | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  let id = '';
  if (['youtu.be','www.youtu.be'].includes(host)) id = parts.length === 1 ? parts[0] : '';
  else if (['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
    else if (parts.length === 2 && ['shorts','live','embed'].includes(parts[0])) id = parts[1];
  }
  if (/^[A-Za-z0-9_-]{11}$/.test(id)) return {
    platform: 'YouTube', embedUrl: 'https://www.youtube-nocookie.com/embed/' + id,
    canonicalUrl: 'https://www.youtube.com/watch?v=' + id,
    thumbnailUrl: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
  };
  if (['tiktok.com','www.tiktok.com','m.tiktok.com'].includes(host)) {
    const match = url.pathname.match(/^\/@[A-Za-z0-9_.-]+\/video\/(\d{10,24})\/?$/) || url.pathname.match(/^\/player\/v1\/(\d{10,24})\/?$/);
    if (match) return { platform: 'TikTok', embedUrl: 'https://www.tiktok.com/player/v1/' + match[1], canonicalUrl: 'https://www.tiktok.com' + (url.pathname.startsWith('/@') ? url.pathname.replace(/\/$/, '') : '/player/v1/' + match[1]) };
  }
  return null;
}

// Short share URLs redirect to a full public video page. Do not embed redirects,
// HTML or arbitrary remote content; the instructor opens it and copies the final URL.
export function getTikTokShortShareUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if ((['vm.tiktok.com', 'vt.tiktok.com'].includes(host) && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) ||
        (['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'].includes(host) && /^\/t\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))) {
      return url.origin + url.pathname;
    }
  } catch { /* not a valid URL */ }
  return null;
}

