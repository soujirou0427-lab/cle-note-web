import {cleUrl,hashId} from './model.mjs';

export function calendarTaskRef(raw){
 const url=cleUrl(raw);
 if(!url||url.hash)return '';
 const ultra=url.pathname.match(/^\/ultra\/courses\/([\w-]+)\/(?:outline\/)?(?:assessment|content|peek)\/(_\d+_\d+)(?:\/(?:overview|details))?\/?$/);
 if(ultra)return 'cle-'+hashId(ultra[1]+':'+ultra[2]);
 if(url.pathname!=='/webapps/assignment/uploadAssignment')return '';
 const course=url.searchParams.get('course_id'),item=url.searchParams.get('content_id');
 return /^_\d+_\d+$/.test(course)&&/^_\d+_\d+$/.test(item)?'cle-'+hashId(course+':'+item):'';
}

const calendarId=id=>id.match(/^(ics-[0-9a-f]{16})(?:-(cle-[0-9a-f]{16}))?$/);
const signature=({title,date,time})=>JSON.stringify([title.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase(),date,time]);
const add=(index,key,value)=>{
 const values=index.get(key)||[];
 values.push(value);
 index.set(key,values);
};

export function taskGroups(records){
 const active=Object.values(records||{}).filter(r=>r.kind==='task'&&!r.data.removed);
 const direct=new Map(active.filter(r=>r.data.source==='cle').map(r=>[r.id,{record:r,ids:[r.id]}]));
 const calendars=new Map(), groups=[], cleMatches=new Map(), calendarMatches=new Map();
 for(const r of active){
  if(r.data.source==='cle')continue;
  if(r.data.source!=='calendar'){groups.push({record:r,ids:[r.id]});continue;}
  const parsed=calendarId(r.id),base=parsed?.[1]||r.id;
  const entry=calendars.get(base);
  const ref=parsed?.[2]||calendarTaskRef(r.data.url);
  // An upgraded import keeps the same UID prefix; the old ID remains an alias.
  if(!entry||r.id!==base)calendars.set(base,{record:r,ids:[...new Set([r.id,base])],ref});
 }
 for(const entry of calendars.values()){
  const official=direct.get(entry.ref);
  if(official){official.ids.push(...entry.ids);continue;}
  if(!entry.ref)add(calendarMatches,signature(entry.record.data),entry);
  groups.push(entry);
 }
 for(const entry of direct.values())add(cleMatches,signature(entry.record.data),entry);
 const hidden=new Set();
 for(const [key,entries] of calendarMatches){
  const matches=cleMatches.get(key);
  // When the feed has no item link, only a unique full deadline and title can match.
  if(entries.length!==1||matches?.length!==1||matches[0].ids.length!==1)continue;
  const [entry]=entries, [official]=matches;
  if(entry.record.data.course&&entry.record.data.course!==official.record.data.course)continue;
  official.ids.push(...entry.ids);
  hidden.add(entry);
 }
 return [...direct.values(),...groups.filter(g=>!hidden.has(g))].map(group=>{
  const completed=group.ids.map(id=>records['done:'+id]).filter(Boolean)
   .sort((a,b)=>b.updated-a.updated||Number(b.data.done)-Number(a.data.done))[0];
  return {...group,done:completed?.data.done===true};
 });
}
