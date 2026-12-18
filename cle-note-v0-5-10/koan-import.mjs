import {days,hashId,normalizeName,timeOk,editRecords,cleUrl,academicOk} from './model.mjs';
import {matchingCourse,scopedCourseId} from './terms.mjs';
export function parseTimetable(text){
 if(typeof text!=='string'||text.length>100000)throw new Error('時間割データが大きすぎます。');
 const rows=[];
 for(const [i,line] of text.trim().split(/\r?\n/).entries()){
  if(!line.trim()||/^曜日\s/.test(line))continue;
  const [day,period,name,room='',start='',end='',code='']=line.split('\t').map(v=>v.trim());
  const d=days.indexOf(day?.replace(/曜日?$|曜$/,'')??'');
  if(d<0||!/^([1-9])(?:限)?$/.test(period||'')||!name||name.length>180||room.length>200||!timeOk(start)||!timeOk(end)||code.length>60)throw new Error((i+1)+'行目を確認してください。曜日・時限・科目名をタブで区切ります。');
  rows.push({name,room,start,end,code,slot:d+'-'+parseInt(period,10)})
 }if(!rows.length||rows.length>200)throw new Error('時間割がありません。');return rows;
}
export function timetableText(rows){return rows.map(r=>[days[+r.slot[0]],r.slot[2],r.name,r.room||'',r.start||'',r.end||'',r.code||''].map(v=>String(v).replace(/[\t\r\n]/g,' ')).join('\t')).join('\n')}
export function applyTimetable(records,rows,academic){
 if(!academicOk(academic))throw Error('取り込み先の年度・学期を選択してください。');
 const changes=[],groups=new Map();
 for(const row of rows){const k=row.code?'code:'+row.code:'name:'+normalizeName(row.name);
  if(!groups.has(k))groups.set(k,[]);groups.get(k).push(row)}
 for(const [k,items] of groups){
  const r=items[0];const prior=matchingCourse(records,academic,r);
  const id=prior?.id||scopedCourseId(academic,r);
  const same=(key)=>[...new Set(items.map(x=>x[key]).filter(Boolean))];
  const room=same('room'),starts=same('start'),ends=same('end');
  changes.push({kind:'course',id,data:{name:r.name,academic,code:r.code||prior?.data.code||'',url:prior?.data.url||'',term:prior?.data.term||'',slots:[...new Set(items.map(x=>x.slot))],room:room.length===1?room[0]:room.join(' / ').slice(0,200)||prior?.data.room||'',start:starts.length===1?starts[0]:starts.length?'':prior?.data.start||'',end:ends.length===1?ends[0]:ends.length?'':prior?.data.end||'',meetings:[...new Map(items.map(x=>[x.slot,{slot:x.slot,room:x.room||'',start:x.start||'',end:x.end||''}])).values()]}});
  // KOAN import intentionally sets official slots, not automatic downloads.
  changes.push({kind:'settings',id,data:{auto:records['settings:'+id]?.data.auto??false,slots:null}});
 }return editRecords(records,changes)
}
