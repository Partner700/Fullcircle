const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

async function verifyImageCache(path) {
  let network = 0;
  const entries = new Map();
  const cache = {
    match: async key => entries.get(String(key))?.clone(),
    put: async (key, value) => { entries.set(String(key), value.clone()); },
    keys: async () => [...entries.keys()],
    delete: async key => entries.delete(String(key)),
  };
  const context = vm.createContext({
    self: { addEventListener() {}, registration: { scope: 'https://fullcircle.example/' }, location: { origin: 'https://fullcircle.example' } },
    caches: { open: async () => cache },
    fetch: async () => { network++; return new Response('image contents', { headers: { 'content-type': 'image/webp' } }); },
    URL, Response, Headers, Request, Date, setTimeout, clearTimeout, console,
  });
  vm.runInContext(readFileSync(path, 'utf8'), context);
  const url = 'https://ovusyeqbmtvfcrlflrbf.supabase.co/storage/v1/object/public/avatars/demo/avatar-1790616745944-fc-opt-v1-eec3f95e6721.webp';
  const request = { url, method:'GET', destination:'image', headers:new Headers() };
  context.request = request;
  assert.equal(vm.runInContext('isCacheablePublicImage(request,new URL(request.url))', context), true);
  context.other = { ...request, url: url.replace('/public/', '/authenticated/') };
  assert.equal(vm.runInContext('isCacheablePublicImage(other,new URL(other.url))', context), false);
  context.other = { ...request, headers: new Headers({ authorization:'test' }) };
  assert.equal(vm.runInContext('isCacheablePublicImage(other,new URL(other.url))', context), false);
  context.other = { ...request, url: url+'?fc-image-retry=1' };
  assert.equal(vm.runInContext('isCacheablePublicImage(other,new URL(other.url))', context), false);
  const [a,b] = await Promise.all([vm.runInContext('cacheFirstPublicImage(request)', context),vm.runInContext('cacheFirstPublicImage(request)', context)]);
  assert.equal(await a.text(), 'image contents');
  assert.equal(await b.text(), 'image contents');
  assert.equal(network, 1);
  assert.equal(await (await vm.runInContext('cacheFirstPublicImage(request)', context)).text(), 'image contents');
  assert.equal(network, 1);
}
(async()=>{
  await verifyImageCache('public/fc-worker.js');
  await verifyImageCache('public/sw.js');
  const quote=readFileSync('src/components/QuoteReactions.tsx','utf8');
  assert.match(quote,/!commentsPanelOpen && state\?\.comments\?\.count === 0/);
  const queries=readFileSync('src/lib/queries.ts','utf8');
  assert.match(queries,/quoteCommentReads = createReadCache[^\n]+120_000/);
  assert.match(queries,/quoteCommentReads\.clear\(\)/);
  const transport=readFileSync('src/lib/supabase.ts','utf8');
  assert.match(transport,/requestMethod\(input,init\)!=='GET'/);
  assert.match(transport,/pendingReads\.get\(key\)/);
  const arena=readFileSync('src/screens/cadet/CadetArena.tsx','utf8');
  assert.match(arena,/fullCircleArenaLive = 'true'/);
  assert.match(arena,/full-circle-arena-idle/);
  console.log('Egress optimization: public image cache, quote guard, read coalescing and arena idle guards verified');
})().catch(e=>{console.error(e);process.exitCode=1});