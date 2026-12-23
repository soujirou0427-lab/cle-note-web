import {applyCleTasks} from './cle-tasks.mjs';
import {koanPastedText} from './koan-paste.mjs';
import {calendarWeekStart,nearestClassDate,timetableCells} from './schedule-grid.mjs';
import {taskGroups} from './task-groups.mjs';
import {reserveDay,reserveRefresh,dayCount} from './frequency.mjs';
import {activationRequestOk,activationConfigured,makeActivationRequest,verifyActivation} from './activation.mjs';
import {CLE,KOAN,days,states,jdate,shiftDay,weekday,cleUrl,feedUrl,localRecords,editRecords,undoAttendance,mergeRecords,backup,readBackup,hashId,academicOk,dateOk} from './model.mjs';
import {parseICS,applyCalendar,reminderICS,notificationPlan,taskDeadline} from './calendar.mjs';
import {parseTimetable,timetableText,planTimetableReplacement,timetableReview,confirmedTimetable} from './koan-import.mjs';
import {TERM_KEYS,TERM_NAMES,acquisitionAcademic,latestCourseYear,courseInTerm,detectedAcademic,taskInTerm,academicYear,academicLabel,academicOptions,calendarFor,termRange,termForDate,inAcademic,courseAcademic,attendanceFor,attendanceHistory,cleTermMatches,copyCourseToTerm} from './terms.mjs';
import {DirectSession,mergeDirectRecords} from './direct-sync.mjs';
import {qrMatrix} from './qr.mjs';
function setupNoteCoverMotion() {
 const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
 const cover = document.getElementById('note-cover');
 const enter = document.getElementById('note-enter');
 const content = document.getElementById('note-content');
 if (!motion || !cover || !enter || !content) return;

 let frame = null;
 function updateCoverFade() {
  frame = null;
  const {top, height} = cover.getBoundingClientRect();
  if (height <= 0) return;
  const progress = Math.min(1, Math.max(0, -top / height));
  const opacity = String(1 - progress * progress * (3 - 2 * progress));
  if (cover.style.getPropertyValue('--note-cover-opacity') !== opacity) {
   cover.style.setProperty('--note-cover-opacity', opacity);
  }
 }
 function requestCoverUpdate() {
  if (motion.matches && frame === null) {
   frame = window.requestAnimationFrame(updateCoverFade);
  }
 }

 window.addEventListener('scroll', requestCoverUpdate, {passive: true});
 window.addEventListener('resize', requestCoverUpdate);
 window.addEventListener('pageshow', requestCoverUpdate);
 motion.addEventListener?.('change', requestCoverUpdate);
 enter.addEventListener('click', event => {
  if (!motion.matches || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

  event.preventDefault();
  content.focus({preventScroll: true});
  content.scrollIntoView({behavior: 'smooth', block: 'start'});
 });
 requestCoverUpdate();
}

setupNoteCoverMotion();

const $=id=>document.getElementById(id);
const pc=!!globalThis.chrome?.runtime?.id;
const android=!!globalThis.AndroidLocal;
const native=pc||android;
if(pc)document.body.classList.add('pc');
if(!native){
 document.body.classList.add('web');
 if(globalThis.isSecureContext&&location.protocol==='https:'&&'serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js').catch(()=>{});
 }
 let installPrompt;
 const install=$('web-install');
 globalThis.addEventListener?.('beforeinstallprompt',event=>{
  event.preventDefault();
  installPrompt=event;
  install.hidden=false;
 });
 globalThis.addEventListener?.('appinstalled',()=>{installPrompt=undefined;install.hidden=true;});
 install.onclick=async()=>{
  const prompt=installPrompt;
  if(!prompt)return;
  installPrompt=undefined;
  install.hidden=true;
  try{await prompt.prompt()}catch{}
 };
}
const webRelease='0.5.35';
const prefix='cle-note-pages-new-admin-v1:'+webRelease;
let state={records:{},localConfig:{},device:{},report:{}},selectedCourse='',selectedSlot='',editing='',week=shiftDay(jdate(),-weekday(jdate())),mode='schedule',busy=false;
let showWeek=true,followCurrentWeek=true,attendanceBusy=false;
let academicView=(()=>{try{const value=localStorage.getItem(prefix+':academic-scope');return academicOk(value)?value:'auto'}catch{return 'auto'}})(),renderedAcademic=undefined,editingAcademic='',copySource='',cleCandidates=[],lastToday=jdate();
let work=Promise.resolve();
const serialize=fn=>{const promise=work.then(fn,fn);work=promise.catch(()=>{});return promise};
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function btn(text,fn,cls){const e=node('button',text,cls);e.type='button';e.onclick=action(fn);return e}
function msg(text,error=false){const e=$('feedback');e.hidden=!text;e.textContent=text;e.classList.toggle('error',error);if(text)e.scrollIntoView({block:'nearest'});}
function action(fn){return async e=>{try{await fn(e)}catch(err){msg(err?.message||'操作できませんでした。',true)}}}
function loadLocal(){
 const fallback={records:{},localConfig:{feed:'',notify:false},device:{},report:{}};
 try{const s=JSON.parse(localStorage.getItem(prefix));if(!s)return fallback;return {...fallback,...s,records:localRecords(s.records)}}catch{return fallback}
}
function saveLocal(s){localStorage.setItem(prefix,JSON.stringify(s));state=s}
const activationStorageKey='cle-note-pages-new-admin-activation-v1:'+webRelease;
function webAuth(){
 let a;try{a=JSON.parse(localStorage.getItem(activationStorageKey) ?? '{}')}catch{a={}}
 if(!activationRequestOk(a?.request,'WEB')){a={request:makeActivationRequest('WEB'),code:''};localStorage.setItem(activationStorageKey,JSON.stringify(a))}
 return a
}
function saveUniversityTasks(records,{items,manual,academic}){
 const term=academicOk(academic)?academic:termForDate(records);
 if(!term)throw Error('今年度の学年暦を設定してください。');
 let next=records;
 for(const item of items.slice(0,200)){
  if(!/^_\d+_\d+$/.test(item?.id)||!Array.isArray(item.tasks))continue;
  const url='https://www.cle.osaka-u.ac.jp/ultra/courses/'+item.id+'/outline';
  const options=Object.values(next).filter(r=>r.kind==='course'&&courseInTerm(r,term));
  let course=options.find(r=>cleUrl(r.data.url)?.pathname===new URL(url).pathname);
  const otherTerm=Object.values(next).some(r=>r.kind==='course'&&cleUrl(r.data.url)?.pathname===new URL(url).pathname);
  if(!course&&manual&&!otherTerm){
   const title=typeof item.title==='string'?item.title.trim().slice(0,180):'';
   const sameName=options.filter(r=>!r.data.url&&title&&r.data.name===title);
   course=sameName.length===1?{...sameName[0],data:{...sameName[0].data,url}}:{
    kind:'course',id:'cle-mobile-'+hashId(term+'|'+item.id),data:{name:title||'CLE授業 '+item.id,url,academic:term,term:'',code:'',slots:[],meetings:[]}
   };
   next=editRecords(next,[course]);
  }
  if(course)next=applyCleTasks(next,course,item.tasks);
 }
 return next;
}
async function command(type,fields={}){
 if(pc){const r=await chrome.runtime.sendMessage({type,...fields});if(r?.error)throw Error(r.error);return r}
 if(android){
  const invoke=(type,fields={})=>{const result=JSON.parse(AndroidLocal.command(JSON.stringify({type,...fields})));if(result.error)throw Error(result.error);return result};
  if(type==='koan-preview')return timetableReview(planTimetableReplacement(
   localRecords(invoke('state').records),fields.text,fields.academic));
  if(['edit','import','koan-import','ics','direct-merge','copy-course','undo-attendance','university-tasks'].includes(type)){
   const prior=localRecords(invoke('state').records);
   let next;
   if(type==='edit')next=editRecords(prior,fields.changes);
   if(type==='undo-attendance')next=undoAttendance(prior,fields);
   if(type==='university-tasks')next=saveUniversityTasks(prior,fields);
   if(type==='import')next=mergeRecords(prior,readBackup(fields.text));
   if(type==='koan-import')next=confirmedTimetable(prior,fields.text,fields.academic,fields.revision);
   if(type==='ics')next=applyCalendar(prior,parseICS(fields.text),false);
   if(type==='direct-merge')next=mergeDirectRecords(prior,fields.records);
   if(type==='copy-course')next=copyCourseToTerm(prior,fields.id,fields.academic,fields.copyLegacyAttendance);
   const records=Object.values(next).filter(r=>!prior[r.kind+':'+r.id]||prior[r.kind+':'+r.id].updated<r.updated);
   return invoke('merge',{records});
  }
  return invoke(type,fields)
 }
 return serialize(async()=>{
  const a=webAuth();
  if(type==='auth-status')return {configured:activationConfigured(),request:a.request,authorized:await verifyActivation(a.request,a.code)};
  if(type==='auth-activate'){
   const code=String(fields.code||'').trim();
   if(!await verifyActivation(a.request,code))throw Error('この端末用の利用許可コードを入力してください。');
   localStorage.setItem(activationStorageKey,JSON.stringify({...a,code}));
   return {configured:true,authorized:true,request:a.request}
  }
  if(!await verifyActivation(a.request,a.code))throw Error('利用認証が必要です。');
  const s=loadLocal();
  switch(type){
   case 'setup-done':s.localConfig.setupDone=true;break;
   case 'sync-claim':{const allowed=reserveDay(s.report,'sync',jdate(),fields.manual===true);if(!allowed)throw Error('本日の同期回数は上限です。明日また接続してください。');Object.assign(s.report,allowed);break;}
   case 'state':return s;
   case 'edit':s.records=editRecords(s.records,fields.changes);break;
   case 'undo-attendance':s.records=undoAttendance(s.records,fields);break;
   case 'import':s.records=mergeRecords(s.records,readBackup(fields.text));break;
   case 'direct-merge':s.records=mergeDirectRecords(s.records,fields.records);break;
   case 'koan-preview':return timetableReview(planTimetableReplacement(s.records,fields.text,fields.academic));
   case 'koan-import':s.records=confirmedTimetable(s.records,fields.text,fields.academic,fields.revision);break;
   case 'copy-course':s.records=copyCourseToTerm(s.records,fields.id,fields.academic,fields.copyLegacyAttendance);break;
   case 'ics':s.records=applyCalendar(s.records,parseICS(fields.text),false);break;
   case 'feed':if(fields.url&&!feedUrl(fields.url))throw Error('公式CLEドメインの共有URLだけ登録できます。');s.localConfig.feed=fields.url?feedUrl(fields.url):'';s.report.feedError='';s.report.feedAt=0;saveLocal(s);if(!fields.url)break; // fall through to a first explicit direct fetch
   case 'refresh':{
    if(!s.localConfig.feed)throw Error('先に公式共有URLを登録してください。');
    const allowance=reserveRefresh(s.report,'feed',jdate(),fields.manual!==false);if(!allowance)return {ok:true};Object.assign(s.report,allowance);saveLocal(s);
    try{const res=await fetch(s.localConfig.feed,{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
     if(!res.ok)throw Error('HTTP error');
     const reader=res.body.getReader(),dec=new TextDecoder();let size=0,txt='';
     for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>8000000){await reader.cancel();throw Error('too large')}txt+=dec.decode(r.value,{stream:true})}
     const parsed=parseICS(txt+dec.decode());s.records=applyCalendar(s.records,parsed,true);s.report.feedAt=Date.now();s.report.feedError=parsed.skipped?'日時不明・繰返し予定を一部除外しました。':'';
    }catch{ s.report.feedError='ブラウザの通信制限等で取得できません。共有URLを標準カレンダーに直接登録するか、CLEから.icsをダウンロードして取り込んでください。'}
    break}
   default:throw Error('この端末では対応していない操作です。');
  }saveLocal(s);return {ok:true}
 })
}
function takeWebInvite(){
 if(native||!globalThis.isSecureContext||location.protocol!=='https:'||!location.hash?.startsWith('#invite='))return '';
 const code=location.hash.slice('#invite='.length);
 try{history.replaceState(history.state,'',location.pathname+location.search)}catch{return ''}
 return /^CLENOTE-OK1-WEB-[0-9a-f]{32}\.[A-Za-z0-9_-]{86}$/.test(code)?code:'';
}
// Fail closed before even attaching regular event handlers.
async function unlockApp(){
 const gate=$('activation-gate'),request=$('activation-request'),message=$('activation-message'),form=$('activation-form');
 const finish=()=>{gate.hidden=true;$('app-nav').hidden=false;$('app-main').hidden=false;$('activation-code').value=''};
 const invite=takeWebInvite();
 let info;
 try{info=await command('auth-status')}catch{message.textContent='この環境では安全な認証情報を保存できません。対応アプリ・HTTPSで開いてください。';return new Promise(()=>{})}
 if(info.authorized){finish();return}
 request.value=info.request||'';
 if(!info.configured){message.textContent='配布用に準備されていません。管理者が発行した配布版を使ってください。';return new Promise(()=>{})}
 form.hidden=false;message.textContent='利用許可コードを受け取ったら入力してください。';
 if(invite){
  try{
   const result=await command('auth-activate',{code:invite});
   if(result.authorized){finish();return}
  }catch{message.textContent='招待リンクを確認できません。この画面で申請したときと同じブラウザで開いてください。';}
 }
 $('activation-copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(request.value);message.textContent='申請コードをコピーしました。管理者にだけ送ってください。'}
  catch{request.focus();request.select();message.textContent='申請コードを選択しました。端末のコピー操作を使ってください。'}
 };
 return new Promise(resolve=>{form.onsubmit=async e=>{
  e.preventDefault();const submit=$('activation-submit');submit.disabled=true;
  try{const result=await command('auth-activate',{code:$('activation-code').value.trim()});
   if(!result.authorized)throw Error('認証に失敗しました。');finish();resolve()
  }catch(err){message.textContent=err?.message||'利用許可コードを確認してください。'}finally{submit.disabled=false}
 }})
}
await unlockApp();
const rows=kind=>Object.values(state.records||{}).filter(r=>r.kind===kind);
const get=(kind,id)=>state.records?.[kind+':'+id]?.data;
const classes=()=>rows('course').sort((a,b)=>a.data.name.localeCompare(b.data.name,'ja'));
let yearPreference='';
try{yearPreference=localStorage.getItem('cle-note-academic-year')||'';}catch{}
const activeAcademic=()=>academicView==='legacy'?'':acquisitionAcademic({
 ...state,localConfig:{...state.localConfig,academicScope:academicView,academicYearScope:yearPreference}
});
const termClasses=()=>activeAcademic()===null?[]:classes().filter(c=>courseInTerm(c,activeAcademic()));
function resetWeek(){
 week=calendarWeekStart(jdate(),termRange(state.records,activeAcademic()));
}
function termSelect(e,desired,includeLegacy=false,includeAuto=false){
 const options=academicOptions(state.records);
 e.replaceChildren(...(includeAuto?[new Option('自動：現在の学期','auto')]:[new Option('年度・学期を選択','')]),...options.map(t=>new Option(academicLabel(t),t)),...(includeLegacy?[new Option('旧版・未分類','legacy')]:[]));
 e.value=desired??'';
 if(desired&&!['auto','legacy'].includes(desired)&&!options.includes(desired))e.value='';
}
function renderTerm(){
 renderTermButtons();
 const a=activeAcademic(),r=termRange(state.records,a);
 if(a!==renderedAcademic){renderedAcademic=a;resetWeek()}
 // Re-anchor when the user edits dates such that the displayed week is outside the term.
 if(r&&(week>=r.end||shiftDay(week,6)<r.start))resetWeek();
 termSelect($('academic-view'),academicOk(academicView)?a:academicView,true,true);
 const source=a&&calendarFor(state.records,a.slice(0,4));
 const status=a===null?'今年度の学年暦が未設定です。「学年暦を設定」で登録してください。':a===''?'旧版の記録です。授業の「別の学期へコピー」で対象学期へ移行できます。':academicLabel(a)+(r?' ｜ '+r.start+' ～ '+shiftDay(r.end,-1)+'（'+(source?.source||'年度・半期の区切り')+'）':' ｜ 学年暦未設定：日付付きの出欠記録は登録後に利用できます。');
 $('term-status').textContent=status;
 $('add-course').disabled=a===null||a==='';$('import-timetable').disabled=a===null||a==='';
 $('prev').disabled=a===null||(!r&&a!=='')||!!r&&shiftDay(week,-1)<r.start;
 $('next').disabled=a===null||(!r&&a!=='')||!!r&&shiftDay(week,7)>=r.end;
 $('today').textContent=r&&!inAcademic(state.records,a,jdate())?'現在の学期へ':'今週';
 $('week-controls').hidden=!showWeek;
 $('week-date').min=r?.start||'';
 $('week-date').max=r?shiftDay(r.end,-1):'';
 $('week-date').value=r&&week<r.start?r.start:week;
 $('week-toggle').setAttribute('aria-pressed',String(showWeek));
 $('week-toggle').textContent=showWeek?'学期のコマ表に戻る':'週ごとに出欠を見る';
}
function renderTermButtons(){
 const academic=activeAcademic(),year=academic?.slice(0,4)||String(latestCourseYear(state));
 for(const input of document.querySelectorAll('[data-academic-year-choice]')){
  if(input!==document.activeElement)input.value=yearPreference;
  input.placeholder='最新 '+latestCourseYear(state);
 }
 for(const group of document.querySelectorAll('[data-term-switch]')){
  if(!group.children.length){
   for(const term of TERM_KEYS){
    const button=btn(TERM_NAMES[term],()=>selectAcademicView((activeAcademic()?.slice(0,4)||String(latestCourseYear(state)))+'-'+term,true));
    button.dataset.term=term;
    group.append(button);
   }
  }
  for(const button of group.children)button.setAttribute('aria-pressed',String(academic===year+'-'+button.dataset.term));
 }
}
function selectAcademicView(value,preserveYear=false){
 if(!preserveYear){
  if(academicOk(value))yearPreference=value.slice(0,4);
  else if(value==='auto')yearPreference='';
 }
 academicView=value;
 renderedAcademic=undefined;
 followCurrentWeek=true;
 resetWeek();
 render();
 if(value!=='legacy'){
  try{localStorage.setItem(prefix+':academic-scope',value);localStorage.setItem('cle-note-academic-year',yearPreference);}catch{}
 }
}
for(const input of document.querySelectorAll('[data-academic-year-choice]')){
 input.onchange=action(()=>{
  const year=input.value.trim();
  if(year&&!/^20[0-9]{2}$/.test(year)){
   input.value=yearPreference;
   throw Error('年度は2000〜2099の西暦4桁で入力してください。');
  }
  yearPreference=year;
  selectAcademicView(academicView==='legacy'?'auto':academicView,true);
 });
}
const slots=c=>get('settings',c.id)?.slots??c.data.slots;
const nameOf=id=>get('course',id)?.name||'';
const fmtDate=d=>d.slice(5).replace('-','/');
const stamp=t=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(t));
async function reload(){state=await command('state');state.records=localRecords(state.records);render()}
async function write(changes){await command('edit',{changes});await reload()}
function switchView(v){mode=v;document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!==v);for(const e of document.querySelectorAll('[data-view]')){if(e.dataset.view===v)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current')}render();if(v==='settings')showAcademicYear()}
const openAttendanceDialogs=new Set();
let attendanceScrollY=0;
function openAttendanceDialog(id){
 const dialog=$(id);
 if(dialog.open)return;
 if(!openAttendanceDialogs.size){
  attendanceScrollY=window.scrollY;
  document.body.style.top=-attendanceScrollY+'px';
  document.documentElement?.classList.add('attendance-root-locked');
  document.body.classList.add('attendance-modal-open');
 }
 openAttendanceDialogs.add(dialog);
 const unlock=()=>{
  openAttendanceDialogs.delete(dialog);
  if(openAttendanceDialogs.size)return;
  document.documentElement?.classList.remove('attendance-root-locked');
  document.body.classList.remove('attendance-modal-open');
  document.body.style.top='';
  window.scrollTo({top:attendanceScrollY,behavior:'instant'});
 };
 try{
  dialog.showModal();
  dialog.addEventListener('close',unlock,{once:true});
 }catch(error){
  unlock();
  throw error;
 }
}
function attendanceDateLabel(date){
 return date.replaceAll('-','/')+'（'+days[weekday(date)]+'）';
}
function courseDialog(id,d,slot=''){
 $('attendance-feedback').textContent='';
 selectedCourse=id;selectedSlot=slot;$('class-date').value=d;renderCourse();openAttendanceDialog('course-dialog')
}
function renderSchedule(){
 renderTerm();
 const all=termClasses(),a=activeAcademic(),range=termRange(state.records,a),today=jdate();
 $('week-label').textContent=showWeek&&(range||a==='')?fmtDate(week)+' 〜 '+fmtDate(shiftDay(week,6)):'';
 $('schedule-empty').hidden=all.length>0;
 if(!all.length)$('schedule-empty').textContent=a===null?'学年暦を設定してください。':a===''?'旧版の授業はありません。':'この学期の時間割はまだありません。KOANで対象学期を表示して取り込むか、＋授業で登録してください。';
 const root=$('calendar');
 root.replaceChildren();
 $('unplaced').replaceChildren();
 if(!all.length)return;

 const layout=timetableCells(all,slots);
 const grid=node('table',undefined,'timetable-grid');
 grid.style.setProperty('--days',layout.days);
 grid.setAttribute('aria-label',showWeek?'週ごとの時間割と出欠':'学期のコマ表');
 const header=grid.createTHead().insertRow();
 const corner=node('th','時限','period-label');
 corner.scope='col';
 header.append(corner);
 for(let day=0;day<layout.days;day++){
  const date=shiftDay(week,day);
  const heading=node('th',days[day],'day-label');
  heading.scope='col';
  if(showWeek){
   heading.append(node('small',fmtDate(date)));
   heading.classList.toggle('current',date===today);
  }
  header.append(heading);
 }
 const body=grid.createTBody();
 for(let period=1;period<=layout.periods;period++){
  const row=body.insertRow(),label=node('th',period+'限','period-label');
  label.scope='row';
  row.append(label);
  for(let day=0;day<layout.days;day++){
   const slot=day+'-'+period,cell=row.insertCell();
   cell.className='slot';
   const date=showWeek?shiftDay(week,day):nearestClassDate(day,range,today);
   if(showWeek&&range&&!inAcademic(state.records,a,date)){
    cell.classList.add('outside');
    continue;
   }
   for(const course of layout.cells.get(slot)||[]){
    const meeting=course.data.meetings?.find(item=>item.slot===slot);
    const room=meeting?.room||course.data.room,start=meeting?.start||course.data.start,end=meeting?.end||course.data.end;
    const button=btn(course.data.name,()=>courseDialog(course.id,date,slot),'course-button');
    button.dataset.palette=String(parseInt(hashId(course.id).slice(0,4),16)%4);
    if(room)button.append(node('small',room,'course-room'));
    if(start)button.append(node('small',end?start+'–'+end:start,'course-time'));
    // The dialog can edit any date. Only this weekly cell's scheduled date controls its badge.
    const entry=showWeek?get('attendance',course.id+':'+date):null;
    const status=entry?.course===course.id&&entry.date===date?entry.status:null;
    if(status&&status!=='clear'){
     button.dataset.status=status;
     button.append(node('small',states[status],'course-status'));
    }
    cell.append(button);
   }
  }
 }
 root.append(grid);
 if(layout.unplaced.length){
  const list=node('div',undefined,'unplaced-list');
  for(const course of layout.unplaced)list.append(btn(course.data.name,()=>courseDialog(course.id,range&&!inAcademic(state.records,a,today)?range.start:today)));
  $('unplaced').append(node('h2','曜日・時限が未設定の授業'),list);
 }
}
async function recordAttendance(course,term,status){
 if(attendanceBusy)return;
 const date=$('class-date').value;
 if(!inAcademic(state.records,term,date))throw Error('学期内の日付を選択してください。');
 const id=course+':'+date,previous=get('attendance',id)?.status||'clear';
 if(previous===status)return;
 attendanceBusy=true;
 renderCourse();
 try{
  await write([{kind:'attendance',id,data:{course,date,status}}]);
  if(selectedCourse===course&&$('class-date').value===date&&$('course-dialog').open){
   $('attendance-feedback').textContent=date.replaceAll('-','/')+' を「'+states[status]+'」にしました。';
  }
 }finally{attendanceBusy=false;renderCourse()}
}
function renderCourse(){
 const c=get('course',selectedCourse);if(!c)return;$('course-name').textContent=c.name;const meeting=c.meetings?.find(m=>m.slot===selectedSlot),room=meeting?.room||c.room,start=meeting?.start||c.start,end=meeting?.end||c.end;$('course-meta').textContent=[room,start&&end?start+'〜'+end:start].filter(Boolean).join(' ・ ')||'教室・時刻未設定';
 const course=state.records['course:'+selectedCourse],term=activeAcademic()??detectedAcademic(course),
  a=attendanceFor(state.records,course,detectedAcademic(course)===term?'':term),range=termRange(state.records,term);
 $('course-academic').textContent=academicLabel(term);
 $('class-date').min=range?.start||'';$('class-date').max=range?shiftDay(range.end,-1):'';
 for(const status of ['present','late','absent'])$('total-'+status).textContent=a.filter(x=>x.data.status===status).length+'回';
 for(const [status,listId,emptyId] of [['late','late-dates','late-none'],['absent','absence-dates','absence-none']]){
  const dates=a.filter(row=>row.data.status===status).map(row=>row.data.date).sort().reverse();
  $(listId).replaceChildren(...dates.map(date=>{
   const item=node('li');
   if(inAcademic(state.records,term,date))item.append(btn(attendanceDateLabel(date),()=>{$('class-date').value=date;renderCourse();$('class-date').focus()}));
   else item.textContent=attendanceDateLabel(date)+'（引き継いだ記録）';
   return item;
  }));
  $(emptyId).hidden=dates.length>0;
 }

 const date=$('class-date').value,root=$('attendance-buttons');
 root.replaceChildren();
 const allowed=inAcademic(state.records,term,date);
 $('class-prev-week').disabled=!dateOk(date)||!inAcademic(state.records,term,shiftDay(date,-7));
 $('class-next-week').disabled=!dateOk(date)||!inAcademic(state.records,term,shiftDay(date,7));
 $('attendance-hint').textContent=allowed?'':!range&&term?'学年暦を設定すると出欠を記録できます。':'この学期の日付を選択してください。';
 for(const [status,label] of Object.entries(states)){
  const b=btn(status==='clear'?'この日の記録を消す':label,()=>recordAttendance(selectedCourse,term,status));
  b.disabled=!allowed||attendanceBusy;
  b.dataset.mark=status;
  b.setAttribute('aria-pressed',String((get('attendance',selectedCourse+':'+date)?.status||'clear')===status));
  root.append(b);
 }
 const oldStatus=get('attendance',selectedCourse+':'+date)?.status||'clear';
 for(const status of ['late','absent']){
  $(status+'-minus').disabled=!allowed||attendanceBusy||oldStatus!==status;
  $(status+'-plus').disabled=!allowed||attendanceBusy||oldStatus===status;
 }
 $('attendance-undo').disabled=!allowed||attendanceBusy||!['late','absent'].includes(oldStatus);
 $('auto-save').checked=get('settings',selectedCourse)?.auto??false;$('auto-save').disabled=!cleUrl(c.url);
 $('open-course').hidden=!cleUrl(c.url);if(cleUrl(c.url))$('open-course').href=c.url;
}
function fillOptions(e,blank='すべての授業'){const value=e.value;e.replaceChildren(new Option(blank,''));for(const c of classes())e.append(new Option(c.data.name+'（'+academicLabel(courseAcademic(c))+'）',c.id));if([...e.options].some(o=>o.value===value))e.value=value}
let taskPeriod='current',taskTransitionTimer;
function renderTasks(){
 const now=Date.now(),groups=taskGroups(state.records).filter(group=>!group.dismissed);
 clearTimeout(taskTransitionTimer);
 if(mode==='tasks'){
  const transitions=groups.map(group=>group.done?group.completedAt+86400000:taskDeadline(group.record));
  const next=transitions.filter(time=>time>now).reduce((first,time)=>Math.min(first,time),Infinity);
  if(Number.isFinite(next))taskTransitionTimer=setTimeout(renderTasks,Math.min(next-now+25,2147483647));
 }
 const list=groups.filter(({record})=>taskInTerm(state.records,record,activeAcademic()))
  .sort((a,b)=>taskDeadline(a.record)-taskDeadline(b.record));
 $('count').textContent=list.filter(({record,done})=>!done&&taskDeadline(record)>now).length||'';
 const expired=groups.filter(({record,done})=>!done&&taskDeadline(record)<=now).sort((a,b)=>taskDeadline(b.record)-taskDeadline(a.record));
 const completed=groups.filter(group=>group.done&&group.completedAt+86400000>now).sort((a,b)=>b.completedAt-a.completedAt);
 for(const period of ['current','expired','completed']){
  $('task-'+period+'-tab').setAttribute('aria-pressed',String(taskPeriod===period));
 }
 $('task-expired-tab').textContent=expired.length?'期限切れ（'+expired.length+'件）':'期限切れ';
 const root=$('task-list');
 root.replaceChildren();
 const current=list.filter(({record,done})=>!done&&taskDeadline(record)>now);
 const display={current,expired,completed}[taskPeriod];
 if(!display.length){
  root.append(node('div',{current:'期限内の課題はありません。',expired:'期限切れの課題はありません。',completed:'24時間以内に取り組み済みにした課題はありません。'}[taskPeriod],'empty'));
 }
 for(const {record,ids,done,official} of display){
  const d=record.data;
  const info=node('div');
  info.append(node('div',d.title,'row-title'),node('div',[nameOf(d.course),fmtDate(d.date)+' '+(d.time||'時刻未設定'),d.source==='cle'?'CLEから取得':d.source==='calendar'?'CLEカレンダー':'個人記録'].filter(Boolean).join(' ・ '),'row-meta'));
  const controls=node('div',undefined,'row-actions');
  if(official)controls.append(node('span','提出・完了確認済み','status'));
  else controls.append(btn(done?'未着手に戻す':'取り組み済みにする',()=>write(ids.map(id=>({kind:'done',id,data:done?{done:false}:{done:true,completedAt:Date.now()}})))));
  if(taskPeriod==='expired')controls.append(btn('消去',()=>write(ids.map(id=>({kind:'done',id,data:{done:true,dismissed:true}})))));
  const row=node('article',undefined,'row');
  row.append(info,controls);root.append(row);
 }
}
for(const period of ['current','expired','completed']){
 $('task-'+period+'-tab').onclick=()=>{taskPeriod=period;renderTasks();};
}
function renderFiles(){
 if(!pc)return;fillOptions($('file-course'));
 const course=$('file-course').value,term=$('file-search').value.toLowerCase(),list=rows('file').filter(r=>(!course||r.data.course===course)&&r.data.name.toLowerCase().includes(term)).sort((a,b)=>b.updated-a.updated);
 const root=$('file-list');root.replaceChildren();$('file-count').textContent=list.length+'件';
 if(!list.length)root.append(node('div','このPCに保存した資料がありません。','empty'));
 for(const r of list){
  const d=r.data,m=state.device?.[r.id],safe=m&&!m.error&&!d.removed;
  const info=node('div');info.append(safe?btn(d.name,()=>chrome.downloads.show(m.downloadId),'file-title row-title'):node('div',d.name,'row-title'),node('div',nameOf(d.course)+' ・ '+fmtDate(d.saved)+(safe?'':' ・ 保存状況を確認'),'row-meta'));
  const control=node('div',undefined,'row-actions');if(safe){control.append(btn('開く',()=>chrome.downloads.open(m.downloadId)),btn('フォルダ',()=>chrome.downloads.show(m.downloadId)))}
  const row=node('article',undefined,'row');row.append(info,control);root.append(row)
 }
}
function renderSettings(){
 const c=state.localConfig||{},r=state.report||{};
 $('feed-status').textContent=[c.feed?'URL：登録済み':'URL：未登録',r.feedAt?'最終取得：'+stamp(r.feedAt):'',r.feedError||'','本日の取得 '+dayCount(r,'feed',jdate())+'回',c.feed&&r.feedAt&&Date.now()-r.feedAt>36*3600000?'注意：取得結果が36時間以上前です。':''].filter(Boolean).join(' ／ ');
 $('feed-hint').textContent=android?'共有カレンダーを確認する時刻はAndroidが決めます。バックグラウンドでは1日1回が目安です。':pc?'Chrome起動中、原則1日1回取得します。':'この画面を開いた時に1日1回取得を試みます。CLEのCORS制限で失敗する場合があります。バックグラウンド取得は行いません。';
 $('android-background-feed').hidden=!android;
 if(android){
  $('background-feed-enabled').checked=c.backgroundFeed!==false;
  $('background-feed-status').textContent=r.backgroundFeedAt
   ? '前回のバックグラウンド取得：'+stamp(r.backgroundFeedAt)
   : '前回のバックグラウンド取得：まだ記録なし';
 }
 $('web-calendar-tools').hidden=native||!c.feed;
 $('quick-feed-status').textContent=[c.feed?'URL登録済み':'まだ登録されていません',r.feedAt?'最新取得 '+stamp(r.feedAt):'',r.feedError||'','本日の取得 '+dayCount(r,'feed',jdate())+'回'].filter(Boolean).join(' ／ ');
 $('quick-native-notify').hidden=!native;$('quick-web-notify').hidden=native;$('quick-subscribe').disabled=!c.feed;
 $('quick-notify-status').textContent=c.notify?'通知：許可済み':'通知：未設定';$('quick-koan-auto').checked=c.koanAuto===true;
 $('native-reminders').hidden=!native;$('web-reminders').hidden=native;
 $('android-cle-auto').checked=c.universityAuto===true;
 if(!android)$('cle-tasks-tab-hint').textContent='このブラウザ版では、iPhone・Androidの専用アプリで直接取り込めます。iPhoneでの設定手順は「設定」の課題の通知にあります。';
 $('notify-status').textContent=c.notify?'端末通知：有効':'端末通知：停止中';
 $('auto-global').checked=!!c.auto;$('cle-status').textContent=r.cleError||(r.cleAt?'資料最終確認：'+stamp(r.cleAt):'まだ資料を確認していません。');$('download-status').textContent=r.downloadError||'';
}
function render(){renderSchedule();renderTasks();renderFiles();renderSettings();if($('course-dialog').open)renderCourse()}
function slotRow(value='0-1',meeting={}){
 const row=node('div',undefined,'slot-editor'),top=node('div'),detail=node('div'),day=node('select'),period=node('select');
 for(let i=0;i<7;i++)day.append(new Option(days[i]+'曜',i));for(let p=1;p<=9;p++)period.append(new Option(p+'限',p));day.value=value[0];period.value=value[2];
 const room=node('input'),start=node('input'),end=node('input');room.placeholder='コマ別教室';room.maxLength=200;start.type='time';end.type='time';room.value=meeting.room||'';start.value=meeting.start||'';end.value=meeting.end||'';
 top.append(day,period,btn('削除',()=>row.remove()));detail.append(room,start,end);row.append(top,detail);row.readSlot=()=>({slot:day.value+'-'+period.value,room:room.value.trim(),start:start.value,end:end.value});$('slot-list').append(row)
}
function editCourse(id=''){editing=id;const d=get('course',id)||{};editingAcademic=id?(d.academic||''):activeAcademic();if(!id&&!academicOk(editingAcademic)){msg('先に年度・学期を選んでください。',true);return}$('course-edit-academic').textContent=academicLabel(editingAcademic);$('course-name-input').value=d.name||'';$('course-room').value=d.room||'';$('course-start').value=d.start||'';$('course-end').value=d.end||'';$('slot-list').replaceChildren();for(const s of get('settings',id)?.slots??d.slots??[])slotRow(s,d.meetings?.find(m=>m.slot===s));if(!id)slotRow();if($('course-dialog').open)$('course-dialog').close();$('edit-dialog').showModal()}
function transfer(name,text,mime){
 if(android){AndroidLocal.exportFile(name,text,mime);return}
 const url=URL.createObjectURL(new Blob([text],{type:mime})),a=node('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
}
let importKind='';
function chooseFile(kind,accept){importKind=kind;const input=$('file-input');input.accept=accept;input.value='';if(android){AndroidLocal.importFile(kind);return}input.click()}
async function importText(kind,text){
 if(kind==='koan'){
  const html=/^\s*</.test(text);
  openTimetable(koanPastedText(html?'':text,html?text:''));
  return;
 }
 await command(kind==='ics'?'ics':'import',{text});await reload();msg('記録を取り込みました。')}
globalThis.nativeImport=async(kind,text)=>{try{await importText(kind,text)}catch(e){msg(e.message,true)}};
globalThis.nativeUniversity=async(kind,raw)=>{
 try{
  const data=JSON.parse(raw);
  if(kind==='koan'){
   if(!data.rows?.length)throw Error('KOANの時間割が見つかりません。');
   openTimetable(timetableText(data.rows,data.academic),data.academic);
   return;
  }
  const batch=kind==='cle-batch',manual=kind==='cle'||batch;
  const items=batch?data.items:manual?[data]:data;
  if(!Array.isArray(items)||!items.some(item=>item?.tasks?.length)){
   msg(manual?'締切を読み取れませんでした。課題詳細、掲示板・お知らせの投稿を展開し、年を含む期限が表示されているか確認してください。':'CLEの直接取得を完了できませんでした。必要に応じて公式画面で再ログインしてください。',true);
   return;
  }
  await command('university-tasks',{items,manual,academic:activeAcademic()});await reload();switchView('tasks');
  msg(batch?'CLEの授業一覧から課題を確認しました。'+(data.partial?' 一部の授業は確認できませんでした。':''):'CLEで表示された課題を確認しました。');
 }catch(error){msg(error.message,true);}
};
globalThis.nativeUniversityRefresh=async()=>{
 if(!android||!state.localConfig?.universityAuto||typeof AndroidLocal.refreshUniversity!=='function')return;
 const term=activeAcademic();
 const courses=classes().filter(course=>courseInTerm(course,term)&&cleUrl(course.data.url)).map(course=>course.data.url);
 if(courses.length)AndroidLocal.refreshUniversity(JSON.stringify(courses.slice(0,12)));
};
globalThis.nativeRefresh=()=>reload().catch(e=>msg(e.message,true));
$('file-input').onchange=action(async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>8000000)throw Error('ファイルが大きすぎます。');await importText(importKind,await f.text())});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>switchView(b.dataset.view);
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>b.closest('dialog').close();
$('prev').onclick=()=>{if(!$('prev').disabled){followCurrentWeek=false;week=shiftDay(week,-7);followCurrentWeek=inAcademic(state.records,activeAcademic(),jdate())&&week===calendarWeekStart(jdate());renderSchedule()}};$('next').onclick=()=>{if(!$('next').disabled){followCurrentWeek=false;week=shiftDay(week,7);followCurrentWeek=inAcademic(state.records,activeAcademic(),jdate())&&week===calendarWeekStart(jdate());renderSchedule()}};$('today').onclick=()=>{
 const academic=activeAcademic(),range=termRange(state.records,academic);
 if(range&&!inAcademic(state.records,academic,jdate())){selectAcademicView('auto');return;}
 followCurrentWeek=true;
 resetWeek();
 renderSchedule();
};
$('academic-view').onchange=()=>selectAcademicView($('academic-view').value);
$('term-now').onclick=()=>selectAcademicView('auto');
$('week-date').onchange=action(()=>{
 const date=$('week-date').value,academic=activeAcademic();
 if(!dateOk(date)||!inAcademic(state.records,academic,date)){
  renderSchedule();
  throw Error('選択中の学期の日付を指定してください。');
 }
 week=calendarWeekStart(date);
 followCurrentWeek=week===calendarWeekStart(jdate());
 showWeek=true;
 renderSchedule();
});
$('week-toggle').onclick=()=>{showWeek=!showWeek;renderSchedule()};
function showAcademicYear(){const y=$('academic-year').value,c=calendarFor(state.records,y);$('summer-start').value=c?.summer||'';$('winter-start').value=c?.winter||'';$('academic-source').textContent=c?.source||'未登録です。公式学年暦で確認してください。'}
$('academic-year').value=String(academicYear(jdate()));
$('academic-load').onclick=showAcademicYear;$('academic-year').onchange=showAcademicYear;
$('calendar-settings').onclick=()=>{switchView('settings');$('academic-year').value=String(activeAcademic()?.slice(0,4)||academicYear(jdate()));showAcademicYear();$('academic-panel').scrollIntoView({block:'start'})};
$('academic-form').onsubmit=action(async e=>{e.preventDefault();const y=$('academic-year').value;await write([{kind:'termcal',id:y,data:{summer:$('summer-start').value,winter:$('winter-start').value}}]);showAcademicYear();msg(y+'年度の学年暦を保存しました。日付に従って自動で切り替えます。')});
$('copy-course').onclick=()=>{copySource=selectedCourse;const c=state.records['course:'+copySource];$('copy-source').textContent=c.data.name+'（'+academicLabel(courseAcademic(c))+'）';const current=termForDate(state.records);termSelect($('copy-academic'),current!==courseAcademic(c)?current:'');$('copy-old-wrap').hidden=!!courseAcademic(c);$('copy-old').checked=false;$('course-dialog').close();$('copy-dialog').showModal()};
$('copy-form').onsubmit=action(async e=>{e.preventDefault();const target=$('copy-academic').value;await command('copy-course',{id:copySource,academic:target,copyLegacyAttendance:!$('copy-old-wrap').hidden&&$('copy-old').checked});await reload();$('copy-dialog').close();selectAcademicView(target);msg('コピー先の学期を表示しています。元の記録は残っています。')});

