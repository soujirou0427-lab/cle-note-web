import {calendarTaskRef,officialCompletion,taskGroups} from './task-groups.mjs';
import {dateOk,timeOk,jdate,shiftDay,hashId,editRecords,cleUrl} from './model.mjs';
const day=86400000, hour=3600000, zone='Asia/Tokyo';
const unescapeText=s=>String(s||'').replace(/\\[nN]/g,' ').replace(/\\([,;\\])/g,'$1').replace(/\s+/g,' ').trim();
function property(line){
 let quote=false,at=-1;for(let i=0;i<line.length;i++){if(line[i]==='"')quote=!quote;else if(line[i]===':'&&!quote){at=i;break}}
 if(at<0)return null;
 const head=line.slice(0,at).split(';'),name=head.shift().toUpperCase(),params={};
 for(const h of head){const i=h.indexOf('=');if(i>=0)params[h.slice(0,i).toUpperCase()]=h.slice(i+1).replace(/^"|"$/g,'')}
 return {name,params,value:line.slice(at+1)}
}
function formatMoment(ms){
 const p=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute}
}
function parseDate(p){
 if(!p)return null;const v=p.value.trim(),m=v.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z|[+-]\d{4})?)?$/);
 if(!m)return null;const d=m[1]+'-'+m[2]+'-'+m[3];if(!dateOk(d))return null;if(!m[4])return {date:d,time:''};
 const t=m[4]+':'+m[5];if(!timeOk(t)||Number(m[6])>59)return null;
 let suffix=m[7]||'';
 if(suffix==='Z'||suffix||!p.params.TZID||['Asia/Tokyo','Japan','JST','UTC','Etc/UTC','GMT'].includes(p.params.TZID)){
  if(suffix&&suffix!=='Z')suffix=suffix.slice(0,3)+':'+suffix.slice(3);
  if(!suffix)suffix=['UTC','Etc/UTC','GMT'].includes(p.params.TZID)?'Z':'+09:00';
  const ms=Date.parse(d+'T'+t+':'+m[6]+suffix);return Number.isFinite(ms)?formatMoment(ms):null
 }
 // Explicit unfamiliar timezone: don't invent a deadline.
 return null
}
export function parseICS(text){
 if(typeof text!=='string'||text.length>8_000_000||!/^\s*(?:\uFEFF)?BEGIN:VCALENDAR\s*$/m.test(text)||!/^END:VCALENDAR\s*$/m.test(text))throw new Error('有効なiCalendar（.ics）データではありません。');
 const rows=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').replace(/\n[ \t]/g,'').split('\n');
 let event=null,depth=0,skipped=0;const results=new Map(),completed=new Set();
 for(const l of rows){
  if(l.toUpperCase()==='BEGIN:VEVENT'||l.toUpperCase()==='BEGIN:VTODO'){event={};depth=0;continue}
  if(!event)continue;
  if(/^BEGIN:/i.test(l)){depth++;continue}
  if(/^END:(VEVENT|VTODO)$/i.test(l)&&!depth){
   const value=event;event=null;
   if(/CANCELLED/i.test(value.STATUS?.value||''))continue;
   if(value.RRULE||value.RDATE){skipped++;continue}
   const due=parseDate(value.DUE||value.DTSTART);
   const title=unescapeText(value.SUMMARY?.value).slice(0,240);
   const uid=value.UID?.value;if(!uid){skipped++;continue}
   const rawUrl=value.URL?.value||'';
   const ref=value['RECURRENCE-ID']?'':calendarTaskRef(rawUrl);
   const recid='ics-'+hashId(uid+'|'+(value['RECURRENCE-ID']?.value||''))+(ref?'-'+ref:'');
   if(l.toUpperCase()==='END:VTODO'&&(/^\s*COMPLETED\s*$/i.test(value.STATUS?.value||'')||parseDate(value.COMPLETED))){
    completed.add(recid);
    if(ref)completed.add(ref);
   }
   if(!due||!title){skipped++;continue;}
   const u=cleUrl(rawUrl);
   const room=unescapeText(value.LOCATION?.value).slice(0,200);
   results.set(recid,{kind:'task',id:recid,data:{title,course:'',...due,url:u?u.origin+u.pathname:'',source:'calendar',removed:false,room,end:parseDate(value.DTEND)?.time||''}});
   if(results.size>6000)throw new Error('カレンダーの予定数が多すぎます。');
   continue
  }
  if(/^END:/i.test(l)){depth=Math.max(0,depth-1);continue}
  if(depth)continue;const p=property(l);if(p&&!event[p.name])event[p.name]=p
 }
 if(event)throw new Error('カレンダーのデータが途中で途切れています。');
 return {events:[...results.values()],completed:[...completed],skipped}
}
export function applyCalendar(records, parsed, replace=true){
 const completed=parsed.completed??[];
 const found=new Set([...parsed.events.map(r=>r.id),...completed]);
 const changes=[...parsed.events,...completed.flatMap(id=>officialCompletion(records,id))];
 if(replace)for(const r of Object.values(records||{}))if(r.kind==='task'&&r.data.source==='calendar'&&!r.data.removed&&!found.has(r.id))changes.push({...r,data:{...r.data,removed:true}});
 return editRecords(records,changes)
}
export function taskDeadline(task){
 const {date,time}=task.data;
 return time?Date.parse(date+'T'+time+':00+09:00'):Date.parse(date+'T00:00:00+09:00')+day;
}
export function stages(task){
 const {date,time}=task.data;const d=Date.parse(date+'T00:00:00+09:00');
 const deadline=taskDeadline(task);
 if(!Number.isFinite(deadline))return [];
 const times=time?[deadline-3*day,deadline-day,deadline-2*hour]:[d-3*day+9*hour,d-day+9*hour,d+9*hour];
 const labels=time?['3日前','24時間前','2時間前']:['3日前','前日','当日'];
 return times.map((at,i)=>({at,deadline,id:task.id,key:task.id+'|'+date+'|'+time+'|'+i,label:labels[i],title:task.data.title}))
}
function groupStages(group){
 return stages(group.record).map(stage=>{
  const suffix=stage.key.slice(group.record.id.length);
  return {...stage,keys:group.ids.map(id=>id+suffix)};
 });
}
export function upcoming(records,now=Date.now(),sent={}){
 const list=[];
 for(const group of taskGroups(records)){
  if(group.done)continue;
  list.push(...groupStages(group).filter(s=>s.at>=now&&s.at<s.deadline&&!s.keys.some(key=>sent[key])));
 }
 return list.sort((a,b)=>a.at-b.at)
}
export function dueNow(records,now=Date.now(),sent={}){
 const out=[];
 for(const group of taskGroups(records)){
  if(group.done)continue;
  const s=groupStages(group).filter(s=>s.at<=now&&now<s.deadline).at(-1);
  if(s&&!s.keys.some(key=>sent[key]))out.push(s)
 }return out.sort((a,b)=>a.deadline-b.deadline)
}
const esc=s=>String(s).replace(/\\/g,'\\\\').replace(/\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
const icsStamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
export function reminderICS(records,now=Date.now()){
 const fold=line=>{const enc=new TextEncoder();let out='',part='',limit=75;for(const ch of line){if(enc.encode(part+ch).length>limit){out+=part+'\r\n ';part='';limit=74}part+=ch}return out+part};
 const rows=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//CLE Note Local//JP','CALSCALE:GREGORIAN','X-WR-CALNAME:NOTE'];
 for(const s of upcoming(records,now)){
  rows.push('BEGIN:VEVENT','UID:'+hashId(s.key)+'@cle-note.local','DTSTAMP:'+icsStamp(now),'DTSTART:'+icsStamp(s.at),'DTEND:'+icsStamp(s.at+60000),'SUMMARY:'+esc('【CLE '+s.label+'】'+s.title),'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:NOTE・提出期限を確認','TRIGGER:PT0S','END:VALARM','END:VEVENT')
 }
 return rows.concat('END:VCALENDAR','').map(fold).join('\r\n')
}


export function notificationPlan(records,now=Date.now()){
 // iOS keeps a finite pending queue. Reserve the nearest reminders first.
 return JSON.stringify({format:'CLE-Note-Local-Notifications-1',generatedAt:now,reminders:
  upcoming(records,now).slice(0,60).map(stage=>({
   id:hashId(stage.key),at:stage.at,title:stage.title,label:stage.label,dueAt:stage.deadline
  }))
 },null,2);
}
