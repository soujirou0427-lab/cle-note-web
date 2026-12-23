import {dateOk,jdate,hashId,normalizeName,editRecords,academicOk,cleUrl} from './model.mjs';
// Osaka University general academic calendar, FY2026 (verified 2026-12-13).
// Group the break after spring classes with spring until summer starts.
// This is a grouping calendar, NOT a class-day/holiday calendar.
export const TERM_NAMES={spring:'春学期',summer:'夏学期',autumn:'秋学期',winter:'冬学期',first:'春夏学期',second:'秋冬学期',year:'通年'};
const QUARTERS=['spring','summer','autumn','winter'];
export const TERM_KEYS=[...QUARTERS,'first','second'];
const COVERAGE={spring:['spring','first','year'],summer:['summer','first','year'],
 autumn:['autumn','second','year'],winter:['winter','second','year'],
 first:['first','year'],second:['second','year'],year:['year']};
const RANGES={spring:[0,1],summer:[1,2],autumn:[2,3],winter:[3,4],first:[0,2],second:[2,4],year:[0,4]};

export function termIncludes(academic,courseTerm){
 if(academic===''&&courseTerm==='')return true;
 return academicOk(academic)&&academicOk(courseTerm)&&academic.slice(0,4)===courseTerm.slice(0,4)
  &&COVERAGE[academic.slice(5)].includes(courseTerm.slice(5));
}

export function classAcademic(label,year){
 const text=String(label??'').normalize('NFKC').replace(/[\s・･〜~～/／-]/g,'');
 const match=text.match(/^(?:(20\d{2})(?:年度?)?)?(春夏|秋冬|春|夏|秋|冬|通年)(?:学期)?$/);
 if(!match)return null;
 const type={春:'spring',夏:'summer',秋:'autumn',冬:'winter',春夏:'first',秋冬:'second',通年:'year'}[match[2]];
 const result=(match[1]??year)+'-'+type;
 return academicOk(result)?result:null;
}

export function latestCourseYear(state,date=jdate()){
 const known=Object.values(state.records).filter(record=>record.kind==='course').map(detectedAcademic);
 for(const entry of Object.values(state.catalogue??{})){
  const academic=classAcademic(entry.term,'');
  if(academic)known.push(academic);
 }
 const years=known.filter(academicOk).map(value=>Number(value.slice(0,4)));
 return years.length?Math.max(...years):academicYear(date);
}

export function acquisitionAcademic(state,date=jdate()){
 const config=state.localConfig??{}, selected=config.academicScope;
 const year=/^20[0-9]{2}$/.test(config.academicYearScope??'')?Number(config.academicYearScope):latestCourseYear(state,date);
 if(academicOk(selected))return year+'-'+selected.slice(5);
 const current=termForDate(state.records,date);
 if(current?.startsWith(year+'-'))return current;
 const scopes=Object.values(state.records).filter(r=>r.kind==='course').map(detectedAcademic)
  .concat(Object.values(state.catalogue??{}).map(entry=>classAcademic(entry.term,year)));
 const known=[...QUARTERS].reverse().find(key=>scopes.some(scope=>termIncludes(year+'-'+key,scope)));
 return year+'-'+(known??current?.slice(5)??'spring');
}

export function detectedAcademic(course){
 const academic=courseAcademic(course);
 return academicOk(academic)?classAcademic(course.data.term,academic.slice(0,4))??academic:academic;
}
export const courseInTerm=(course,academic)=>termIncludes(academic,detectedAcademic(course));

export function taskInTerm(records,task,academic){
 if(!academicOk(academic))return true;
 const course=records['course:'+task.data.course];
 if(course&&academicOk(detectedAcademic(course)))return courseInTerm(course,academic);
 return !termRange(records,academic)||inAcademic(records,academic,task.data.date);
}

