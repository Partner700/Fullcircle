const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const workerSource=fs.readFileSync(path.resolve(__dirname,'../public/fc-worker.js'),'utf8');
const primary='https://fullcircle.partnertai.com/';
const mirror='https://tnsorganization.github.io/Full-Circle/';
const backup=workerSource.match(/const IMMUTABLE_RELEASE_BASE = '([^']+)'/)?.[1];
const backupShell=workerSource.match(/const IMMUTABLE_RELEASE_SHELL = '([^']+)'/)?.[1];
const files=new Map();
const caches={keys:async()=>[...files.keys()],delete:async n=>files.delete(n),open:async n=>{
 if(!files.has(n))files.set(n,new Map());const cache=files.get(n);
 return {match:async key=>cache.get(typeof key==='string'?key:key.url)?.clone(),put:async(key,value)=>cache.set(typeof key==='string'?key:key.url,value.clone())};
}};
const target=Number(workerSource.match(/const CACHE_VERSION = 'full-circle-target-v(\d+)'/)?.[1]);
assert.ok(Number.isInteger(target)&&target>=334);
const pinned=Number(workerSource.match(/const IMMUTABLE_RELEASE_VERSION = (\d+);/)?.[1]);
assert.equal(pinned,target,'every release must have a matching immutable backup version');
const previous=target-1;
const hosts=new Map([[primary,previous],[mirror,target],[backup,pinned]]);
const broken=new Set(); const cssMismatch=new Set();
const slowAssets=new Set(); let pauseProbes=false;
const delay=(ms,signal)=>new Promise((resolve,reject)=>{const timer=setTimeout(resolve,ms);signal?.addEventListener("abort",()=>{clearTimeout(timer);reject(Error("aborted"));},{once:true});}); 
const html=v=>'<meta name="full-circle-release" content="'+v+'"><link href="./full-circle-release.css?v='+v+'"><script src="./assets/index-'+v+'.js"></script><div id="root"></div>';
const fetch=async (url,options={})=>{
 const base=url===backupShell?backup:[primary,mirror,backup].find(b=>url.startsWith(b));const version=hosts.get(base);
 if(!version)throw Error('offline');
 const file=url===backupShell?'release-shell.txt':url.slice(base.length);
 const response=(body,type,status=200)=>new Response(body,{status,headers:{'content-type':type}});
 if(file==='index.html'||file==='release-shell.txt'){if(pauseProbes)await delay(2500,options.signal);return response(html(version),base===backup&&version===pinned?'text/plain':'text/html');}
 if(file==='release-manifest.json')return response(JSON.stringify({'index.html':{file:'assets/index-'+version+'.js',imports:['dep']},dep:{file:'assets/dep-'+version+'.js'}}),'application/json');
 if(file.startsWith('full-circle-release.css'))return response(':root{--full-circle-release-style:"'+(cssMismatch.has(base)?version-1:version)+'"}','text/css');
 if(file.startsWith('assets/')){if(slowAssets.has(base)&&file.includes('dep'))await delay(6500,options.signal);return broken.has(base)&&file.includes('dep')?response('oops','text/html',404):response('export default 1','text/javascript');}
 throw Error('missing');
};
function newWorker() {
 const worker = vm.createContext({URL,Response,Headers,AbortController,fetch,caches,setTimeout,clearTimeout,console,self:{registration:{scope:primary},location:{origin:new URL(primary).origin},addEventListener(){}}});
 vm.runInContext(workerSource,worker);
 return worker;
}
const context=newWorker();
const discover=()=>vm.runInContext('discoverLatestShell(true)',context);
const version=async r=>Number((await r.text()).match(/content="(\d+)"/)[1]);
(async()=>{
 const normalized=await vm.runInContext('normalizePinnedDocument(new Response('+JSON.stringify(html(pinned))+', {headers:{"content-type":"text/plain"}}), '+JSON.stringify(backupShell)+')',context);
 assert.match(normalized.headers.get('content-type'),/text\/html/,'pinned CDN document is normalized');
 // Model a cold installation where GitHub Pages is entirely unavailable.
 hosts.delete(primary);hosts.delete(mirror);
 const cold=newWorker();
 assert.equal(await version(await vm.runInContext('discoverLatestShell(true)',cold)),target,'CDN alone must open the current release');
 files.clear();hosts.set(primary,previous);hosts.set(mirror,target);hosts.delete(backup);
 broken.add(mirror);
 assert.equal(await version(await discover()),previous,'broken newest mirror must not win');
 broken.clear();cssMismatch.add(mirror);
 assert.equal(await version(await discover()),previous,'unmatched CSS must not win');
 cssMismatch.clear();
 assert.equal(await version(await discover()),target,'highest verified release wins');
 hosts.set(mirror,previous);hosts.delete(backup);
 assert.equal(await version(await discover()),target,'stale host cannot downgrade');
 hosts.clear();
 const [a,b]=await Promise.all([discover(),discover()]);
 assert.equal(await version(a),target);assert.equal(await version(b),target);
 const css=await vm.runInContext('versionedStylesheet({url: scopedUrl("full-circle-release.css?v='+target+'")}, null)',context);
 assert.match(await css.text(),new RegExp(String(target)));
 const restarted=newWorker();
 const retained=await vm.runInContext('discoverLatestShell(true)',restarted);
 assert.equal(await version(retained),target,'cache survives worker restart');
 const wrong=await vm.runInContext('versionedStylesheet({url: scopedUrl("full-circle-release.css?v='+(target+1)+'")}, null)',restarted);
 assert.equal(wrong.status,503,'must not serve a cached stylesheet from a different release');
 const retry=await vm.runInContext('versionedStylesheet({url: scopedUrl("full-circle-release.css?fc-style='+target+'-123456789")}, null)',context);
 assert.match(await retry.text(),new RegExp(String(target)),'legacy recovery URL must serve the exact expected stylesheet');
 hosts.set(mirror,target+1);slowAssets.add(mirror);
 assert.equal(await version(await discover()),target+1,'a complete dependency arriving after six seconds must not be rejected');
 slowAssets.clear();
 pauseProbes=true;
 const warmRestart=newWorker();
 const started=Date.now();
 const jobs=[];
 const opened=await vm.runInContext('networkFirstNavigation({url:scopedUrl("")}, {waitUntil(p){p.catch(()=>{})}})',warmRestart);
 assert.equal(await version(opened),target+1);
 assert.ok(Date.now()-started<2200,'a verified cached shell must open before slow network probes finish');
 pauseProbes=false;
 console.log('Latest-release mirror and mobile startup regression passed');
})().catch(error=>{console.error(error);process.exitCode=1;});



