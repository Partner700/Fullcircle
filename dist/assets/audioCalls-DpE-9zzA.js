import{c as o,s as c}from"./index-D1mr63P1.js";/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const d=o("Coins",[["circle",{cx:"8",cy:"8",r:"6",key:"3yglwk"}],["path",{d:"M18.09 10.37A6 6 0 1 1 10.34 18",key:"t5s6rm"}],["path",{d:"M7 6h1v4",key:"1obek4"}],["path",{d:"m16.71 13.88.7.71-2.82 2.82",key:"1rbuyh"}]]);/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const h=o("PhoneCall",[["path",{d:"M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",key:"foiqr5"}],["path",{d:"M14.05 2a9 9 0 0 1 8 7.94",key:"vmijpz"}],["path",{d:"M14.05 6A5 5 0 0 1 18 10",key:"13nbpp"}]]);/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const y=o("Swords",[["polyline",{points:"14.5 17.5 3 6 3 3 6 3 17.5 14.5",key:"1hfsw2"}],["line",{x1:"13",x2:"19",y1:"19",y2:"13",key:"1vrmhu"}],["line",{x1:"16",x2:"20",y1:"16",y2:"20",key:"1bron3"}],["line",{x1:"19",x2:"21",y1:"21",y2:"19",key:"13pww6"}],["polyline",{points:"14.5 6.5 18 3 21 3 21 6 17.5 9.5",key:"hbey2j"}],["line",{x1:"5",x2:"9",y1:"14",y2:"18",key:"1hf58s"}],["line",{x1:"7",x2:"4",y1:"17",y2:"20",key:"pidxm4"}],["line",{x1:"3",x2:"5",y1:"19",y2:"21",key:"1pehsh"}]]);/**
 * @license lucide-react v0.344.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const u=o("Users",[["path",{d:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",key:"1yyitq"}],["circle",{cx:"9",cy:"7",r:"4",key:"nufk8"}],["path",{d:"M22 21v-2a4 4 0 0 0-3-3.87",key:"kshegd"}],["path",{d:"M16 3.13a4 4 0 0 1 0 7.75",key:"1da9ce"}]]),s="full-circle-audio-call-request",r="full-circle-audio-call-open";function l(a,e){return a&&typeof a=="object"&&"message"in a?String(a.message):e}async function p(){const{data:a,error:e}=await c.rpc("get_my_active_audio_calls");if(e)throw new Error(l(e,"Calls could not be loaded."));return Array.isArray(a)?a:[]}async function w(a,e){const{data:t,error:n}=await c.rpc("start_audio_call",{p_scope:a,p_tent_id:e||null});if(n)throw new Error(l(n,"The call could not be started."));return t}async function f(a,e){const{data:t,error:n}=await c.rpc("answer_audio_call",{p_call_id:a,p_action:e});if(n)throw new Error(l(n,"The call could not be updated."));return t||null}async function _(a){const{error:e}=await c.rpc("end_audio_call",{p_call_id:a});if(e)throw new Error(l(e,"The call could not be ended."))}function k(a,e){window.dispatchEvent(new CustomEvent(s,{detail:{scope:a,tentId:e}}))}function A(a){window.dispatchEvent(new CustomEvent(r,{detail:{callId:a}}))}function m(){const a=new URLSearchParams(window.location.search),e=new URLSearchParams(window.location.hash.replace(/^#/,""));return a.get("fc-call")||e.get("fc-call")}function C(){const a=new URL(window.location.href);let e=!1;a.searchParams.has("fc-call")&&(a.searchParams.delete("fc-call"),e=!0);const t=new URLSearchParams(a.hash.replace(/^#/,""));t.has("fc-call")&&(t.delete("fc-call"),a.hash=t.toString(),e=!0),e&&window.history.replaceState(window.history.state,"",a.toString())}export{s as A,d as C,h as P,y as S,u as U,m as a,r as b,C as c,f as d,_ as e,p as f,A as o,k as r,w as s};
