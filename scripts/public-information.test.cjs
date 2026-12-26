const assert = require('node:assert/strict');
const fs = require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
const pages=['about.html','privacy.html','terms.html'];
for(const page of pages){const html=read('public/'+page);assert.match(html,/<main\b/);assert.match(html,/tnsorganization@gmail\.com/);for(const link of pages)assert.ok(html.includes('href="./'+link+'"'));assert.doesNotMatch(html,/<script\b/);}
const about=read('public/about.html');assert.match(about,/Google account information/);assert.match(about,/href="\.\/privacy\.html"/);
const privacy=read('public/privacy.html');assert.match(privacy,/Google sign-in/);assert.match(privacy,/Delete Account/);assert.match(privacy,/Supabase/);
for(const path of ['src/screens/AuthScreen.tsx','src/screens/cadet/CadetSettings.tsx','src/components/SettingsScreen.tsx']) for(const link of pages) assert.ok(read(path).includes('href="./'+link+'"'));
const worker=read('public/fc-worker.js');assert.equal(worker,read('public/sw.js'));assert.match(worker,/publicPages = \['about\.html', 'privacy\.html', 'terms\.html'\]/);assert.match(worker,/publicPages\.some\(page => url\.pathname === new URL\(page, self\.registration\.scope\)\.pathname\)\) return;[\s\S]*?event\.respondWith\(networkFirstNavigation/);
const release=read('index.html').match(/name="full-circle-release" content="(\d+)"/)[1];assert.ok(worker.includes('full-circle-target-v'+release));
console.log('Public Full Circle homepage, policy links and service-worker bypass checks passed.');
