import {dateOk,jdate,hashId,normalizeName,editRecords,academicOk,cleUrl} from './model.mjs';
// Osaka University general academic calendar, FY2026 (verified 2026-12-13).
// Group the break after spring classes with spring until summer starts.
// This is a grouping calendar, NOT a class-day/holiday calendar.
export const TERM_NAMES={spring:'春学期',summer:'夏学期',autumn:'秋学期',winter:'冬学期'};
export const TERM_KEYS=Object.keys(TERM_NAMES);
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
 const year=term.slice(0,4),c=calendarFor(records,year);if(!c)return null;
 const starts=[year+'-04-01',c.summer,year+'-10-01',c.winter,String(+year+1)+'-04-01'];
 const i=TERM_KEYS.indexOf(term.slice(5));return {start:starts[i],end:starts[i+1]}
}
export function termForDate(records,date=jdate()){
 if(!dateOk(date))return null;const y=academicYear(date),cal=calendarFor(records,y);if(!cal)return null;
 for(const k of TERM_KEYS){const term=y+'-'+k,r=termRange(records,term);if(date>=r.start&&date<r.end)return term}
 return null
}
export function inAcademic(records,term,date){if(term==='')return dateOk(date);const r=termRange(records,term);return !!r&&dateOk(date)&&date>=r.start&&date<r.end}
export function academicOptions(records,date=jdate()){
 const y=academicYear(date),years=new Set([y-1,y,y+1,...Object.keys(OFFICIAL).map(Number)]);
 for(const r of Object.values(records)){if(r.kind==='course'&&academicOk(r.data.academic))years.add(+r.data.academic.slice(0,4));if(r.kind==='termcal')years.add(+r.id)}
 return [...years].filter(y=>y>=2000&&y<=2099).sort((a,b)=>b-a).flatMap(y=>TERM_KEYS.map(k=>y+'-'+k))
}
export function attendanceFor(records,course){
 return Object.values(records).filter(r=>r.kind==='attendance'&&r.data.course===course.id&&
  (!courseAcademic(course)||!termRange(records,courseAcademic(course))||inAcademic(records,courseAcademic(course),r.data.date)))
}
export function matchingCourse(records,academic,c){
 const pool=Object.values(records).filter(r=>r.kind==='course'&&courseAcademic(r)===academic);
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
 const text=String(label??'').normalize('NFKC').replace(/\s/g,'');
 const m=text.match(/^(?:(20\d{2})(?:年度?)?)?(春夏|秋冬|春|夏|秋|冬)(?:学期)?$/);
 if(!m||!academicOk(academic))return null;
 if(m[1]&&m[1]!==academic.slice(0,4))return false;
 const key=academic.slice(5),initial=TERM_NAMES[key][0];return m[2].includes(initial)
}
export function applyCleCourses(records,courses,academic){
 if(!academicOk(academic))throw Error('取り込み先の年度・学期を選択してください。');
 const changes=[];let working=records;
 for(const c of courses){
  if(!cleUrl(c.url)||cleTermMatches(c.term,academic)===false)continue;
  const prior=matchingCourse(working,academic,c),id=prior?.id||scopedCourseId(academic,c,'cle');
  const change={kind:'course',id,data:{name:c.name,url:c.url,term:c.term||prior?.data.term||'',academic,code:c.code||prior?.data.code||'',slots:prior?.data.slots?.length?prior.data.slots:c.slots||[],room:prior?.data.room||'',start:prior?.data.start||'',end:prior?.data.end||'',meetings:prior?.data.meetings||[]}};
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
