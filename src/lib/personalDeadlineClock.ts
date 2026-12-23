/** Server-confirmed device timezone for personal deadlines. Shared events retain their camp clock. */
export type DeadlineClockStatus={server_now:string;timezone:string;record_date:string;next_timezone:string|null;next_date:string|null;next_starts_at:string|null};
const FALLBACK_ZONE='Africa/Douala';
let status:DeadlineClockStatus|null=null;
let offset=0;
export function acceptPersonalDeadlineClock(value:DeadlineClockStatus,receivedAt=Date.now()){
 const serverAt=Date.parse(value.server_now);
 if(!Number.isFinite(serverAt)||!value.timezone)return;
 try{new Intl.DateTimeFormat('en-US',{timeZone:value.timezone});if(value.next_timezone)new Intl.DateTimeFormat('en-US',{timeZone:value.next_timezone});}catch{return;}
 status=value;offset=serverAt-receivedAt;
}
export function clearPersonalDeadlineClock(){status=null;offset=0;}
export function getPersonalClock(now=Date.now()){
 const timestamp=now+offset;
 const nextAt=status?.next_starts_at?Date.parse(status.next_starts_at):Infinity;
 const nextActive=Boolean(status?.next_timezone)&&timestamp>=nextAt;
 const timezone=(nextActive?status?.next_timezone:status?.timezone)||FALLBACK_ZONE;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(timestamp)).map(part=>[part.type,part.value]));
 let date=parts.year+'-'+parts.month+'-'+parts.day,weekday=parts.weekday,hour=Number(parts.hour),minute=Number(parts.minute);
 // A westward zone transition cannot advance the old day before the new day safely begins.
 if(!nextActive&&status?.next_date&&date>=status.next_date){
  date=shiftPersonalDate(status.next_date,-1);
  weekday=new Intl.DateTimeFormat('en-US',{weekday:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));hour=23;minute=59;
 }
 return {date,weekday,hour,minute,timezone,pending:!nextActive?status?.next_timezone??null:null};
}
function shiftPersonalDate(date:string,days:number){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function getPersonalTodayISODate(){return getPersonalClock().date;}
export function getPersonalDateDaysAgoISO(days:number){return shiftPersonalDate(getPersonalTodayISODate(),-days);}
