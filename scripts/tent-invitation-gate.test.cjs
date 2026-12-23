const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '..');
const source = stripTypeScriptTypes(fs.readFileSync(path.join(root,'src/TentInvitationGate.ts'),'utf8'))
  .replace(/^import .*;$/gm, '').replace('export function TentInvitationGate','function TentInvitationGate');
function harness() {
  let state, initialized = false, cursor = 0, effects = [], listeners = {}, requests = [];
  let dialog = {open:false, opens:0, showModal(){this.open=true;this.opens++},close(){this.open=false}};
  let refs = [], deps = [], tree, reloads=0;
  const m = {
    useState(initial){if(state===undefined)state=initial;return [state,next=>{state=typeof next==='function'?next(state):next;render()}]},
    useRef(initial){let i=cursor++;return refs[i]||(refs[i]={current:initial})},
    useLayoutEffect(fn,values){let i=cursor++;if(!deps[i]||values.some((v,j)=>v!==deps[i][j])){deps[i]=values;effects.push(fn)}},
    useEffect(fn){if(!initialized){initialized=true;effects.push(fn)}},
    Fragment:'fragment',createElement(type,props,...children){if(type==='dialog')props.ref.current=dialog;return {type,props,children}}
  };
  const c={rpc(name){return {abortSignal(){return new Promise(resolve=>requests.push({name,resolve}))}}}};
  const doc={hidden:false,addEventListener(name,fn){listeners[name]=fn},removeEventListener(){}};
  const win={location:{reload(){reloads++}},addEventListener(){},removeEventListener(){},confirm(){return true}};
  const gate=vm.runInNewContext(source+';TentInvitationGate',{m,c,document:doc,window:win,AbortController,setTimeout,clearTimeout});
  function render(){cursor=0;effects=[];tree=gate({children:'Workspace',signOut(){},fr:false});for(const fn of effects)fn()}
  async function respond(data,error=null){assert.ok(requests.length);requests.shift().resolve({data,error});await new Promise(resolve=>setImmediate(resolve))}
  function findButton(node,label){if(node?.type==='button'&&node.children.includes(label))return node;for(const child of node?.children||[]){const found=findButton(child,label);if(found)return found}}
  render();
  return {dialog,requests,respond,resume:()=>listeners.visibilitychange(),tree:()=>tree,button:label=>findButton(tree,label),reloads:()=>reloads};
}
(async()=>{
 const h=harness();
 assert.equal(h.tree().children[0],'Workspace');
 assert.equal(h.dialog.open,false,'initial checking must be silent');
 await h.respond([]);
 assert.equal(h.dialog.opens,0);
 h.resume();
 assert.equal(h.dialog.open,false,'resume checking must be silent');
 await h.respond(null,{message:'offline'});
 assert.equal(h.dialog.opens,0,'background failure must be silent');
 h.resume();
 const invitation={invitation_id:'id',tent_name:'Tent',sentry_name:'Sentry',has_space:true,can_accept:true,longest_streak:3};
 await h.respond([invitation]);
 assert.equal(h.dialog.open,true,'real invitations must still require a response');
 h.button('Decline').props.onClick();
 assert.equal(h.requests[0].name,'respond_to_tent_invitation');
 await h.respond(true);
 await h.respond([]);
 assert.equal(h.dialog.open,false,'declining the last invitation closes the dialog');
 h.resume();
 await h.respond([invitation]);
 h.button('Accept invitation').props.onClick();
 await h.respond(true);
 await h.respond([]);
 assert.equal(h.reloads(),1,'accepting refreshes membership');
 console.log('Tent invitation background and response checks passed');
})().catch(error=>{console.error(error);process.exitCode=1});
