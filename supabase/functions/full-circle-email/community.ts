import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { renderEmail, type EmailKind, type Language } from './templates.ts';

type Provider=(path:string,method?:string,body?:unknown)=>Promise<Response>;
type Job={id:string,email:string,language:Language,kind:EmailKind,detail:string};
const normalize=(email:string)=>email.trim().toLowerCase();
const validId=(x:unknown): x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const checkedJson=async(res:Response)=>{
 if(!res.ok) throw new Error('Provider operation not accepted');
 return await res.json();
};
async function verifiedRelease():Promise<number|null>{
 try{
  const versions=await Promise.all(['https://fullcircle.partnertai.com/','https://tnsorganization.github.io/Full-Circle/'].map(async url=>{
    const res=await fetch(url,{headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(6000)});
    if(!res.ok) return null;
    const html=await res.text();
    const version=html.match(/<meta\s+name=["']full-circle-release["']\s+content=["']([0-9]+)["']/i)?.[1];
    const value=Number(version);
    return Number.isSafeInteger(value)&&value>=327?value:null;
  }));
  return versions[0]!==null&&versions[0]===versions[1]?versions[0]:null;
 }catch{return null;}
}

export async function verifyCommunity(db:SupabaseClient,provider:Provider,sender:string){
 const existing=await db.from('email_worker_verifications').select('status,provider_status').eq('run_kind','community-health').maybeSingle();
 if(existing.data?.status==='passed') return {contacts:200,campaigns:200,draftVerified:true};
 const [contacts,campaigns]=await Promise.all([provider('/contacts/folders?limit=1'),provider('/emailCampaigns?limit=1')]);
 let draftId:number|null=null;
 let step='read-scopes',status=contacts.ok?campaigns.status:contacts.status;
 let providerCode:string|null=null;
 let providerMessage:string|null=null;
 async function operation(path:string,body:unknown){
  const res=await provider(path,'POST',body);status=res.status;
  const data=await res.json().catch(()=>({}));
  if(!res.ok){providerCode=typeof data.code==='string'?data.code.slice(0,100):null;providerMessage=typeof data.message==='string'?data.message.replace(/xkeysib-[\w-]+/g,'[redacted]').slice(0,200):null;throw new Error('Provider operation failed');}
  return data;
 }
 try{
  if(!contacts.ok||!campaigns.ok)throw new Error('Read scope denied');
  // Verify the proper documented recipients payload using an empty list only.
  const config=await db.from('email_campaign_config').select('value').eq('key','brevo_folder_id').maybeSingle();
  if(config.error)throw new Error('Folder lookup failed');
  let folderId=Number(config.data?.value);
  if(!validId(folderId)){
   step='create-folder';
   const folder=await operation('/contacts/folders',{name:'Full Circle opted-in community campaigns'});
   if(!validId(folder.id))throw new Error('Folder ID missing');
   folderId=folder.id;
   const saved=await db.from('email_campaign_config').upsert({key:'brevo_folder_id',value:String(folderId)});
   if(saved.error)throw new Error('Folder ID persistence failed');
  }
  // This is an owner-only draft, never sent. No member records are involved.
  step='create-owner-verification-list';
  const owner='tnsorganization@gmail.com';
  const lists=await checkedJson(await provider('/contacts/folders/'+folderId+'/lists?limit=50'));
  const prior=Array.isArray(lists.lists)?lists.lists.find((x:{id:number,name:string})=>validId(x.id)&&x.name.startsWith('FC owner-only verification ')):null;
  const list=prior||await operation('/contacts/lists',{folderId,name:'FC owner-only verification '+crypto.randomUUID().slice(0,8)});
  if(!validId(list.id))throw new Error('List ID missing');
  step='add-authorized-test-address';
  const existingOwner=await provider('/contacts/'+encodeURIComponent(owner));
  if(existingOwner.status===404)await operation('/contacts',{email:owner,listIds:[list.id],updateEnabled:false});
  else{
   const details=await checkedJson(existingOwner);
   if(details.emailBlacklisted===true||(Array.isArray(details.listUnsubscribed)&&details.listUnsubscribed.length))throw new Error('Owner contact is unsubscribed');
   if(!Array.isArray(details.listIds)||!details.listIds.includes(list.id)){
    const added=await provider('/contacts/'+encodeURIComponent(owner),'PUT',{listIds:[list.id]});status=added.status;
    if(!added.ok)throw new Error('Owner contact list addition failed');
   }
  }
  const membership=await checkedJson(await provider('/contacts/lists/'+list.id+'/contacts?limit=50'));
  if(!Array.isArray(membership.contacts)||membership.contacts.length!==1||normalize(membership.contacts[0].email)!==owner)throw new Error('Verification list contains unexpected recipients');
  const e=renderEmail('event','en');
  step='create-campaign-draft';
  const draft=await operation('/emailCampaigns',{name:'Full Circle owner-only campaign verification',sender:{name:'Full Circle',email:sender},subject:'[DRAFT - NOT SENT] '+e.subject,htmlContent:e.htmlContent,recipients:{listIds:[list.id]}});
  if(validId(draft.id))draftId=draft.id;
 }catch{}
 const passed=draftId!==null;
 await db.from('email_worker_verifications').upsert({run_kind:'community-health',status:passed?'passed':'failed',provider_status:status,provider_message_id:draftId?String(draftId):null,updated_at:new Date().toISOString()});
 return {contacts:contacts.status,campaigns:campaigns.status,draftVerified:passed,providerStatus:status,step,providerCode,providerMessage};
}

async function setStatus(db:SupabaseClient,ids:string[],status:string,extra:Record<string,unknown>={}){
 if(!ids.length)return;
 const result=await db.from('email_community_outbox').update({status,...extra}).in('id',ids).eq('status','claimed');
 if(result.error)throw new Error('Queue record could not be updated');
}
async function eligible(db:SupabaseClient,job:Job){
 const res=await db.rpc('email_community_recipient',{p_id:job.id});
 const current=res.data?.[0] as Job|undefined;
 if(res.error)throw new Error('Consent check unavailable');
 return current&&normalize(current.email)===normalize(job.email)&&current.language===job.language&&current.kind===job.kind&&current.detail===job.detail;
}
export async function runCommunity(db:SupabaseClient,provider:Provider,sender:string){
 const release=await verifiedRelease();
 const collected=await db.rpc('collect_email_community_jobs',{p_release:release});
 if(collected.error)throw new Error('Campaign queue collection unavailable');
 const claimed=await db.rpc('claim_email_community_batch',{batch_size:3});
 if(claimed.error)throw new Error('Campaign claim unavailable');
 const jobs=(claimed.data||[]) as Job[];
 if(!jobs.length)return {queued:collected.data||0,accepted:0,review:0};
 const ids=jobs.map(x=>x.id);
 let included:Job[]=[];
 let listId:number|null=null,campaignId:number|null=null;
 try{
  // One dedicated list per campaign. Never modify a shared list or reset Brevo opt-outs.
  const config=await db.from('email_campaign_config').select('value').eq('key','brevo_folder_id').maybeSingle();
  if(config.error)throw new Error('Campaign folder unavailable');
  let folderId=Number(config.data?.value);
  if(!validId(folderId)){
   const folder=await checkedJson(await provider('/contacts/folders','POST',{name:'Full Circle opted-in community campaigns'}));
   if(!validId(folder.id))throw new Error('Folder creation uncertain');
   folderId=folder.id;
   const saved=await db.from('email_campaign_config').upsert({key:'brevo_folder_id',value:String(folderId)});
   if(saved.error)throw new Error('Folder persistence failed');
  }
  const key=jobs[0].id;
  const list=await checkedJson(await provider('/contacts/lists','POST',{name:'FC '+jobs[0].kind+' '+jobs[0].language+' '+key,folderId}));
  if(!validId(list.id))throw new Error('Contact list creation uncertain');
  listId=list.id;
  const recordedList=await db.from('email_community_outbox').update({provider_list_id:listId}).in('id',ids).eq('status','claimed');
  if(recordedList.error)throw new Error('List persistence failed');
  for(const job of jobs){
   if(!await eligible(db,job)){await setStatus(db,[job.id],'cancelled');continue;}
   const contactPath='/contacts/'+encodeURIComponent(job.email);
   const existing=await provider(contactPath);
   if(existing.status===404){
    const created=await provider('/contacts','POST',{email:job.email,listIds:[listId],updateEnabled:false});
    if(!created.ok)throw new Error('Contact creation uncertain');
   }else{
    const info=await checkedJson(existing);
    if(info.emailBlacklisted===true||(Array.isArray(info.listUnsubscribed)&&info.listUnsubscribed.length>0)){
     const sup=await db.rpc('suppress_email_community_job',{p_id:job.id});
     if(sup.error)throw new Error('Provider unsubscribe persistence failed');
     continue;
    }
    const added=await provider(contactPath,'PUT',{listIds:[listId]});
    if(!added.ok)throw new Error('List membership uncertain');
   }
   included.push(job);
  }
  if(!included.length)return {queued:collected.data||0,accepted:0,review:0};
  const membership=await checkedJson(await provider('/contacts/lists/'+listId+'/contacts?limit=50'));
  if(!Array.isArray(membership.contacts))throw new Error('Contact list verification unavailable');
  const actual=new Set<string>(membership.contacts.map((x:{email:string})=>normalize(x.email)));
  const expected=new Set(included.map(x=>normalize(x.email)));
  if(actual.size!==expected.size||[...actual].some(x=>!expected.has(x)))throw new Error('Contact list mismatch');
  const e=renderEmail(jobs[0].kind,jobs[0].language,jobs[0].detail);
  const draft=await checkedJson(await provider('/emailCampaigns','POST',{name:'FC '+jobs[0].kind+' '+jobs[0].language+' '+key,sender:{name:'Full Circle',email:sender},subject:e.subject,htmlContent:e.htmlContent,recipients:{listIds:[listId]}}));
  if(!validId(draft.id))throw new Error('Campaign creation uncertain');
  campaignId=draft.id;
  const record=await db.from('email_community_outbox').update({provider_campaign_id:campaignId}).in('id',included.map(x=>x.id)).eq('status','claimed');
  if(record.error)throw new Error('Campaign persistence failed');
  // Check every recipient again after the draft creation. If anyone withdrew,
  // do not send this draft at all; a reviewer can safely reconcile it.
  for(const job of included) if(!await eligible(db,job))throw new Error('Consent or schedule changed before send');
  const result=await provider('/emailCampaigns/'+campaignId+'/sendNow','POST');
  if(!result.ok)throw new Error('Campaign not confirmed as scheduled');
  await setStatus(db,included.map(x=>x.id),'accepted',{sent_at:new Date().toISOString(),provider_campaign_id:campaignId,provider_list_id:listId});
  return {queued:collected.data||0,accepted:included.length,review:0};
 }catch{
  await setStatus(db,ids,'review',{provider_campaign_id:campaignId,provider_list_id:listId});
  return {queued:collected.data||0,accepted:0,review:ids.length};
 }
}
