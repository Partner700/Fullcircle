import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

type Provider=(path:string,method?:string,body?:unknown)=>Promise<Response>;
type Receipt={id:string,email:string,display_name:string,language:'en'|'fr',first_units:number,premium_units:number,relic_types:number,premium_until:string,december_freezers:boolean};
const APP='https://tnsorganization.github.io/Full-Circle/';
const LOGO=APP+'icons/fullcircle-dove-clean.png';
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const owner='Full Circle · The Night Session Organisation';

export function renderChristmasReceipt(r:Receipt) {
 const fr=r.language==='fr';
 const total=r.first_units+r.premium_units;
 const date=new Date(r.premium_until+'T12:00:00Z');
 const expires=new Intl.DateTimeFormat(fr?'fr-FR':'en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(date);
 const subject=fr?'Joyeux Noël de la part de Full Circle !':'Merry Christmas from Full Circle!';
 const greeting=fr?'Joyeux Noël, '+r.display_name+' !':'Merry Christmas, '+r.display_name+'!';
 const intro=fr?'Célébrons ensemble cette saison de reconnaissance. Voici le récapitulatif des cadeaux de Noël qui ont déjà été ajoutés à votre compte Full Circle.':'As we celebrate this season of gratitude, here is a personal summary of the Christmas gifts already added to your Full Circle account.';
 const header=fr?'Vos cadeaux de Noël':'Your Christmas gifts';
 const gifts:{title:string,detail:string}[]=[];
 if(r.first_units>0)gifts.push({title:fr?'Premier cadeau · 21 décembre':'First Christmas gift · 21 December',detail:fr?r.first_units+' reliques et un mois d’accès offert à Full Circle.':r.first_units+' relics and one complimentary month of Full Circle access.'});
 gifts.push({title:fr?'Cadeau du 24 décembre':'Christmas gift · 24 December',detail:fr?r.premium_units+' reliques supplémentaires, réparties entre '+r.relic_types+' types.':r.premium_units+' relics across '+r.relic_types+' relic types.'});
 gifts.push({title:fr?'Full Circle Premium · offert':'Complimentary Full Circle Premium',detail:fr?'Accès Premium (formule de 5 000 FCFA) offert jusqu’au '+expires+', avec accès aux régions de votre pays.':'Your 5,000 FCFA Premium plan is complimentary until '+expires+', including the ability to switch between regions within your country.'});
 if(r.december_freezers)gifts.push({title:fr?'Protection de votre série':'Streak protection',detail:fr?'3 congélateurs journaliers et 1 congélateur hebdomadaire.':'3 daily streak freezers and 1 weekly streak freezer.'});
 const totalLabel=fr?'Reliques offertes au total':'Total relics gifted';
 const close=fr?'Que cette saison soit un temps de paix, de croissance et de joie. Profitez de vos cadeaux !':'May this season bring you peace, growth and joy. Enjoy your gifts!';
 const cta=fr?'Ouvrir Full Circle':'Open Full Circle';
 const notice=fr?'Ce message est un reçu unique de vos cadeaux de Noël. Il ne vous inscrit pas aux e-mails marketing.':'This is a one-time receipt of Christmas gifts awarded to your account. It does not enroll you in marketing emails.';
 const prefs=fr?'Gérez vos préférences e-mail dans l’application.':'Manage your email preferences in the app.';
 const cards=gifts.map(g=>'<tr><td style="padding:12px 0;border-bottom:1px solid #40506A"><div style="font-size:15px;font-weight:bold;color:#E8B958">'+esc(g.title)+'</div><div style="font-size:15px;line-height:1.6;color:#DDE3FF;margin-top:6px">'+esc(g.detail)+'</div></td></tr>').join('');
 const htmlContent='<!doctype html><html lang="'+r.language+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#EDF6FF;font-family:Arial,sans-serif;color:#DDE3FF"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#17243C;border-radius:20px;overflow:hidden"><tr><td align="center" style="padding:28px 24px;background:#1E2F4A;border-bottom:3px solid #E8B958"><img src="'+LOGO+'" width="72" height="72" alt="Full Circle" style="object-fit:contain"><div style="font-size:24px;font-weight:bold;color:#DDE3FF;margin-top:10px">Full Circle</div></td></tr><tr><td style="padding:28px"><h1 style="font-size:27px;line-height:1.25;color:#E8B958;margin:0 0 18px">'+esc(greeting)+'</h1><p style="font-size:16px;line-height:1.65;color:#DDE3FF">'+esc(intro)+'</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#26395D;border-radius:12px;margin:20px 0"><tr><td align="center" style="padding:20px"><div style="font-size:38px;font-weight:bold;color:#E8B958">'+total+'</div><div style="font-size:14px;color:#DDE3FF">'+esc(totalLabel)+'</div></td></tr></table><h2 style="font-size:19px;color:#DDE3FF;margin:20px 0 5px">'+esc(header)+'</h2><table role="presentation" width="100%" cellspacing="0" cellpadding="0">'+cards+'</table><p style="font-size:16px;line-height:1.65;color:#DDE3FF;margin-top:24px">'+esc(close)+'</p><p style="margin:28px 0 12px"><a href="'+APP+'" style="display:inline-block;background:#3D52E8;color:#ffffff;padding:14px 22px;text-decoration:none;font-weight:bold;border-radius:12px">'+esc(cta)+'</a></p></td></tr><tr><td align="center" style="background:#1E2F4A;padding:20px;color:#BFC9FF;font-size:12px;line-height:1.5">'+owner+'<p>'+esc(notice)+'</p><p>'+esc(prefs)+'</p></td></tr></table></td></tr></table></body></html>';
 return {subject,htmlContent,textContent:[greeting,intro,totalLabel+': '+total,...gifts.map(g=>g.title+' — '+g.detail),close,cta+': '+APP,owner,notice,prefs].join('\n\n')};
}

async function finish(db:SupabaseClient,id:string,status:string,providerStatus:number|null=null,messageId:string|null=null) {
 const result=await db.rpc('finish_christmas_2026_receipt',{p_id:id,p_status:status,p_provider_status:providerStatus,p_provider_message_id:messageId});
 if(result.error||result.data!==true)throw new Error('Receipt outcome was not recorded');
}
async function recipient(db:SupabaseClient,id:string):Promise<Receipt|undefined> {
 const result=await db.rpc('christmas_2026_receipt_recipient',{p_id:id});
 if(result.error)throw new Error('Eligibility unavailable');
 return result.data?.[0] as Receipt|undefined;
}
async function sendReceipt(db:SupabaseClient,provider:Provider,sender:string,id:string) {
 let code:number|null=null;
 try {
  const first=await recipient(db,id);
  if(!first){await finish(db,id,'suppressed');return 'suppressed';}
  // Read provider suppression without creating or subscribing any contact.
  const existing=await provider('/contacts/'+encodeURIComponent(first.email));
  if(existing.status!==404){
   if(!existing.ok)throw new Error('Provider suppression unavailable');
   const contact=await existing.json();
   if(contact.emailBlacklisted===true||contact.smtpBlacklisted===true||(Array.isArray(contact.listUnsubscribed)&&contact.listUnsubscribed.length>0)){await finish(db,id,'suppressed',existing.status);return 'suppressed';}
  }
  // Recheck active confirmed address, grant, preference and device-local time immediately before sending.
  const r=await recipient(db,id);
  if(!r||r.email.trim().toLowerCase()!==first.email.trim().toLowerCase()){await finish(db,id,'suppressed');return 'suppressed';}
  if(![0,52].includes(r.first_units)||r.premium_units!==52||r.relic_types!==16||!/^\d{4}-\d{2}-\d{2}$/.test(r.premium_until))throw new Error('Unexpected grant snapshot');
  const e=renderChristmasReceipt(r);
  const res=await provider('/smtp/email','POST',{sender:{name:'Full Circle',email:sender},to:[{email:r.email}],subject:e.subject,htmlContent:e.htmlContent,textContent:e.textContent,headers:{IdempotencyKey:id},tags:['full-circle','christmas-2026-receipt']});
  code=res.status;
  if(!res.ok)throw new Error('Provider rejected or ambiguous');
  const payload=await res.json();
  if(typeof payload.messageId!=='string'||!payload.messageId)throw new Error('Provider did not return a message ID');
  await finish(db,id,'accepted',code,payload.messageId);
  return 'accepted';
 } catch {
  // A provider timeout or unknown outcome never triggers an automatic resend.
  try{await finish(db,id,'review',code);}catch{}
  return 'review';
 }
}
export async function runChristmasReceipts(db:SupabaseClient,provider:Provider,sender:string) {
 const {data,error}=await db.rpc('claim_christmas_2026_receipts',{batch_size:5});
 if(error)throw new Error('Christmas receipt queue unavailable');
 const rows:Array<{id:string}>=data||[];
 const results=await Promise.all(rows.map(row=>sendReceipt(db,provider,sender,row.id)));
 return {accepted:results.filter(x=>x==='accepted').length,suppressed:results.filter(x=>x==='suppressed').length,review:results.filter(x=>x==='review').length};
}