export const CALENDAR_SOURCE='https://www.osaka-u.ac.jp/ja/campus/calendar.html';
const OFFICIAL={'2026':{summer:'2026-06-15',winter:'2026-12-03'}};
export const academicYear=d=>Number(d.slice(0,4))-(d.slice(5,10)<'04-01'?1:0);
export const academicLabel=t=>t===''?'旧版・未分類':academicOk(t)?t.slice(0,4)+'年度 '+TERM_NAMES[t.slice(5)]:'学年暦未設定';
export const courseAcademic=c=>c?.data?.academic||'';
export function calendarFor(records,year){
 const y=String(year),r=records['termcal:'+y];return r?{...r.data,source:'登録済み（確認した日程）'}:OFFICIAL[y]?{...OFFICIAL[y],source:'大阪大学公式学年暦（初期値）'}:null
}
export function termRange(records,term){
 if(!academicOk(term))return null;
 const year=term.slice(0,4),c=calendarFor(records,year);
 const starts=[year+'-04-01',c?.summer,year+'-10-01',c?.winter,String(+year+1)+'-04-01'];
 const [from,to]=RANGES[term.slice(5)];
 return starts[from]&&starts[to]?{start:starts[from],end:starts[to]}:null;
}
export function termForDate(records,date=jdate()){
 if(!dateOk(date))return null;const y=academicYear(date),cal=calendarFor(records,y);if(!cal)return null;
 for(const k of QUARTERS){const term=y+'-'+k,r=termRange(records,term);if(date>=r.start&&date<r.end)return term}
 return null
}
export function inAcademic(records,term,date){if(term==='')return dateOk(date);const r=termRange(records,term);return !!r&&dateOk(date)&&date>=r.start&&date<r.end}
export function academicOptions(records,date=jdate()){
 const y=academicYear(date),years=new Set([y-1,y,y+1,...Object.keys(OFFICIAL).map(Number)]);
 for(const r of Object.values(records)){if(r.kind==='course'&&academicOk(r.data.academic))years.add(+r.data.academic.slice(0,4));if(r.kind==='termcal')years.add(+r.id)}
 return [...years].filter(y=>y>=2000&&y<=2099).sort((a,b)=>b-a).flatMap(y=>[...TERM_KEYS,'year'].map(k=>y+'-'+k))
}
export function attendanceFor(records,course,academic=detectedAcademic(course)){
 return Object.values(records).filter(r=>r.kind==='attendance'&&r.data.course===course.id&&
  (!academic||!termRange(records,academic)||inAcademic(records,academic,r.data.date)));
}
export function matchingCourse(records,academic,c){
 const pool=Object.values(records).filter(r=>r.kind==='course'&&detectedAcademic(r)===academic);
 const byURL=c.url&&cleUrl(c.url)?pool.filter(r=>r.data.url===c.url):[];
 if(byURL.length===1)return byURL[0];
 const exact=c.code?pool.filter(r=>r.data.code===c.code):[];
 if(exact.length===1)return exact[0];
 if(exact.length>1||byURL.length>1)return null;
 const names=pool.filter(r=>normalizeName(r.data.name)===normalizeName(c.name)&&(!c.code||!r.data.code||c.code===r.data.code));
 return names.length===1?names[0]:null
}
export function scopedCourseId(academic,c,origin='koan'){
 const identity=c.code?'code:'+c.code:origin==='cle'?'cle:'+c.id:'name:'+normalizeName(c.name);
 return 'course-'+academic+'-'+hashId(identity)
}
export function cleTermMatches(label,academic){
 if(!academicOk(academic))return null;
 const detected=classAcademic(label,academic.slice(0,4));
 return detected?termIncludes(academic,detected):null;
}
export function applyCleCourses(records,courses,academic){
 if(!academicOk(academic))throw Error('取り込み先の年度・学期を選択してください。');
 const changes=[];let working=records;
 for(const c of courses){
  if(!cleUrl(c.url)||cleTermMatches(c.term,academic)===false)continue;
  const scope=classAcademic(c.term,academic.slice(0,4))??academic;
  const linked=Object.values(working).filter(r=>r.kind==='course'&&detectedAcademic(r)===scope&&r.data.url===c.url);
  const prior=linked.length===1?linked[0]:matchingCourse(working,scope,c);
  const id=prior?.id||scopedCourseId(scope,c,'cle');
  const change={kind:'course',id,data:{name:c.name,url:c.url,term:c.term||prior?.data.term||'',academic:scope,code:c.code||prior?.data.code||'',slots:prior?.data.slots?.length?prior.data.slots:c.slots||[],room:prior?.data.room||'',start:prior?.data.start||'',end:prior?.data.end||'',meetings:prior?.data.meetings||[]}};
  working=editRecords(working,[change]);
 }
 return working
}
// Explicitly copy a curriculum, not a CLE course link, from a prior term.
// For legacy records only, a user can confirm using dates to copy attendance into
// the matching target term. Existing target data is never overwritten.
export function copyCourseToTerm(records,id,target,copyLegacyAttendance=false){
 if(!academicOk(target))throw Error('コピー先の年度・学期を選択してください。');
 const source=records['course:'+id];if(!source)throw Error('元の授業がありません。');
 const from=courseAcademic(source);if(from===target)throw Error('別の学期を選択してください。');
 if(copyLegacyAttendance&&(from||!termRange(records,target)))throw Error('旧版出欠の移行には対象年度の学年暦が必要です。');
 const d=source.data,found=matchingCourse(records,target,d),courseId=found?.id||scopedCourseId(target,d);
 let next=records;
 if(!found){
  const oldSlots=records['settings:'+id]?.data.slots??d.slots;
  next=editRecords(next,[{kind:'course',id:courseId,data:{...d,academic:target,url:'',term:'',slots:oldSlots,meetings:d.meetings.filter(m=>oldSlots.includes(m.slot))}}]);
 }
 if(copyLegacyAttendance){
  const changes=Object.values(records).filter(r=>r.kind==='attendance'&&r.data.course===id&&inAcademic(records,target,r.data.date)&&!next['attendance:'+courseId+':'+r.data.date]).map(r=>({kind:'attendance',id:courseId+':'+r.data.date,data:{...r.data,course:courseId}}));
  next=editRecords(next,changes)
 }
 return next
}

