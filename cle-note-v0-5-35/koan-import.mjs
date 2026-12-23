import {days,hashId,normalizeName,timeOk,editRecords,localRecords,academicOk} from './model.mjs';
import {matchingCourse,scopedCourseId,detectedAcademic,termIncludes,TERM_KEYS} from './terms.mjs';
export function parseTimetable(text){
 if(typeof text!=='string'||text.length>100000)throw new Error('時間割データが大きすぎます。');
 const rows=[];
 for(const [i,line] of text.trim().split(/\r?\n/).entries()){
  if(!line.trim()||/^曜日\s/.test(line))continue;
  const [day,period,name,room='',start='',end='',code='',scope='',sourceAcademic='']=line.split('\t').map(v=>v.trim());
  const d=days.indexOf(day?.replace(/曜日?$|曜$/,'')??'');
  if(d<0||!/^([1-9])(?:限)?$/.test(period||'')||!name||name.length>180||room.length>200||!timeOk(start)||!timeOk(end)||code.length>60||(scope&&!academicOk('2026-'+scope))||(sourceAcademic&&!academicOk(sourceAcademic)))throw new Error((i+1)+'行目を確認してください。曜日・時限・科目名をタブで区切ります。');
  rows.push({name,room,start,end,code,...(scope?{scope}:{}),...(sourceAcademic?{sourceAcademic}:{}),slot:d+'-'+parseInt(period,10)})
 }if(!rows.length||rows.length>200)throw new Error('時間割がありません。');return rows;
}
export function timetableText(rows,sourceAcademic=''){return rows.map(r=>[days[+r.slot[0]],r.slot[2],r.name,r.room||'',r.start||'',r.end||'',r.code||'',r.scope||'',r.sourceAcademic||sourceAcademic].map(v=>String(v).replace(/[\t\r\n]/g,' ')).join('\t')).join('\n')}
function timetableChanges(records,rows,academic){
 if(!academicOk(academic))throw Error('取り込み先の年度・学期を選択してください。');
 const changes=[],groups=new Map();
 for(const row of rows){const k=(row.scope||academic.slice(5))+':'+(row.code?'code:'+row.code:'name:'+normalizeName(row.name));
  if(!groups.has(k))groups.set(k,[]);groups.get(k).push(row)}
 for(const [k,items] of groups){
  const r=items[0],scope=r.scope?academic.slice(0,4)+'-'+r.scope:academic;
  if(rowScopeConflict(academic,scope))continue;
  const pool=Object.values(records).filter(record=>record.kind==='course'&&detectedAcademic(record)===scope);
  const byCode=r.code?pool.filter(record=>record.data.code===r.code):[];
  const byName=pool.filter(record=>normalizeName(record.data.name)===normalizeName(r.name)&&(!r.code||!record.data.code||r.code===record.data.code));
  if(byCode.length>1||(!byCode.length&&byName.length>1))throw Error('同じ授業を一意に確認できません。科目コードを確認してください。');
  const prior=matchingCourse(records,scope,r);
  const id=prior?.id||scopedCourseId(scope,r);
  const same=(key)=>[...new Set(items.map(x=>x[key]).filter(Boolean))];
  const room=same('room'),starts=same('start'),ends=same('end');
  changes.push({kind:'course',id,data:{name:r.name,academic:scope,code:r.code||prior?.data.code||'',url:prior?.data.url||'',term:prior?.data.term||'',slots:[...new Set(items.map(x=>x.slot))],room:room.length===1?room[0]:room.join(' / ').slice(0,200)||prior?.data.room||'',start:starts.length===1?starts[0]:starts.length?'':prior?.data.start||'',end:ends.length===1?ends[0]:ends.length?'':prior?.data.end||'',meetings:[...new Map(items.map(x=>[x.slot,{slot:x.slot,room:x.room||'',start:x.start||'',end:x.end||''}])).values()]}});
  // KOAN import intentionally sets official slots, not automatic downloads.
  changes.push({kind:'settings',id,data:{auto:records['settings:'+id]?.data.auto??false,slots:null}});
 }return changes
}

function rowScopeConflict(selected,scope){
 // A half-year sheet can explicitly label rows as belonging to either quarter.
 const section=selected.slice(5),type=scope.slice(5);
 return !termIncludes(selected,scope)&&!(section==='first'&&['spring','summer'].includes(type))
  &&!(section==='second'&&['autumn','winter'].includes(type))&&section!=='year';
}

export function applyTimetable(records,rows,academic){
 return editRecords(records,timetableChanges(records,rows,academic));
}