$('add-course').onclick=()=>editCourse();$('edit-course').onclick=()=>editCourse(selectedCourse);$('add-slot').onclick=()=>slotRow();
for(const status of ['late','absent']){
 $(status+'-plus').onclick=action(async()=>{
  const active=get('attendance',selectedCourse+':'+$('class-date').value)?.status;
  if(active&&active!=='clear'&&active!==status&&!window.confirm('選んだ日の「'+states[active]+'」を「'+states[status]+'」に変更しますか？'))return;
  await recordAttendance(selectedCourse,activeAcademic(),status);
 });
 $(status+'-minus').onclick=action(async()=>{
  if(get('attendance',selectedCourse+':'+$('class-date').value)?.status!==status)return;
  await recordAttendance(selectedCourse,activeAcademic(),'clear');
 });
}
$('attendance-undo').onclick=action(async()=>{
 const course=selectedCourse,date=$('class-date').value;
 if(attendanceBusy||!inAcademic(state.records,activeAcademic(),date))return;
 const id=course+':'+date,current=state.records['attendance:'+id];
 if(!['late','absent'].includes(current?.data.status))return;
 attendanceBusy=true;
 renderCourse();
 try{
  await command('undo-attendance',{id,expected:current.updated,previous:'clear'});
  await reload();
  if(selectedCourse===course&&$('class-date').value===date){
   $('attendance-feedback').textContent=date.replaceAll('-','/')+' の遅刻・欠席を未記録に戻しました。';
  }
 }catch(error){
  $('attendance-feedback').textContent=error.message;
 }finally{attendanceBusy=false;renderCourse()}
});
$('calendar-settings-shortcut').onclick=()=>{
 switchView('settings');
 $('shared-calendar-panel').scrollIntoView({block:'start'});
 $('feed-url').focus({preventScroll:true});
};
$('class-date').onchange=renderCourse;
for(const [id,days] of [['class-prev-week',-7],['class-next-week',7]]){
 $(id).onclick=()=>{
  const date=$('class-date').value;
  if(!dateOk(date))return;
  const target=shiftDay(date,days);
  if(!inAcademic(state.records,activeAcademic(),target))return;
  $('class-date').value=target;
  renderCourse();
 };
}
function renderAttendanceHistory(){
 const term=activeAcademic(),annual=$('attendance-year-all'),includeYear=academicOk(term)&&annual.checked;
 annual.disabled=!academicOk(term);
 const query=$('attendance-history-search').value.trim();
 const rows=attendanceHistory(state.records,term,includeYear,true,query),root=$('attendance-history-list');
 $('attendance-history-term').textContent=includeYear?'6学期の履歴（各学期の最新年度）':(TERM_NAMES[term?.slice(5)]??'学期を選択')+'の最新年度';
 root.replaceChildren();
 for(const row of rows){
  const card=node('details',undefined,'history-course');
  const summary=node('summary',undefined,'history-summary');
  const name=node('span',undefined,'history-name');
  name.append(node('strong',row.name));
  if(includeYear)name.append(node('small',academicLabel(row.academic)));
  const totals=node('span',undefined,'history-counts');
  totals.append(node('span','遅刻 '+row.late.length+'回','history-late'),node('span','欠席 '+row.absent.length+'回','history-absent'));
  summary.append(name,totals);
  const body=node('div',undefined,'history-dates');
  for(const [label,dates] of [['遅刻',row.late],['欠席',row.absent]]){
   const section=node('section');
   section.append(node('h3',label+'した日'));
   if(dates.length){
    const list=node('ul');
    for(const date of dates)list.append(node('li',attendanceDateLabel(date)));
    section.append(list);
   }else section.append(node('p','記録なし'));
   body.append(section);
  }
  card.append(summary,body);
  root.append(card);
 }
 if(!rows.length)root.append(node('p',query?'一致する授業がありません。':'表示する授業がありません。'));
}
$('attendance-year-all').onchange=renderAttendanceHistory;
$('attendance-history-search').oninput=renderAttendanceHistory;
$('attendance-history-open').onclick=()=>{
 $('attendance-year-all').checked=academicOk(activeAcademic());
 $('attendance-history-search').value='';
 renderAttendanceHistory();
 openAttendanceDialog('attendance-history-dialog');
};

