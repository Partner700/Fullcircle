import { strict as assert } from 'node:assert';
import { parseAnnouncementVideo, getTikTokShortShareUrl } from '../src/lib/videoAnnouncement.ts';

assert.equal(parseAnnouncementVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.platform,'YouTube');
assert.equal(parseAnnouncementVideo('https://youtu.be/dQw4w9WgXcQ?t=10')?.embedUrl,'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
assert.equal(parseAnnouncementVideo('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.platform,'YouTube');
assert.equal(parseAnnouncementVideo('https://www.tiktok.com/@test/video/1234567890123456789')?.platform,'TikTok');
assert.equal(parseAnnouncementVideo('https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ'),null);
assert.equal(parseAnnouncementVideo('https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ'),null);
assert.equal(parseAnnouncementVideo('javascript:alert(1)'),null);
assert.equal(parseAnnouncementVideo('https://vm.tiktok.com/abcd'),null);
console.log('Video URL validation passed');

assert.equal(parseAnnouncementVideo('https://www.tiktok.com/@test/video/1234567890123456789?is_from_webapp=1')?.canonicalUrl,'https://www.tiktok.com/@test/video/1234567890123456789');
assert.equal(parseAnnouncementVideo('https://www.tiktok.com/@test/video/1234567890123456789')?.embedUrl,'https://www.tiktok.com/player/v1/1234567890123456789');
assert.equal(getTikTokShortShareUrl('https://vm.tiktok.com/Zabc12/'),'https://vm.tiktok.com/Zabc12/');
assert.equal(getTikTokShortShareUrl('https://www.tiktok.com/t/Zabc12/?foo=bar'),'https://www.tiktok.com/t/Zabc12/');
assert.equal(getTikTokShortShareUrl('https://vm.tiktok.com.evil.example/Zabc12/'),null);
assert.equal(getTikTokShortShareUrl('https://vm.tiktok.com@evil.example/Zabc12/'),null);
assert.equal(getTikTokShortShareUrl('https://vm.tiktok.com:1234/Zabc12/'),null);
assert.equal(parseAnnouncementVideo('https://www.tiktok.com.evil.example/@test/video/1234567890123456789'),null);


for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ','https://youtu.be/dQw4w9WgXcQ','https://www.youtube.com/shorts/dQw4w9WgXcQ','https://www.youtube.com/live/dQw4w9WgXcQ']) {
  assert.equal(parseAnnouncementVideo(url)?.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
}
assert.equal(parseAnnouncementVideo('https://www.tiktok.com/@test/video/1234567890123456789')?.thumbnailUrl,undefined);


import { isWelcomeFlyerAnnouncement, parseWelcomeFlyer, serializeWelcomeFlyer } from '../src/lib/welcomeFlyers.ts';
const imageUrl = 'https://example.supabase.co/storage/v1/object/public/avatars/panel-images/aa-bb/welcome-flyer-123-xyz.webp';
const flyer = { announcement_type: 'general', content: serializeWelcomeFlyer('Future flyer', imageUrl) };
assert.deepEqual(parseWelcomeFlyer(flyer), { alt: 'Future flyer', imageUrl });
assert.equal(isWelcomeFlyerAnnouncement({ announcement_type: 'general', content: 'Normal text' }), false);
assert.equal(parseWelcomeFlyer({ ...flyer, content: serializeWelcomeFlyer('bad', 'javascript:alert(1)') }), null);
assert.equal(parseWelcomeFlyer({ ...flyer, announcement_type: 'video' }), null);
assert.equal(parseWelcomeFlyer({ ...flyer, content: serializeWelcomeFlyer('bad', 'https://example.com/other.webp') }), null);
console.log('Welcome flyer validation passed');
