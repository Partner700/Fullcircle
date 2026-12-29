const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const dataModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
(async () => {
  const storageCode = stripTypeScriptTypes(fs.readFileSync('src/lib/safeStorage.ts','utf8'));
  const code = stripTypeScriptTypes(fs.readFileSync('src/lib/scriptureNavigation.ts','utf8')).replace("'./safeStorage'", JSON.stringify(dataModule(storageCode)));
  const nav = await import(dataModule(code));
  const session = new Map();
  global.window = {
    sessionStorage: { getItem:k=>session.get(k)??null, setItem:(k,v)=>session.set(k,v), removeItem:k=>session.delete(k) },
    location:{pathname:'/',search:'',hash:'#fc-tab=chats&fc-insight=old'},
    history:{state:null,replaceState:(_s,_t,url)=>{window.location.hash=url.includes('#')?'#'+url.split('#')[1]:'';}},
    dispatchEvent:()=>true
  };
  const original = {narrative_id:'older-day',verse_reference:'John 7:20',insight_id:'specific-insight',comment_id:'specific-reply',notification_id:'note'};
  const target = nav.scriptureTargetFromMetadata(original);
  assert.equal(target.narrativeId,'older-day');
  assert.equal(target.insightId,'specific-insight');
  assert.equal(target.commentId,'specific-reply');
  nav.storeScriptureTarget(target);
  assert.equal(nav.readScriptureTarget().insightId,'specific-insight');
  assert.equal(nav.readScriptureTarget().notificationId,'note');
  window.location.hash='';
  assert.equal(nav.readScriptureTarget().narrativeId,'older-day');
  assert.equal(nav.readScriptureTarget().commentId,'specific-reply');
  nav.storeScriptureTarget(nav.scriptureTargetFromMetadata({narrative_id:'another-day', insight_id:'another-insight'}));
  assert.equal(nav.readScriptureTarget().insightId,'another-insight');
  assert.equal(nav.readScriptureTarget().commentId,undefined);
  nav.clearScriptureTarget();
  assert.equal(nav.readScriptureTarget(),null);
  const reader = fs.readFileSync('src/screens/cadet/CadetNarrative.tsx','utf8');
  assert.match(reader,/setOpenInsightReplies\(targetedInsight\.id\)/);
  assert.match(reader,/if \(navigationTarget\.insightId && !targetedInsight\) return/);
  assert.match(reader,/reading-comment-\$\{focusedDiscussion\.commentId\}/);
  assert.match(reader,/\(reply \|\| insight\)\.scrollIntoView/);
  assert.match(reader,/markNotificationRead\(navigationTarget\.notificationId\)/);
  console.log('Scripture discussion deep-link, session restore, stale target replacement and exact reply navigation passed.');
})().catch(error => {console.error(error);process.exitCode=1;});