$('course-form').onsubmit=action(async e=>{e.preventDefault();const old=get('course',editing)||{},id=editing||'manual-'+(globalThis.crypto?.randomUUID?.()||hashId(Date.now()+':'+Math.random()));
 const meetings=[...new Map([...$('slot-list').children].map(row=>row.readSlot()).map(m=>[m.slot,m])).values()];const slots=meetings.map(m=>m.slot);
 const data={name:$('course-name-input').value.trim(),room:$('course-room').value.trim(),start:$('course-start').value,end:$('course-end').value,academic:editingAcademic,slots,meetings,url:old.url||'',term:old.term||'',code:old.code||''};
 if(!editing&&!academicOk(editingAcademic))throw Error('年度・学期を選んでください。');if(!data.name)throw Error('授業名を入力してください。');await write([{kind:'course',id,data},{kind:'settings',id,data:{auto:get('settings',id)?.auto??false,slots:null}}]);$('edit-dialog').close()});
$('auto-save').onchange=action(async()=>{await write([{kind:'settings',id:selectedCourse,data:{auto:$('auto-save').checked,slots:get('settings',selectedCourse)?.slots??null}}])});
$('open-files').onclick=()=>{$('course-dialog').close();switchView('files');$('file-course').value=selectedCourse;renderFiles()};
$('add-task').onclick=()=>{fillOptions($('task-course'),'授業未設定');$('task-title').value='';$('task-date').value=jdate();$('task-time').value='';$('task-dialog').showModal()};
$('task-form').onsubmit=action(async e=>{e.preventDefault();const id='manual-'+(globalThis.crypto?.randomUUID?.()||hashId(Date.now()+':'+Math.random()));await write([{kind:'task',id,data:{title:$('task-title').value.trim(),course:$('task-course').value,date:$('task-date').value,time:$('task-time').value,url:'',source:'manual',removed:false}}]);$('task-dialog').close()});
$('file-course').onchange=renderFiles;$('file-search').oninput=renderFiles;
function openTimetable(text='',detected=''){
 if(!academicOk(detected)&&text){try{const source=new Set(parseTimetable(text).map(r=>r.sourceAcademic).filter(Boolean));if(source.size===1)detected=[...source][0];}catch{}}
 termSelect($('timetable-academic'),academicOk(detected)?detected:academicOk(activeAcademic())?activeAcademic():termForDate(state.records));$('timetable-data').value=text;if(!$('timetable-dialog').open)$('timetable-dialog').showModal()}