export function attendanceHistory(records,academic,allTerms=false,includeEmpty=false,query=''){
 const latest=new Map(),byCourse=new Map();
 for(const record of Object.values(records)){
  if(record.kind!=='attendance')continue;
  const entries=byCourse.get(record.data.course)??[];
  entries.push(record);
  byCourse.set(record.data.course,entries);
 }
 const courses=Object.values(records).filter(record=>record.kind==='course'&&TERM_KEYS.includes(detectedAcademic(record)?.slice(5))
  &&(record.data.slots.length||records['settings:'+record.id]?.data.slots?.length||byCourse.has(record.id)));
 for(const record of courses){
  const term=detectedAcademic(record),key=term.slice(5);
  if(!latest.has(key)||term>latest.get(key))latest.set(key,term);
 }
 const words=query.normalize('NFKC').toLocaleLowerCase('ja').trim().split(/\s+/).filter(Boolean);
 return courses.filter(course=>{
  const term=detectedAcademic(course);
  const search=(course.data.name+' '+(course.data.code??'')).normalize('NFKC').toLocaleLowerCase('ja');
  return term===latest.get(term.slice(5))&&(allTerms||term.slice(5)===academic?.slice(5))
   &&words.every(word=>search.includes(word));
 }).map(course=>{
  const attendance=byCourse.get(course.id)??[];
  const dates=status=>attendance.filter(record=>record.data.status===status).map(record=>record.data.date).sort().reverse();
  return {name:course.data.name,academic:detectedAcademic(course),late:dates('late'),absent:dates('absent'),present:dates('present')};
 }).filter(row=>includeEmpty||row.late.length||row.absent.length||row.present.length)
   .sort((a,b)=>a.name.localeCompare(b.name,'ja'));
}