export function planTimetableReplacement(input,text,academic,rawRows){
 const records=localRecords(input);
 const rows=rawRows??parseTimetable(text);
 if(!academicOk(academic))throw Error('取り込み先の年度・学期を選んでください。');
 if(!rows.length)throw Error('KOANの時間割が空のため、上書きを停止しました。');
 if(rows.some(row=>row.sourceAcademic&&row.sourceAcademic!==academic))throw Error('KOANで表示した年度・学期と取り込み先を合わせてください。');
 if(rows.some(row=>row.scope&&rowScopeConflict(academic,academic.slice(0,4)+'-'+row.scope)))throw Error('取り込み学期に含まれないコマがあります。KOANで対象学期を選んでください。');
 const semester=academic.slice(5);
 if(!TERM_KEYS.includes(semester))throw Error('春・夏・秋・冬・春夏・秋冬のいずれかを選んでください。');
 const courses=Object.values(records).filter(record=>record.kind==='course');
 const semesterCourses=courses.filter(record=>detectedAcademic(record)?.slice(5)===semester);
 const timetableCourses=semesterCourses.filter(record=>record.data.slots.length||records['settings:'+record.id]?.data.slots?.length);
 const years=timetableCourses.map(detectedAcademic).filter(academicOk).map(term=>term.slice(0,4)).sort();
 const year=academic.slice(0,4),previousYear=years.at(-1);
 if(previousYear&&previousYear>year)throw Error('この学期には新しい年度の時間割があります。最新の年度を選んでください。');
 const newYear=Boolean(previousYear&&previousYear!==year);
 const planned=timetableChanges(records,rows,academic);
 const imported=planned.filter(record=>record.kind==='course');
 const sharedIds=new Set(imported.filter(record=>detectedAcademic(record)!==academic&&records['course:'+record.id]).map(record=>record.id));
 const changes=planned.filter(record=>!sharedIds.has(record.id));
 if(!imported.length)throw Error('対象学期のコマを確認できないため、上書きを停止しました。');
 const target=imported.filter(record=>detectedAcademic(record)===academic);
 if(!target.length&&timetableCourses.length)throw Error('選んだ学期の授業が含まれていないため、既存の記録は維持しました。');
 const targetIds=new Set(target.map(record=>record.id));
 const removed=timetableCourses.filter(record=>!targetIds.has(record.id));
 const removedIds=new Set(removed.map(course=>course.id));
 const affectedIds=new Set([...timetableCourses.map(course=>course.id),...targetIds]);
 const attendance=Object.values(records).filter(record=>record.kind==='attendance'&&affectedIds.has(record.data.course));
 const fromYear=previousYear??year;
 const previous=timetableCourses.filter(record=>detectedAcademic(record).startsWith(fromYear+'-'));
 const groupByName=entries=>{
  const groups=new Map();
  for(const record of entries){
   const name=normalizeName(record.data.name);
   const group=groups.get(name)??[];
   group.push(record);
   groups.set(name,group);
  }
  return groups;
 };
 const previousNames=groupByName(previous),targetNames=groupByName(target);
 const replacements=new Map();
 for(const [name,oldCourses] of previousNames){
  const matching=targetNames.get(name);
  if(oldCourses.length!==1||matching?.length!==1)continue;
  const oldId=oldCourses[0].id,newId=matching[0].id;
  if(oldId!==newId&&removedIds.has(oldId)&&!targetIds.has(oldId))replacements.set(oldId,newId);
 }
 const transferred=[],occupied=new Set(attendance.filter(record=>!removedIds.has(record.data.course)).map(record=>record.id));
 for(const record of attendance){
  if(record.data.status==='clear')continue;
  const replacement=replacements.get(record.data.course);
  if(!replacement)continue;
  const id=replacement+':'+record.data.date;
  if(occupied.has(id))continue;
  occupied.add(id);
  transferred.push({kind:'attendance',id,data:{...record.data,course:replacement}});
 }
 const erasedAttendance=attendance.filter(record=>removedIds.has(record.data.course));
 const revision=hashId(JSON.stringify([academic,rows,previousYear,
  [...courses.filter(record=>affectedIds.has(record.id)),...attendance]
   .map(record=>[record.kind,record.id,record.updated]).sort((a,b)=>String(a).localeCompare(String(b)))]));
 const overlaps=target.filter(record=>timetableCourses.some(course=>course.id===record.id));
 return {
  revision,academic,previousYear,newYear,count:imported.length,overwrites:overlaps.length,
  removed:removed.map(record=>record.data.name),
  erased:erasedAttendance.filter(record=>record.data.status!=='clear').length-transferred.length,
  kept:attendance.filter(record=>!removedIds.has(record.data.course)&&record.data.status!=='clear').length+transferred.length,
  carried:transferred.length,
  apply(){
   const deletions=[...removed.map(record=>({kind:'course-deleted',id:record.id,data:{}})),
    ...erasedAttendance.map(record=>({kind:'attendance-deleted',id:record.id,data:{}}))];
   return editRecords(editRecords(records,deletions),[...changes,...transferred]);
  }
 };
}

export function timetableReview(plan){
 const {apply,...review}=plan;
 return review;
}

export function confirmedTimetable(records,text,academic,revision){
 const plan=planTimetableReplacement(records,text,academic);
 if(plan.revision!==revision)throw Error('確認後に時間割または出欠が変わりました。もう一度確認してください。');
 return plan.apply();
}