$('import-timetable').onclick=()=>openTimetable();
$('timetable-data').addEventListener('paste',event=>{
 const clipboard=event.clipboardData;
 if(!clipboard)return;
 const html=clipboard.getData('text/html'),plain=clipboard.getData('text/plain');
 if(!html&&!plain.includes('\t'))return;
 try{
  const parsed=koanPastedText(plain,html);
  event.preventDefault();
  $('timetable-data').value=parsed;
  $('timetable-feedback').textContent='読み取った授業と取り込み先の学期を確認してください。';
 }catch(error){
  $('timetable-feedback').textContent=error.message;
 }
});
const directUniversity=android&&typeof AndroidLocal.openUniversity==='function';
$('android-university').hidden=!directUniversity;
$('android-koan-open').hidden=!directUniversity;
$('android-koan-open').onclick=()=>AndroidLocal.openUniversity('koan');
$('android-cle-open').onclick=()=>AndroidLocal.openUniversity('cle');
$('cle-tasks-tab-read').onclick=()=>{
 if(android){AndroidLocal.openUniversity('cle-all');return;}
 switchView('settings');
 const guide=document.querySelector('.iphone-setup-guide');
 if(guide){guide.open=true;guide.scrollIntoView({block:'start'});guide.querySelector('summary').focus();}
};
$('android-cle-auto').onchange=action(async()=>{
 await command('university-auto',{enabled:$('android-cle-auto').checked});
 await reload();
});
$('koan-native-file').hidden=!android;
$('koan-native-file').onclick=()=>chooseFile('koan','.html,.htm,.tsv,.txt');
$('timetable-file').onchange=action(async()=>{
 const input=$('timetable-file'),file=input.files?.[0];
 if(!file)return;
 input.value='';
 if(file.size>2000000)throw Error('時間割ファイルが大きすぎます。');
 const content=await file.text(),html=/\.html?$/i.test(file.name)||/^\s*</.test(content);
 $('timetable-data').value=koanPastedText(html?'':content,html?content:'');
 $('timetable-feedback').textContent='読み取った授業と取り込み先の学期を確認してください。';
});

