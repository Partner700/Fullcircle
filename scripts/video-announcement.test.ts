import { strict as assert } from 'node:assert';
import { parseAnnouncementVideo } from '../src/lib/videoAnnouncement.ts';

assert.equal(parseAnnouncementVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.platform,'YouTube');
assert.equal(parseAnnouncementVideo('https://youtu.be/dQw4w9WgXcQ?t=10')?.embedUrl,'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
assert.equal(parseAnnouncementVideo('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.platform,'YouTube');
assert.equal(parseAnnouncementVideo('https://www.tiktok.com/@test/video/1234567890123456789')?.platform,'TikTok');
assert.equal(parseAnnouncementVideo('https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ'),null);
assert.equal(parseAnnouncementVideo('https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ'),null);
assert.equal(parseAnnouncementVideo('javascript:alert(1)'),null);
assert.equal(parseAnnouncementVideo('https://vm.tiktok.com/abcd'),null);
console.log('Video URL validation passed');
