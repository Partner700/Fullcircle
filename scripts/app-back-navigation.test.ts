import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAppBackLayers, sectionBackDestination, syncAppBackHistory, isAppBackEdge, appBackSwipeDirection, isAppBackAnchor } from '../src/lib/appBackNavigation.ts';
for (const home of ['dashboard', 'overview']) {
  for (const section of ['narrative', 'reading', 'chats', 'games', 'leaderboard', 'store', 'settings', 'bible']) {
    assert.equal(sectionBackDestination(section, section, home), home);
  }
  assert.equal(sectionBackDestination('tent', 'chats', home), 'chats');
  for (const screen of ['game', 'arena', 'story']) assert.equal(sectionBackDestination(screen, 'games', home), 'games');
  assert.equal(sectionBackDestination(home, home, home), null);
}
// Simulate actual native history. Each new section appends one real entry,
// replacing its immediate predecessor with the proper parent, not the old tab.
let index = 0;
const entries: {state: any; url: string}[] = [{state: {legacy: true}, url: '/app'}];
const history = {
  get state() { return entries[index].state; },
  replaceState(state: any, _title: string, url?: string | URL | null) { entries[index] = { state, url: String(url) }; },
  pushState(state: any, _title: string, url?: string | URL | null) { entries.splice(index + 1); entries.push({state, url: String(url)}); index++; },
};
const home='dashboard', doc='document-one';
const urlFor=(tab:string,anchor=false)=>'/app#fc-tab='+tab+(anchor?'&fc-back-anchor=1':'');
const show=(active:string, nav=active, rearm=false, documentId=doc)=>syncAppBackHistory(history,active,home,urlFor,rearm,sectionBackDestination(active,nav,home)||home,documentId);
show(home);
assert.equal(entries.length,2);
assert.notEqual(entries[index-1].url,entries[index].url,'Home anchor must have a distinct URL');
assert.equal(isAppBackAnchor(entries[index-1].url.split('#')[1]),true);
show(home); assert.equal(entries.length,2);
show('narrative'); show('chats'); show('tent','chats');
assert.equal(entries.length,5);
assert.equal(entries[index-1].state.fullCircleTab,'chats');
assert.equal(history.state.fullCircleTab,'tent');
const layers=createAppBackLayers(),calls:string[]=[];
let active='tent',nav='chats';
const back=()=>{
  index--;
  const destination=layers.back()?null:sectionBackDestination(active,nav,home);
  if(destination){active=destination;nav=destination;}
  show(active,nav,true);
};
const removeMemberPanel=layers.register(20,()=>calls.push('tent chat'));
const removePrivate=layers.register(30,()=>calls.push('member panel'));
back();assert.deepEqual(calls,['member panel']);removePrivate();
back();assert.deepEqual(calls,['member panel','tent chat']);removeMemberPanel();
back();assert.equal(active,'chats');
const removeConversation=layers.register(30,()=>calls.push('chat list'));
back();assert.equal(active,'chats');assert.equal(calls.at(-1),'chat list');removeConversation();
back();assert.equal(active,home);
const count=entries.length;
for(let i=0;i<4;i++){back();assert.equal(active,home);assert.equal(entries.length,count);}
show('narrative');show('chats');assert.equal(entries[index-1].state.fullCircleTab,home);
const beforeReload=entries.length;
show('chats','chats',false,'document-after-reload');
assert.equal(entries.length,beforeReload+1,'A restored history marker is not a fresh-document guard');
assert.equal(entries[index-1].state.fullCircleTab,home);
assert.equal(history.state.fullCircleTab,'chats');
const read = (path: string) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
assert.match(read('src/components/AppShell.tsx'), /else if \(backLayers\.back\(\)\)/);
assert.match(read('src/components/AppShell.tsx'), /rearm\(destination \|\| route\.activeKey/);
assert.match(read('src/components/AppShell.tsx'), /addEventListener\('hashchange', handleAnchorHash\)/);
assert.match(read('src/components/AppShell.tsx'), /style\.overscrollBehaviorX = 'none'/);
assert.match(read('src/components/TentMessenger.tsx'), /useAppBackLayer\(true, onClose, 30\)/);
assert.match(read('src/components/TentMessenger.tsx'), /useAppBackLayer\(panel !== 'chat' \|\| !embedded, backToGroup, 20\)/);
assert.match(read('src/components/ChatsScreen.tsx'), /useAppBackLayer\(!selected/);
assert.doesNotMatch(read('src/components/ChatsScreen.tsx'), /setSearchQuery\(''\);setSelected\(c\)/);
console.log('Section back hierarchy, nested chat layers, search return and Home guard passed.');

assert.equal(isAppBackEdge(1, 400), true);
assert.equal(isAppBackEdge(399, 400), true);
assert.equal(isAppBackEdge(80, 400), false);
assert.equal(appBackSwipeDirection(5, 220, 100, 230, 400), true);
assert.equal(appBackSwipeDirection(395, 220, 290, 230, 400), true);
assert.equal(appBackSwipeDirection(5, 220, 100, 350, 400), false);
assert.equal(appBackSwipeDirection(40, 220, 140, 230, 400), false);
assert.equal(appBackSwipeDirection(395, 220, 420, 230, 400), false);
assert.match(read('src/components/AppShell.tsx'), /homeKey = 'dashboard'/);
assert.match(read('src/screens/sentry/SentryApp.tsx'), /homeKey="overview"/);
assert.match(read('src/screens/cadet/BibleReader.tsx'), /if \(isAppBackEdge\(touch.clientX, window.innerWidth\)\) return;/);
console.log('App edge swipe thresholds and explicit dashboard Home passed.');

assert.match(read('src/components/AppShell.tsx'), /activatedHomeGuard \|\| !event.isTrusted/);
assert.match(read('src/components/AppShell.tsx'), /addEventListener\('pointerup', activateHomeGuard, true\)/);