$('koan-read').onclick=action(async()=>{const res=await command('koan-read');openTimetable(timetableText(res.rows))});
function confirmTimetableReplacement(lines){
 const dialog=$('timetable-overwrite');
 $('timetable-overwrite-details').replaceChildren(...lines.map(line=>node('p',line)));
 dialog.returnValue='cancel';
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>resolve(dialog.returnValue==='replace'),{once:true});
  dialog.showModal();
 });
}
$('timetable-form').onsubmit=action(async e=>{
 e.preventDefault();
 const academic=$('timetable-academic').value,text=$('timetable-data').value;
 const submit=e.submitter??$('timetable-save');
 submit.disabled=true;
 try{
  const review=await command('koan-preview',{text,academic});
  if(review.newYear||review.overwrites||review.removed.length){
   const lines=[
    review.newYear?review.previousYear+'年度から'+academic.slice(0,4)+'年度へ変更します。この学期の旧時間割を入れ替えます。ほかの学期は保持します。':
     academicLabel(academic)+'の時間割を入れ替えます。',
    '取り込み：'+review.count+'科目／上書き：'+review.overwrites+'科目／削除：'+review.removed.length+'科目',
    '出欠：'+review.kept+'件を保持し、'+review.erased+'件を削除します。'+(review.carried?' うち'+review.carried+'件は同じ名前の授業に日付ごと引き継ぎます。':'')
   ];
   if(review.removed.length)lines.push('削除する授業：'+review.removed.slice(0,8).join('、')+(review.removed.length>8?' ほか':''));
   if(!await confirmTimetableReplacement(lines))return;
  }
  await command('koan-import',{text,academic,revision:review.revision});
  await reload();
  $('timetable-dialog').close();
  if(activeAcademic()!==academic)selectAcademicView(academic);
  msg(academicLabel(academic)+'の時間割を保存しました。');
 }finally{submit.disabled=false;}
});

