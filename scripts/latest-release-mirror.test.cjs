const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const primary='https://fullcircle.partnertai.com/';
const mirror='https://tnsorganization.github.io/Full-Circle/';
const backup='https://cdn.jsdelivr.net/gh/Partner700/Fullcircle@main/dist/';
const files=new Map();
const caches={keys:async()=>[...files.keys()],delete:async n=>files.delete(n),open:async n=>{
 if(!files.has(n))files.set(n,new Map());const cache=files.get(n);
 return {match:async key=>cache.get(typeof key==='string'?key:key.url)?.clone(),put:async(key,value)=>cache.set(typeof key==='string'?key:key.url,value.clone())};
}};
const hosts=new Map([[primary,330],[mirror,331],[backup,332]]);
const broken=new Set(); const cssMismatch=new Set(); 
const html=v=>'<meta name="full-circle-release" content="'+v+'"><link href="./full-circle-release.css?v='+v+'"><script src="./assets/index-'+v+'.js"></script><div id="root"></div>';
const fetch=async url=>{
 const base=[primary,mirror,backup].find(b=>url.startsWith(b));const version=hosts.get(base);
 if(!version)throw Error('offline');
 const file=url.slice(base.length);
 const response=(body,type,status=200)=>new Response(body,{status,headers:{'content-type':type}});
 if(file==='index.html')return response(html(version),'text/html');
 if(file==='release-manifest.json')return response(JSON.stringify({'index.html':{file:'assets/index-'+version+'.js',imports:['dep']},dep:{file:'assets/dep-'+version+'.js'}}),'application/json');
 if(file.startsWith('full-circle-release.css'))return response(':root{--full-circle-release-style:"'+(cssMismatch.has(base)?version-1:version)+'"}','text/css');
 if(file.startsWith('assets/'))return broken.has(base)&&file.includes('dep')?response('oops','text/html',404):response('export default 1','text/javascript');
 throw Error('missing');
};
function newWorker() {
 const worker = vm.createContext({URL,Response,Headers,AbortController,fetch,caches,setTimeout,clearTimeout,console,self:{registration:{scope:primary},location:{origin:new URL(primary).origin},addEventListener(){}}});
 vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../public/fc-worker.js'),'utf8'),worker);
 return worker;
}
const context=newWorker();
const discover=()=>vm.runInContext('discoverLatestShell(true)',context);
const version=async r=>Number((await r.text()).match(/content="(\d+)"/)[1]);
(async()=>{
 broken.add(backup);
 assert.equal(await version(await discover()),331,'broken newest mirror must not win');
 broken.clear();cssMismatch.add(backup);
 assert.equal(await version(await discover()),331,'unmatched CSS must not win');
 cssMismatch.clear();
 assert.equal(await version(await discover()),332,'highest verified release wins');
 hosts.set(mirror,330);hosts.delete(backup);
 assert.equal(await version(await discover()),332,'stale host cannot downgrade');
 hosts.clear();
 const [a,b]=await Promise.all([discover(),discover()]);
 assert.equal(await version(a),332);assert.equal(await version(b),332);
 const css=await vm.runInContext('versionedStylesheet({url: scopedUrl("full-circle-release.css?v=332")}, null)',context);
 assert.match(await css.text(),/332/);
 const restarted=newWorker();
 const retained=await vm.runInContext('discoverLatestShell(true)',restarted);
 assert.equal(await version(retained),332,'cache survives worker restart');
 const wrong=await vm.runInContext('versionedStylesheet({url: scopedUrl("full-circle-release.css?v=333")}, null)',restarted);
 assert.equal(wrong.status,503,'must not serve a cached stylesheet from a different release');
 console.log('Latest-release mirror regression passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
