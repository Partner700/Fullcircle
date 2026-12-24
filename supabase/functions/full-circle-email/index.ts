import { createClient } from 'npm:@supabase/supabase-js@2';
import { renderEmail, type EmailKind, type Language } from './templates.ts';

Deno.serve(async (req) => {
 const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 const apiKey=Deno.env.get('BREVO_API_KEY');
 const sender=Deno.env.get('BREVO_SENDER_EMAIL');
 const enabled=Deno.env.get('BREVO_SEND_ENABLED')==='true';
 const reply=(value:unknown,status=200)=>Response.json(value,{status});
 if (req.method!=='POST' || !serviceKey || req.headers.get('Authorization')!=='Bearer '+serviceKey) return reply({error:'Unauthorized'},401);
 if (!apiKey || !sender || !enabled) return reply({enabled:false,reason:'Email delivery disabled or not configured'},503);
 const db=createClient(Deno.env.get('SUPABASE_URL')!,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await db.rpc('claim_email_rewards',{batch_size:10});
 if (error) return reply({error:'Queue unavailable'},503);
 let sent=0,review=0;
 // Do not retry ambiguous requests. Reconcile review rows against Brevo logs.
 for(const row of data || []) {
  try {
   const email=renderEmail(row.kind as EmailKind,row.language as Language);
   const res=await fetch('https://api.brevo.com/v3/smtp/email',{
    method:'POST', headers:{'api-key':apiKey,'Content-Type':'application/json',Accept:'application/json'},
    signal:AbortSignal.timeout(12000),
    body:JSON.stringify({sender:{name:'Full Circle',email:sender},to:[{email:row.email}],subject:email.subject,htmlContent:email.htmlContent,textContent:email.textContent,headers:{IdempotencyKey:row.id},tags:['full-circle',row.kind]})
   });
   if(!res.ok) throw new Error('Provider rejected');
   const body=await res.json();
   if(typeof body.messageId!=='string') throw new Error('Provider response missing message ID');
   const result=await db.from('email_reward_outbox').update({status:'sent',sent_at:new Date().toISOString(),provider_message_id:body.messageId}).eq('id',row.id).eq('status','claimed');
   if(result.error) throw new Error('Queue update failed');
   sent++;
  } catch {
   await db.from('email_reward_outbox').update({status:'review'}).eq('id',row.id).eq('status','claimed');
   review++;
  }
 }
 return reply({sent,review});
});