function renderCleCandidates(){const list=$('cle-candidates');list.replaceChildren();const academic=$('cle-academic').value;for(const c of cleCandidates){const label=node('label'),check=node('input'),allowed=cleTermMatches(c.term,academic)!==false;check.type='checkbox';check.value=c.id;check.disabled=!allowed||!academicOk(academic);check.checked=false;label.append(check,node('span',c.name+' ／ '+(c.term||'学期不明')+(allowed?'':'（選択した学期の対象外）')));list.append(label)}}
$('cle-read').onclick=action(async()=>{const r=await command('cle-read');cleCandidates=r.courses.slice(0,200);termSelect($('cle-academic'),academicOk(activeAcademic())?activeAcademic():termForDate(state.records));renderCleCandidates();$('cle-dialog').showModal()});
$('cle-academic').onchange=renderCleCandidates;
$('cle-form').onsubmit=action(async e=>{e.preventDefault();const academic=$('cle-academic').value,ids=[...$('cle-candidates').children].map(x=>x.children[0]).filter(b=>b.checked&&!b.disabled).map(b=>b.value);const r=await command('cle-import',{academic,ids});await reload();$('cle-dialog').close();if(activeAcademic()!==academic)selectAcademicView(academic);msg(academicLabel(academic)+'：'+r.count+'科目を取り込みました。')});
$('auto-global').onchange=action(async()=>{await command('auto',{enabled:$('auto-global').checked});await reload()});
$('scan').onclick=action(async()=>{msg('CLEの資料を確認しています。');await command('scan');await reload();msg('確認が完了しました。')});
$('quick-reopen').onclick=()=>switchView('setup');
$('quick-feed-form').onsubmit=action(async e=>{
 e.preventDefault();
 const input=$('quick-feed-url'),url=input.value.trim(),submit=$('quick-feed-submit');
 if(!url)throw Error('共有URLを入力してください。');
 submit.disabled=true;
 try{
  await command('feed',{url});
  input.value='';
  await reload();
  if(!native&&state.report.feedAt&&!state.report.feedError){
   await command('setup-done');
   await reload();
   switchView('tasks');
   return;
  }
  msg(state.report.feedError||'共有URLを登録しました。取得状況を確認してください。',!!state.report.feedError);
 }finally{submit.disabled=false;}
});
$('quick-notify').onclick=()=> $('notify-on').click();
$('quick-subscribe').onclick=()=> $('subscribe-feed').click();
$('quick-koan').onclick=()=> $('koan-read').click();
 $('quick-koan-auto').onchange=action(async()=>{if(!pc)return;await command('koan-auto',{enabled:$('quick-koan-auto').checked});await reload()});
