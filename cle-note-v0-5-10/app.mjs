import {nearestClassDate,timetableCells} from './schedule-grid.mjs';
import {taskGroups} from './task-groups.mjs';
import {reserveDay,dayCount} from './frequency.mjs';
import {activationRequestOk,activationConfigured,makeActivationRequest,verifyActivation} from './activation.mjs';
import {CLE,KOAN,days,states,jdate,shiftDay,weekday,cleUrl,feedUrl,localRecords,editRecords,mergeRecords,backup,readBackup,hashId,academicOk} from './model.mjs';
import {parseICS,applyCalendar,reminderICS} from './calendar.mjs';
import {parseTimetable,timetableText,applyTimetable} from './koan-import.mjs';
import {academicYear,academicLabel,academicOptions,calendarFor,termRange,termForDate,inAcademic,courseAcademic,attendanceFor,cleTermMatches,copyCourseToTerm} from './terms.mjs';
import {DirectSession,mergeDirectRecords} from './direct-sync.mjs';
import {qrMatrix} from './qr.mjs';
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
const webRelease='0.5.10';
const prefix='cle-note-invite-v1:'+webRelease;
let state={records:{},localConfig:{},device:{},report:{}},selectedCourse='',selectedSlot='',editing='',week=shiftDay(jdate(),-weekday(jdate())),mode='schedule',busy=false;
let showWeek=false;
let academicView='auto',renderedAcademic=undefined,editingAcademic='',copySource='',cleCandidates=[],lastToday=jdate();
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
const activationStorageKey='cle-note-invite-activation-v1:'+webRelease;
function webAuth(){
 let a;try{a=JSON.parse(localStorage.getItem(activationStorageKey)||'{}')}catch{a={}}
 if(!activationRequestOk(a?.request,'WEB')){a={request:makeActivationRequest('WEB'),code:''};localStorage.setItem(activationStorageKey,JSON.stringify(a))}
 return a
}
async function command(type,fields={}){
 if(pc){const r=await chrome.runtime.sendMessage({type,...fields});if(r?.error)throw Error(r.error);return r}
 if(android){
  const invoke=(type,fields={})=>{const result=JSON.parse(AndroidLocal.command(JSON.stringify({type,...fields})));if(result.error)throw Error(result.error);return result};
  if(['edit','import','koan-import','ics','direct-merge','copy-course'].includes(type)){
   const prior=localRecords(invoke('state').records);
   let next;
   if(type==='edit')next=editRecords(prior,fields.changes);
   if(type==='import')next=mergeRecords(prior,readBackup(fields.text));
   if(type==='koan-import')next=applyTimetable(prior,parseTimetable(fields.text),fields.academic);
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
   case 'import':s.records=mergeRecords(s.records,readBackup(fields.text));break;
   case 'direct-merge':s.records=mergeDirectRecords(s.records,fields.records);break;
   case 'koan-import':s.records=applyTimetable(s.records,parseTimetable(fields.text),fields.academic);break;
   case 'copy-course':s.records=copyCourseToTerm(s.records,fields.id,fields.academic,fields.copyLegacyAttendance);break;
   case 'ics':s.records=applyCalendar(s.records,parseICS(fields.text),false);break;
   case 'feed':if(fields.url&&!feedUrl(fields.url))throw Error('公式CLEドメインの共有URLだけ登録できます。');s.localConfig.feed=fields.url?feedUrl(fields.url):'';s.report.feedError='';s.report.feedAt=0;saveLocal(s);if(!fields.url)break; // fall through to a first explicit direct fetch
   case 'refresh':{
    if(!s.localConfig.feed)throw Error('先に公式共有URLを登録してください。');
    const allowance=reserveDay(s.report,'feed',jdate(),fields.manual!==false);if(!allowance){if(fields.manual!==false)throw Error('本日の課題取得は上限です。明日また確認してください。');return {ok:true};}Object.assign(s.report,allowance);saveLocal(s);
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
const activeAcademic=()=>academicView==='auto'?termForDate(state.records):academicView==='legacy'?'':academicView;
const termClasses=()=>activeAcademic()===null?[]:classes().filter(c=>courseAcademic(c)===activeAcademic());
const weekOf=d=>shiftDay(d,-weekday(d));
function resetWeek(){const a=activeAcademic(),r=termRange(state.records,a);week=weekOf(r&&!inAcademic(state.records,a,jdate())?r.start:jdate());if(r&&!inAcademic(state.records,a,jdate())&&week<r.start&&shiftDay(week,7)<r.end)week=shiftDay(week,7)}
function termSelect(e,desired,includeLegacy=false,includeAuto=false){
 const options=academicOptions(state.records);
 e.replaceChildren(...(includeAuto?[new Option('自動：現在の学期','auto')]:[new Option('年度・学期を選択','')]),...options.map(t=>new Option(academicLabel(t),t)),...(includeLegacy?[new Option('旧版・未分類','legacy')]:[]));
 e.value=desired??'';
 if(desired&&!['auto','legacy'].includes(desired)&&!options.includes(desired))e.value='';
}
function renderTerm(){
 const a=activeAcademic(),r=termRange(state.records,a);
 if(a!==renderedAcademic){renderedAcademic=a;resetWeek()}
 // Re-anchor when the user edits dates such that the displayed week is outside the term.
 if(r&&(week>=r.end||shiftDay(week,6)<r.start))resetWeek();
 termSelect($('academic-view'),academicView,true,true);
 const source=a&&calendarFor(state.records,a.slice(0,4));
 const status=a===null?'今年度の学年暦が未設定です。「学年暦を設定」で登録してください。':a===''?'旧版の記録です。授業の「別の学期へコピー」で対象学期へ移行できます。':academicLabel(a)+(r?' ｜ '+r.start+' ～ '+shiftDay(r.end,-1)+'（'+source.source+'）':' ｜ 学年暦未設定：日付付きの出欠記録は登録後に利用できます。');
 $('term-status').textContent=status;
 $('add-course').disabled=a===null||a==='';$('import-timetable').disabled=a===null||a==='';
 $('prev').disabled=a===null||(!r&&a!=='')||!!r&&shiftDay(week,-1)<r.start;
 $('next').disabled=a===null||(!r&&a!=='')||!!r&&shiftDay(week,7)>=r.end;
 $('today').textContent=academicView==='auto'?'今週':'現在の学期へ';
 $('week-controls').hidden=!showWeek;
 $('week-toggle').setAttribute('aria-pressed',String(showWeek));
 $('week-toggle').textContent=showWeek?'学期のコマ表に戻る':'週ごとに出欠を見る';
}
function selectAcademicView(value){academicView=value;renderedAcademic=undefined;resetWeek();renderSchedule()}
const slots=c=>get('settings',c.id)?.slots??c.data.slots;
const nameOf=id=>get('course',id)?.name||'';
const fmtDate=d=>d.slice(5).replace('-','/');
const stamp=t=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(t));
async function reload(){state=await command('state');state.records=localRecords(state.records);render()}
async function write(changes){await command('edit',{changes});await reload()}
function switchView(v){mode=v;document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!==v);for(const e of document.querySelectorAll('[data-view]')){if(e.dataset.view===v)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current')}render();if(v==='settings')showAcademicYear()}
function courseDialog(id,d,slot=''){
 selectedCourse=id;selectedSlot=slot;$('class-date').value=d;renderCourse();if(!$('course-dialog').open)$('course-dialog').showModal()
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
    const status=showWeek&&get('attendance',course.id+':'+date)?.status;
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
function renderCourse(){
 const c=get('course',selectedCourse);if(!c)return;$('course-name').textContent=c.name;const meeting=c.meetings?.find(m=>m.slot===selectedSlot),room=meeting?.room||c.room,start=meeting?.start||c.start,end=meeting?.end||c.end;$('course-meta').textContent=[room,start&&end?start+'〜'+end:start].filter(Boolean).join(' ・ ')||'教室・時刻未設定';
 const course=state.records['course:'+selectedCourse],a=attendanceFor(state.records,course),term=courseAcademic(course),range=termRange(state.records,term);
 $('course-academic').textContent=academicLabel(term);
 $('class-date').min=range?.start||'';$('class-date').max=range?shiftDay(range.end,-1):'';
 for(const status of ['present','late','absent'])$('total-'+status).textContent=a.filter(x=>x.data.status===status).length+'回';
 const date=$('class-date').value,root=$('attendance-buttons');root.replaceChildren();
 const allowed=inAcademic(state.records,term,date);
 $('attendance-hint').textContent=allowed?'':!range&&term?'学年暦を設定すると出欠を記録できます。':'この学期の日付を選択してください。';
 for(const [status,label] of Object.entries(states)){const b=btn(label,()=>{const actual=$('class-date').value;if(!inAcademic(state.records,term,actual))throw Error('学期内の日付を選択してください。');return write([{kind:'attendance',id:selectedCourse+':'+actual,data:{course:selectedCourse,date:actual,status}}])});b.disabled=!allowed;b.setAttribute('aria-pressed',String((get('attendance',selectedCourse+':'+date)?.status||'clear')===status));root.append(b)}
 $('auto-save').checked=get('settings',selectedCourse)?.auto??false;$('auto-save').disabled=!cleUrl(c.url);
 $('open-course').hidden=!cleUrl(c.url);if(cleUrl(c.url))$('open-course').href=c.url;
}
function fillOptions(e,blank='すべての授業'){const value=e.value;e.replaceChildren(new Option(blank,''));for(const c of classes())e.append(new Option(c.data.name+'（'+academicLabel(courseAcademic(c))+'）',c.id));if([...e.options].some(o=>o.value===value))e.value=value}
function renderTasks(){
 const list=taskGroups(state.records).map(({record,ids,done})=>({...record,ids,done})).sort((a,b)=>(a.data.date+(a.data.time||'23:59')).localeCompare(b.data.date+(b.data.time||'23:59')));
 $('count').textContent=list.filter(r=>!r.done&&r.data.date>=jdate()).length||'';
 const root=$('task-list');root.replaceChildren();const show=list.filter(r=>$('show-done').checked||!r.done);
 if(!show.length){root.append(node('div','課題・予定がありません。CLEから取り込むか、課題を追加してください。','empty'));return}
 for(const r of show){const d=r.data,done=r.done,remaining=Math.round((Date.parse(d.date)-Date.parse(jdate()))/86400000);
 const info=node('div');info.append(node('div',d.title,'row-title'),node('div',[nameOf(d.course),fmtDate(d.date)+' '+(d.time||'時刻未設定'),r.ids.some(id=>id.startsWith('ics-'))&&d.source==='cle'?'CLEとカレンダー':d.source==='cle'?'CLEから取得':d.source==='calendar'?'CLEカレンダー':'個人記録'].filter(Boolean).join(' ・ '),'row-meta'));
 const controls=node('div',undefined,'row-actions');controls.append(node('span',done?'完了・通知対象外':remaining<0?'期限経過':remaining===0?'今日':remaining+'日後','status '+(done?'':remaining<0?'over':remaining<=2?'soon':'')));
 controls.append(btn(done?'未完了に戻す':'完了・対象外',()=>write(r.ids.map(id=>({kind:'done',id,data:{done:!done}})))));
 const row=node('article',undefined,'row');row.append(info,controls);root.append(row)}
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
 $('feed-status').textContent=[c.feed?'URL：登録済み':'URL：未登録',r.feedAt?'最終取得：'+stamp(r.feedAt):'',r.feedError||'','本日の取得 '+dayCount(r,'feed',jdate())+'/2回',c.feed&&r.feedAt&&Date.now()-r.feedAt>36*3600000?'注意：取得結果が36時間以上前です。':''].filter(Boolean).join(' ／ ');
 $('feed-hint').textContent=android?'Android本体が原則1日1回取得します。省電力設定により遅れる場合があります。':pc?'Chrome起動中、原則1日1回取得します。':'この画面を開いた時に1日1回取得を試みます。CLEのCORS制限で失敗する場合があります。バックグラウンド取得は行いません。';
 $('web-calendar-tools').hidden=native||!c.feed;
 $('quick-feed-status').textContent=[c.feed?'URL登録済み':'まだ登録されていません',r.feedAt?'最新取得 '+stamp(r.feedAt):'',r.feedError||'','本日の取得 '+dayCount(r,'feed',jdate())+'/2回'].filter(Boolean).join(' ／ ');
 $('quick-native-notify').hidden=!native;$('quick-web-notify').hidden=native;$('quick-subscribe').disabled=!c.feed;
 $('quick-notify-status').textContent=c.notify?'通知：許可済み':'通知：未設定';$('quick-koan-auto').checked=c.koanAuto===true;
 $('native-reminders').hidden=!native;$('web-reminders').hidden=native;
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
async function importText(kind,text){await command(kind==='ics'?'ics':'import',{text});await reload();msg('記録を取り込みました。')}
globalThis.nativeImport=async(kind,text)=>{try{await importText(kind,text)}catch(e){msg(e.message,true)}};
globalThis.nativeRefresh=()=>reload().catch(e=>msg(e.message,true));
$('file-input').onchange=action(async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>8000000)throw Error('ファイルが大きすぎます。');await importText(importKind,await f.text())});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>switchView(b.dataset.view);
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>b.closest('dialog').close();
$('prev').onclick=()=>{if(!$('prev').disabled){week=shiftDay(week,-7);renderSchedule()}};$('next').onclick=()=>{if(!$('next').disabled){week=shiftDay(week,7);renderSchedule()}};$('today').onclick=()=>selectAcademicView('auto');
$('academic-view').onchange=()=>selectAcademicView($('academic-view').value);
$('term-now').onclick=()=>selectAcademicView('auto');
$('week-toggle').onclick=()=>{showWeek=!showWeek;renderSchedule()};
function showAcademicYear(){const y=$('academic-year').value,c=calendarFor(state.records,y);$('summer-start').value=c?.summer||'';$('winter-start').value=c?.winter||'';$('academic-source').textContent=c?.source||'未登録です。公式学年暦で確認してください。'}
$('academic-year').value=String(academicYear(jdate()));
$('academic-load').onclick=showAcademicYear;$('academic-year').onchange=showAcademicYear;
$('calendar-settings').onclick=()=>{switchView('settings');$('academic-year').value=String(activeAcademic()?.slice(0,4)||academicYear(jdate()));showAcademicYear();$('academic-panel').scrollIntoView({block:'start'})};
$('academic-form').onsubmit=action(async e=>{e.preventDefault();const y=$('academic-year').value;await write([{kind:'termcal',id:y,data:{summer:$('summer-start').value,winter:$('winter-start').value}}]);showAcademicYear();msg(y+'年度の学年暦を保存しました。日付に従って自動で切り替えます。')});
$('copy-course').onclick=()=>{copySource=selectedCourse;const c=state.records['course:'+copySource];$('copy-source').textContent=c.data.name+'（'+academicLabel(courseAcademic(c))+'）';const current=termForDate(state.records);termSelect($('copy-academic'),current!==courseAcademic(c)?current:'');$('copy-old-wrap').hidden=!!courseAcademic(c);$('copy-old').checked=false;$('course-dialog').close();$('copy-dialog').showModal()};
$('copy-form').onsubmit=action(async e=>{e.preventDefault();const target=$('copy-academic').value;await command('copy-course',{id:copySource,academic:target,copyLegacyAttendance:!$('copy-old-wrap').hidden&&$('copy-old').checked});await reload();$('copy-dialog').close();selectAcademicView(target);msg('コピー先の学期を表示しています。元の記録は残っています。')});

$('add-course').onclick=()=>editCourse();$('edit-course').onclick=()=>editCourse(selectedCourse);$('add-slot').onclick=()=>slotRow();
$('class-date').onchange=renderCourse;
$('course-form').onsubmit=action(async e=>{e.preventDefault();const old=get('course',editing)||{},id=editing||'manual-'+(globalThis.crypto?.randomUUID?.()||hashId(Date.now()+':'+Math.random()));
 const meetings=[...new Map([...$('slot-list').children].map(row=>row.readSlot()).map(m=>[m.slot,m])).values()];const slots=meetings.map(m=>m.slot);
 const data={name:$('course-name-input').value.trim(),room:$('course-room').value.trim(),start:$('course-start').value,end:$('course-end').value,academic:editingAcademic,slots,meetings,url:old.url||'',term:old.term||'',code:old.code||''};
 if(!editing&&!academicOk(editingAcademic))throw Error('年度・学期を選んでください。');if(!data.name)throw Error('授業名を入力してください。');await write([{kind:'course',id,data},{kind:'settings',id,data:{auto:get('settings',id)?.auto??false,slots:null}}]);$('edit-dialog').close()});
$('auto-save').onchange=action(async()=>{await write([{kind:'settings',id:selectedCourse,data:{auto:$('auto-save').checked,slots:get('settings',selectedCourse)?.slots??null}}])});
$('open-files').onclick=()=>{$('course-dialog').close();switchView('files');$('file-course').value=selectedCourse;renderFiles()};
$('add-task').onclick=()=>{fillOptions($('task-course'),'授業未設定');$('task-title').value='';$('task-date').value=jdate();$('task-time').value='';$('task-dialog').showModal()};
$('task-form').onsubmit=action(async e=>{e.preventDefault();const id='manual-'+(globalThis.crypto?.randomUUID?.()||hashId(Date.now()+':'+Math.random()));await write([{kind:'task',id,data:{title:$('task-title').value.trim(),course:$('task-course').value,date:$('task-date').value,time:$('task-time').value,url:'',source:'manual',removed:false}}]);$('task-dialog').close()});
$('show-done').onchange=renderTasks;$('file-course').onchange=renderFiles;$('file-search').oninput=renderFiles;
function openTimetable(text=''){termSelect($('timetable-academic'),academicOk(activeAcademic())?activeAcademic():termForDate(state.records));$('timetable-data').value=text;$('timetable-dialog').showModal()}
$('import-timetable').onclick=()=>openTimetable();
$('koan-read').onclick=action(async()=>{const res=await command('koan-read');openTimetable(timetableText(res.rows))});
$('timetable-form').onsubmit=action(async e=>{e.preventDefault();const academic=$('timetable-academic').value;await command('koan-import',{text:$('timetable-data').value,academic});await reload();$('timetable-dialog').close();if(activeAcademic()!==academic)selectAcademicView(academic);msg(academicLabel(academic)+'の時間割を取り込みました。他学期には変更を加えていません。')});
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
  try{await navigator.share({title:'CLEノート 接続コード',text:code})}catch(e){if(e?.name!=='AbortError')directStatus('共有できませんでした。コピーをお使いください。',true)}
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
showAcademicYear();
if(!state.localConfig?.setupDone&&!new URLSearchParams(location.search).get('view'))switchView('setup');
if(typeof window!=='undefined'){
 const dateChanged=()=>{const today=jdate();if(today!==lastToday){lastToday=today;if(academicView==='auto'){renderedAcademic=undefined;resetWeek()}if($('course-dialog').open)$('course-dialog').close();render()}};
 window.addEventListener('focus',dateChanged);
 document.addEventListener('visibilitychange',()=>{dateChanged();if(!native&&!document.hidden&&state.localConfig.feed&&state.report.feedDay!==jdate())void refresh(false).catch(()=>{})});
 setInterval(dateChanged,300000)
}
// Browser-only automatic refresh when opened; no interval polling or background network.
if(!native&&state.localConfig.feed&&state.report.feedDay!==jdate())void refresh(false).catch(()=>{});
