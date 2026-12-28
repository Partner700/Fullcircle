const assert = require('node:assert/strict');
const fs = require('node:fs');
const instructor = fs.readFileSync('src/screens/instructor/InstructorApp.tsx','utf8');
const manager = fs.readFileSync('src/components/VideoAnnouncementManager.tsx','utf8');
const player = fs.readFileSync('src/components/ResidentVideoWidget.tsx','utf8');
const queries = fs.readFileSync('src/lib/queries.ts','utf8');
assert.match(instructor,/<VideoAnnouncementManager announcements=/);
assert.ok(instructor.indexOf('<VideoAnnouncementManager announcements=') < instructor.indexOf('<FcxExperienceManager onEditArtwork='), 'dedicated video settings must be at the top of announcements');
assert.match(manager,/aria-label="Video widget settings"/);
assert.match(manager,/TikTok or YouTube video link/);
assert.match(manager,/parseAnnouncementVideo\(url\)/);
assert.match(manager,/getTikTokShortShareUrl\(url\)/);
assert.match(manager,/announcement_type: 'video'/);
assert.match(manager,/content: video.canonicalUrl/);
assert.match(manager,/createAnnouncement\(payload\)/);
assert.match(manager,/updateAnnouncement\(editingId, payload\)/);
assert.match(manager,/expires_at: end/);
assert.match(manager,/<AnnouncementVideoPlayer/);
assert.match(player,/playing \? <iframe src=\{video.embedUrl \+ '\?autoplay=1'\}/);
assert.match(player,/href=\{video.canonicalUrl\}/);
assert.match(queries,/baseQuery\(\)\.eq\('announcement_type', 'video'\)\.limit\(100\)/);
assert.match(queries,/\.eq\('announcement_type','video'\)\.lte\('publish_at',now\)/);
assert.match(instructor,/announcement.announcement_type !== 'video'/);
assert.match(fs.readFileSync('src/screens/cadet/CadetDashboard.tsx','utf8'),/<ResidentVideoWidget announcements=\{announcements\}/);
assert.match(fs.readFileSync('src/screens/sentry/SentryApp.tsx','utf8'),/<ResidentVideoWidget announcements=\{announcements\}/);
assert.match(player, /<img src=\{video.thumbnailUrl\}/);
assert.match(player, /function getAnnouncementVideos/);
for (const path of ['src/screens/cadet/CadetDashboard.tsx', 'src/screens/sentry/SentryApp.tsx']) {
  assert.match(fs.readFileSync(path,'utf8'), /getAnnouncementVideos\(announcements\)\.map/);
}
const dashboard = fs.readFileSync('src/screens/cadet/CadetDashboard.tsx','utf8');
assert.match(dashboard, /slide.kind === 'video' &&/);
assert.match(dashboard, /playing=\{isDisplayedSlide && dialogSlideKey === slideKey\}/);
assert.match(dashboard, /onPlayingChange=\{\(playing\) => handleDialogChange\(slideKey, playing\)\}/);
assert.match(player, /function VideoArtworkBackdrop/);
assert.match(player, /filter: 'blur\(40px\)'/);
assert.match(player, /<VideoArtworkBackdrop video=\{video\}/);
assert.match(dashboard, /<VideoArtworkBackdrop video=\{slide.video\}/);
for (const path of ['src/screens/cadet/CadetDashboard.tsx', 'src/screens/sentry/SentryApp.tsx']) {
  const source = fs.readFileSync(path,'utf8');
  const widget = source.indexOf('<ResidentVideoWidget announcements=');
  const reading = source.indexOf(path.includes('/cadet/') ? 'title="Today\'s Reading"' : '<p className="eyebrow">Today\'s Reading</p>');
  assert.ok(reading >= 0 && widget > reading, 'Today\'s Reading must precede the video panel');
}
assert.match(player, /function BlurredArtworkBackdrop/);
assert.match(player, /<BlurredArtworkBackdrop artwork=\{video.thumbnailUrl\}/);
assert.match(dashboard, /createWelcomeFlyerSlide\('christmas-2026-flyer', src,/);
assert.match(dashboard, /function createWelcomeFlyerSlide[\s\S]*?blurredArtwork: src,/);
assert.match(dashboard, /<BlurredArtworkBackdrop artwork=\{slide.blurredArtwork\}/);
assert.match(dashboard, /<img src=\{src\} alt=\{alt\}/);
const flyerManager = fs.readFileSync('src/components/WelcomeFlyerManager.tsx','utf8');
assert.match(instructor, /<WelcomeFlyerManager announcements=/);
assert.match(flyerManager, /content: serializeWelcomeFlyer\(title, url\)/);
assert.match(flyerManager, /<BlurredArtworkBackdrop artwork=\{preview\}/);
assert.match(queries,/\.like\('content', WELCOME_FLYER_CONTENT_PATTERN\)/);
for (const path of ['src/screens/cadet/CadetDashboard.tsx', 'src/screens/sentry/SentryApp.tsx']) {
  const source = fs.readFileSync(path,'utf8');
  assert.match(source, /\.\.\.welcomeFlyerSlides\(announcements\)/);
  assert.match(source, /!isWelcomeFlyerAnnouncement\(announcement\)/);
}
console.log('Video widget editor, scheduling, embed and dashboard regression checks passed.');