$('quick-cle').onclick=()=> $('cle-read').click();
$('quick-sync').onclick=()=>{switchView('settings');$('direct-panel').scrollIntoView({block:'start'})};
$('quick-finish').onclick=action(async()=>{await command('setup-done');await reload();switchView('schedule');msg('初期設定を終了しました。「設定」でいつでも変更できます。')});
$('feed-form').onsubmit=action(async e=>{e.preventDefault();const url=$('feed-url').value.trim();if(!url)throw Error('共有URLを入力してください。');$('feed-url').value='';await command('feed',{url});await reload();msg(android?'登録しました。取得結果は設定画面で確認できます。':state.report.feedError||'カレンダーを登録しました。',!android&&!!state.report.feedError)});
if(android)$('background-feed-enabled').onchange=action(async()=>{
 const control=$('background-feed-enabled');
 control.disabled=true;
 try{await command('background-feed',{enabled:control.checked});}
 finally{control.disabled=false;await reload();}
});
$('forget-feed').onclick=action(async()=>{await command('feed',{url:''});await reload();msg('URLを解除しました。取得済みの予定は端末に残ります。')});
async function refresh(manual=true){if(busy)return;busy=true;try{await command('refresh',{manual:manual!==false});await reload();msg(android?'取得を開始しました。設定画面で結果を確認してください。':state.report.feedError||'カレンダーを更新しました。',!android&&!!state.report.feedError)}finally{busy=false}}
$('open-feed').onclick=action(()=>{const u=feedUrl(loadLocal().localConfig.feed);if(!u)throw Error('先にURLを登録してください。');window.open(u,'_blank','noopener,noreferrer')});
$('subscribe-feed').onclick=action(()=>{const u=feedUrl(loadLocal().localConfig.feed);if(!u)throw Error('先にURLを登録してください。');location.href=u.replace(/^https:/,'webcal:')});
$('refresh-feed').onclick=action(refresh);$('refresh-top').onclick=action(refresh);$('import-ics').onclick=()=>chooseFile('ics','.ics,text/calendar,text/plain');
$('notify-on').onclick=action(async()=>{if(pc&&!await chrome.permissions.request({permissions:['notifications']}))throw Error('通知を許可してください。');await command('notify',{enabled:true});await reload()});
$('notify-test').onclick=action(async()=>{await command('test');msg('通知を確認してください。')});
$('notify-off').onclick=action(async()=>{await command('notify',{enabled:false});await reload()});
$('export').onclick=action(()=>transfer('CLE-Note-Backup.json',backup(state.records),'application/json'));
$('import').onclick=()=>chooseFile('import','.json,application/json');
$('export-local-plan').onclick=action(()=>transfer('CLE-Note-Notifications.json',notificationPlan(state.records),'application/json'));
$('export-reminders').onclick=action(()=>transfer('CLE-Note-Reminders.ics',reminderICS(state.records),'text/calendar'));
// Temporary local synchronization; no discovery/signaling service and no background polling.
let direct=null, directBusy=false, qrDetector=null;
const ds=id=>$('direct-'+id);
function directStatus(text,error=false){ds('status').textContent=text;ds('status').classList.toggle('error',error)}
function clearOutput(){ds('output').value='';ds('qr').hidden=true;ds('outbox').hidden=true}
function resetDirect(text='待機中 — 必要なときだけ接続してください。',error=false){
 const old=direct;direct=null;old?.close();directBusy=false;ds('input').value='';clearOutput();
 ds('verifybox').hidden=true;ds('verify').textContent='';ds('confirm').disabled=true;ds('accept').disabled=true;
 ds('offer').disabled=ds('respond').disabled=!(globalThis.RTCPeerConnection&&globalThis.crypto?.subtle);
 directStatus(text,error)
}
function showOutput(code){
 ds('output').value=code;ds('outbox').hidden=false;
 ds('qr').hidden=true;
 // QR is optional: copy/paste works on browsers that lack an integrated scanner.
 try{
  const matrix=qrMatrix(code),canvas=ds('qr'),ctx=canvas.getContext('2d'),size=matrix.length,scale=5;
  canvas.width=(size+8)*scale;canvas.height=canvas.width;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';
  matrix.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale)}));
  canvas.hidden=false
 }catch{}
}
function createDirect(){
 const session=new DirectSession({
  getRecords:async()=>(await command('state')).records,
  claimRound:async manual=>{await command('sync-claim',{manual})},
  apply:async records=>{await command('direct-merge',{records});await reload()},
  onStatus:text=>{if(direct===session)directStatus(text)},
  onVerify:code=>{if(direct!==session)return;ds('verify').textContent=code;ds('verifybox').hidden=false;ds('confirm').disabled=false},
  onDone:({sent,received,final})=>{
   if(direct!==session)return;
   if(final){const text='同期完了：'+stamp(Date.now())+' ／ 送信 '+sent+'件・受信 '+received+'件。次回は必要な時に接続してください。';directStatus(text);setTimeout(()=>{if(direct===session)resetDirect(text)},1600);return;}
   // Both sides explicitly consented to repeated sync while this connection is open.
   clearOutput();ds('input').value='';ds('verifybox').hidden=true;ds('verify').textContent='';
   ds('offer').disabled=ds('respond').disabled=true;ds('accept').disabled=true;ds('confirm').disabled=true;
   directStatus('自動同期中：'+stamp(Date.now())+' ／ 送信 '+sent+'件・受信 '+received+'件。接続が維持される場合、次回は24時間後。');directBusy=false
  },
  onError:e=>{if(direct===session)resetDirect(e.message,true)}
 });
 direct=session;return session
}
async function startDirect(kind){
 if(directBusy)return;
 const input=ds('input').value.trim();
 if(kind==='respond'&&!input){directStatus('PCで作った接続コードを入力してください。',true);return}
 resetDirect();directBusy=true;ds('offer').disabled=ds('respond').disabled=true;
 const s=createDirect();
 try{
  const code=kind==='offer'?await s.offer():await s.respond(input);
  if(direct!==s)return;showOutput(code);
  ds('accept').disabled=kind!=='offer';ds('input').value=''
 }catch(e){if(direct===s)resetDirect(e.message,true)}finally{if(direct===s)directBusy=false}
}
ds('offer').onclick=()=>void startDirect('offer');ds('respond').onclick=()=>void startDirect('respond');
ds('accept').onclick=action(async()=>{
 if(!direct||directBusy)return;const s=direct;directBusy=true;ds('accept').disabled=true;
 try{await s.accept(ds('input').value);ds('input').value='';clearOutput()}catch(e){if(direct===s){directStatus(e.message,true);ds('accept').disabled=false}}
 finally{if(direct===s)directBusy=false}
});
ds('confirm').onclick=action(async()=>{if(!direct)return;ds('confirm').disabled=true;try{await direct.confirm()}catch(e){resetDirect(e.message,true)}});
ds('cancel').onclick=()=>resetDirect('接続を終了しました。');
ds('plain').onclick=action(()=>{if(!direct)return;const code=direct.plain();if(code)showOutput(code)});
ds('copy').onclick=action(async()=>{
 const code=ds('output').value;if(!code)return;
 try{await navigator.clipboard.writeText(code);directStatus('接続コードをコピーしました。相手の端末の入力欄に貼り付けてください。')}
 catch{ds('output').focus();ds('output').select();directStatus('コードを選択しました。端末のコピー操作でコピーしてください。')}
});
if((android&&typeof AndroidLocal.shareCode==='function')||typeof globalThis.navigator?.share==='function'){
 ds('share').hidden=false;ds('share').onclick=action(async()=>{const code=ds('output').value;if(!code)return;
  if(android&&typeof AndroidLocal.shareCode==='function'){AndroidLocal.shareCode(code);return}
  try{await navigator.share({title:'NOTE 接続コード',text:code})}catch(e){if(e?.name!=='AbortError')directStatus('共有できませんでした。コピーをお使いください。',true)}
 })
}
if(!android&&typeof globalThis.BarcodeDetector==='function'&&typeof createImageBitmap==='function'){
 try{
  qrDetector=new BarcodeDetector({formats:['qr_code']});ds('scanqr').hidden=false;
  ds('scanqr').onclick=()=>{ds('qrfile').value='';ds('qrfile').click()};
  ds('qrfile').onchange=action(async e=>{
   const file=e.target.files?.[0];if(!file)return;if(file.size>12000000){directStatus('画像が大きすぎます。',true);return}
   const bitmap=await createImageBitmap(file);try{
    const results=await qrDetector.detect(bitmap);const value=results.find(x=>x.rawValue?.startsWith('CLELOCAL4-'))?.rawValue;
    if(!value)throw Error('接続用のQRを見つけられませんでした。コードを貼り付けてください。');
    ds('input').value=value;directStatus('QRを読み取りました。該当する接続ボタンを押してください。')
   }finally{bitmap.close()}
  })
 }catch{ds('scanqr').hidden=true}
}
resetDirect(globalThis.RTCPeerConnection&&globalThis.crypto?.subtle?'待機中 — 必要なときだけ接続してください。':'この表示環境では直接同期が利用できません。対応するブラウザやJSON受け渡しをお使いください。');
if(typeof window!=='undefined')window.addEventListener('pagehide',()=>direct?.close());
if(pc){chrome.storage.onChanged.addListener(()=>void reload().catch(()=>{}))}
if(new URLSearchParams(location.search).get('view')==='tasks')switchView('tasks');
await reload();
void globalThis.nativeUniversityRefresh();
showAcademicYear();
if(!state.localConfig?.setupDone&&!new URLSearchParams(location.search).get('view'))switchView('setup');
if(typeof window!=='undefined'){
 let calendarTimer;
 const updateCalendar=()=>{
  const today=jdate();
  if(today!==lastToday){
   const crossedWeek=calendarWeekStart(today)!==calendarWeekStart(lastToday);
   lastToday=today;
   if(crossedWeek&&followCurrentWeek)resetWeek();
   render();
  }
  if(mode==='tasks')renderTasks();
  clearTimeout(calendarTimer);
  const midnight=Date.parse(shiftDay(today,1)+'T00:00:00+09:00');
  calendarTimer=setTimeout(updateCalendar,Math.max(100,midnight-Date.now()+50));
 };
 window.addEventListener('focus',updateCalendar);
 window.addEventListener('pageshow',updateCalendar);
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return;
  updateCalendar();
  if(!native&&state.localConfig.feed&&state.report.feedDay!==jdate())void refresh(false).catch(()=>{});
 });
 updateCalendar();
}
// Browser-only automatic refresh when opened; no interval polling or background network.
if(!native&&state.localConfig.feed&&state.report.feedDay!==jdate())void refresh(false).catch(()=>{});
