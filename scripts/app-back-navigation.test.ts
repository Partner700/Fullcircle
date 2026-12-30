import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAppBackLayers, sectionBackDestination, syncAppBackHistory, isAppBackEdge, appBackSwipeDirection } from '../src/lib/appBackNavigation.ts';
for (const home of ['dashboard', 'overview']) {
  for (const section of ['narrative', 'reading', 'chats', 'games', 'leaderboard', 'store', 'settings', 'bible']) {
    assert.equal(sectionBackDestination(section, section, home), home);
  }
  assert.equal(sectionBackDestination('tent', 'chats', home), 'chats');
  for (const screen of ['game', 'arena', 'story']) assert.equal(sectionBackDestination(screen, 'games', home), 'games');
  assert.equal(sectionBackDestination(home, home, home), null);
}
// Simulate the actual browser History API, including pop followed by re-arm.
// Sequential section switches do not change the number of app entries.
let index = 0;
const entries: {state: any; url: string}[] = [{state: {legacy: true}, url: '/app'}];
const history = {
  get state() { return entries[index].state; },
  replaceState(state: any, _title: string, url?: string | URL | null) { entries[index] = { state, url: String(url) }; },
  pushState(state: any, _title: string, url?: string | URL | null) { entries.splice(index + 1); entries.push({state, url: String(url)}); index++; },
};
const urlFor = (tab: string) => '/app#fc-tab=' + tab;
for (const screen of ['dashboard', 'narrative', 'chats', 'tent']) syncAppBackHistory(history, screen, 'dashboard', urlFor);
assert.equal(entries.length, 2);
assert.equal(history.state.fullCircleTab, 'tent');
const layers = createAppBackLayers();
const calls: string[] = [];
const back = (active: string, nav: string) => {
  index--; // browser pop from guard
  syncAppBackHistory(history, active, 'dashboard', urlFor, true);
  if (!layers.back()) {
    const dest = sectionBackDestination(active, nav, 'dashboard');
    if (dest) syncAppBackHistory(history, dest, 'dashboard', urlFor);
  }
  assert.equal(index, 1);
  assert.equal(entries.length, 2);
};
const removeMemberPanel = layers.register(20, () => calls.push('tent chat'));
const removePrivate = layers.register(30, () => calls.push('member panel'));
back('tent', 'chats');
assert.deepEqual(calls, ['member panel']);
removePrivate();
back('tent', 'chats');
assert.deepEqual(calls, ['member panel', 'tent chat']);
removeMemberPanel();
back('tent', 'chats'); assert.equal(history.state.fullCircleTab, 'chats');
const removeConversation = layers.register(30, () => calls.push('chat list'));
back('chats', 'chats'); assert.equal(history.state.fullCircleTab, 'chats');
assert.equal(calls.at(-1), 'chat list');
removeConversation();
back('chats', 'chats'); assert.equal(history.state.fullCircleTab, 'dashboard');
for (let i = 0; i < 4; i++) { back('dashboard', 'dashboard'); assert.equal(history.state.fullCircleTab, 'dashboard'); }
const read = (path: string) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
assert.match(read('src/components/AppShell.tsx'), /if \(backLayers\.back\(\)\) return;/);
assert.match(read('src/components/AppShell.tsx'), /syncAppBackHistory\(window\.history, route\.activeKey, route\.homeKey, tabUrl, true\)/);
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
