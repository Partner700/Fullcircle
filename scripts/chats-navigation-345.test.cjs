const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p,'utf8');
for(const path of ['src/screens/cadet/CadetApp.tsx','src/screens/sentry/SentryApp.tsx']){
  const s=read(path), nav=s.slice(s.indexOf('const QUICK_NAV'),s.indexOf('function getInitial'));
  assert.deepEqual([...nav.matchAll(/label:'([^']+)'/g)].map(m=>m[1]),['Home','Reading','Games','Chats','Boards']);
  assert.match(s,/bottomNavItems=\{QUICK_NAV\}/);
  assert.match(s,/<ChatsScreen/);
  assert.match(s,/initialRoomId=\{arenaTarget\?\.roomId\}/);
}
assert.match(read('src/components/AppShell.tsx'),/grid-cols-5/);
assert.match(read('src/screens/cadet/CadetTent.tsx'),/onClose=\{onBack/);
assert.match(read('src/components/TentMessenger.tsx'),/if \(embedded\) return panel/);
const inbox=read('src/components/ChatsScreen.tsx');
for(const tab of ['Chats','Requests','Replies']) assert.ok(inbox.includes("'"+tab+"'"));
assert.match(inbox,/review_tent_group_action/);
assert.match(inbox,/scripture_insight_comments/);
assert.match(inbox,/is_question/);
assert.match(inbox,/storeScriptureTarget/);
const actions=read('src/components/ArenaLiveActions.tsx');
assert.match(actions,/respond\('witness'\)/);
assert.match(actions,/respond\('challenge'\)/);
assert.match(actions,/arena_intent: intent/);
assert.match(read('src/screens/cadet/CadetArena.tsx'),/Challenge a player/);
for(const worker of ['public/fc-worker.js','public/sw.js']){
 const s=read(worker);assert.match(s,/action:"witness",title:"Witness"/);assert.match(s,/action:"challenge",title:"Challenge"/);
 assert.match(s,/params\.set\("fc-intent",event.action\)/);
}
console.log('Quick navigation, chat inbox, tent page, replies and Arena notification actions passed.');
