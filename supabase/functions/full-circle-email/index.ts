import { createClient } from 'npm:@supabase/supabase-js@2';
import { renderEmail, type EmailKind, type Language } from './templates.ts';
import { verifyCommunity, runCommunity } from './community.ts';
import { runChristmasReceipts } from './christmas.ts';

const TEST_EMAIL='tnsorganization@gmail.com';
const reply=(value:unknown,status=200)=>Response.json(value,{status});
Deno.serve(async (req) => {
 const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 const apiKey=Deno.env.get('BREVO_API_KEY');
 const sender=Deno.env.get('BREVO_SENDER_EMAIL');
 const enabled=Deno.env.get('BREVO_SEND_ENABLED')==='true';
 const communityEnabled=Deno.env.get('BREVO_COMMUNITY_SEND_ENABLED')==='true';
 if (req.method!=='POST' || !serviceKey) return reply({error:'Unauthorized'},401);
 const action=req.headers.get('X-FC-Email-Action')||'';
 const epoch=Number(req.headers.get('X-FC-Email-Epoch'));
 const nonce=req.headers.get('X-FC-Email-Nonce')||'';
 const sig=req.headers.get('X-FC-Email-Signature')||'';
 if (!['health','test','dispatch','community-health','community'].includes(action)||!Number.isSafeInteger(epoch)||!/^[-a-f0-9]{36}$/i.test(nonce)||!/^\w{64}$/.test(sig)) return reply({error:'Unauthorized'},401);
 const db=createClient(Deno.env.get('SUPABASE_URL')!,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await db.rpc('authenticate_full_circle_email_worker',{p_action:action,p_epoch:epoch,p_nonce:nonce,p_signature:sig});
 if(auth.error || auth.data!==true) return reply({error:'Unauthorized'},401);
 if (!apiKey || !sender) return reply({configured:false,reason:'Email credential or sender missing'},503);
 const provider=async (path:string, method='GET', body?:unknown)=>{
  return await fetch('https://api.brevo.com/v3'+path,{method,headers:{'api-key':apiKey,'Content-Type':'application/json',Accept:'application/json'},signal:AbortSignal.timeout(12000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 };
 async function deliver(recipient:string,kind:EmailKind,language:Language,id:string,isTest=false) {
  const email=renderEmail(kind,language,isTest?'This is a delivery test only. No award or bonus has been added to any account.':'');
  const res=await provider('/smtp/email','POST',{sender:{name:'Full Circle',email:sender},to:[{email:recipient}],subject:(isTest?'[TEST] ':'')+email.subject,htmlContent:email.htmlContent,textContent:email.textContent,headers:{IdempotencyKey:id},tags:['full-circle',isTest?'delivery-test':kind]});
  if(!res.ok) return {ok:false,status:res.status,messageId:null};
  const result=await res.json();
  return {ok:typeof result.messageId==='string',status:res.status,messageId:typeof result.messageId==='string'?result.messageId:null};
 }
 if(action==='health'){
  let status=0;
  try{status=(await provider('/smtp/templates?limit=1')).status;}catch{}
  await db.from('email_worker_verifications').upsert({run_kind:'health',status:status>=200&&status<300?'passed':'failed',provider_status:status||null,updated_at:new Date().toISOString()});
  return reply({configured:true,providerStatus:status,enabled},status>=200&&status<300?200:502);
 }
 if(action==='community-health'){
  const result=await verifyCommunity(db,provider,sender);
  return reply(result,result.draftVerified?200:502);
 }
 if(action==='test'){
  // Only a single owner-authorized test; ambiguous responses are never retried automatically.
  const claim=await db.from('email_worker_verifications').insert({run_kind:'test',status:'running'}).select('run_kind').maybeSingle();
  if(claim.error||!claim.data) return reply({test:'already requested or unavailable'},409);
  try{
   const result=await deliver(TEST_EMAIL,'award','en',crypto.randomUUID(),true);
   await db.from('email_worker_verifications').update({status:result.ok?'passed':'failed',provider_status:result.status,provider_message_id:result.messageId,updated_at:new Date().toISOString()}).eq('run_kind','test');
   return reply({accepted:result.ok,providerStatus:result.status},result.ok?200:502);
  }catch{
   await db.from('email_worker_verifications').update({status:'review',updated_at:new Date().toISOString()}).eq('run_kind','test');
   return reply({accepted:false,review:true},502);
  }
 }
 if(!enabled) return reply({enabled:false,reason:'Delivery disabled'},200);
 if(action==='community'){
  if(!communityEnabled) return reply({enabled:false,reason:'Community campaign delivery disabled'},200);
  try{return reply(await runCommunity(db,provider,sender));}catch{return reply({error:'Community queue unavailable'},503);}
 }
 const {data,error}=await db.rpc('claim_email_rewards',{batch_size:5});
 if (error) return reply({error:'Queue unavailable'},503);
 let sent=0,review=0;
 for(const row of data || []) {
  try {
   const eligibility=await db.rpc('email_reward_recipient',{p_id:row.id});
   if(eligibility.error)throw new Error('Consent check failed');
   const eligible=eligibility.data?.[0];
   if(!eligible){await db.from('email_reward_outbox').update({status:'cancelled'}).eq('id',row.id).eq('status','claimed');continue;}
   const result=await deliver(eligible.email,eligible.kind as EmailKind,eligible.language as Language,row.id);
   if (!result.ok) throw new Error('Provider rejected or ambiguous');
   const outcome=await db.from('email_reward_outbox').update({status:'sent',sent_at:new Date().toISOString(),provider_message_id:result.messageId}).eq('id',row.id).eq('status','claimed');
   if(outcome.error) throw new Error('Queue update failed');
   sent++;
  } catch {
   await db.from('email_reward_outbox').update({status:'review'}).eq('id',row.id).eq('status','claimed');
   review++;
  }
 }
 // The one-time queue is empty unless explicitly seeded by an authorized operator.
 let christmas:unknown;
 try{christmas=await runChristmasReceipts(db,provider,sender);}catch{christmas={error:'Christmas receipt queue unavailable'};}
 return reply({sent,review,christmas});
});
