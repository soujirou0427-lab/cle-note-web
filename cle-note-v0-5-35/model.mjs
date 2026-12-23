export const CLE='https://www.cle.osaka-u.ac.jp/';
export const KOAN='https://koan.osaka-u.ac.jp/';
export const days=['月','火','水','木','金','土','日'];
export const states={present:'出席',late:'遅刻',absent:'欠席',canceled:'休講',clear:'未記録'};
const hosts=new Set(['www.cle.osaka-u.ac.jp','cle.osaka-u.ac.jp']);
export const recordKey = r => r.kind+':'+r.id;
export const jdate=(d=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
export function shiftDay(d,n){return new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)}
export const weekday = d => (new Date(d+'T00:00:00Z').getUTCDay()+6)%7;
export function cleUrl(v){try{const u=new URL(v);return u.protocol==='https:'&&hosts.has(u.hostname)&&!u.username&&!u.password&&!u.port?u:null}catch{return null}}
export function feedUrl(v) {
  if(typeof v!=='string'||v.length>4096) return null;
  try{const u=new URL(v.trim().replace(/^webcals?:\/\//i,'https://'));return cleUrl(u.href)&&!u.hash?u.href:null}catch{return null}
}
const str=(v,n)=>typeof v==='string'&&v.length<=n;
export const dateOk=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export const timeOk=t=>typeof t==='string'&&(t===''||/^([01]\d|2[0-3]):[0-5]\d$/.test(t));
export const academicOk=v=>typeof v==='string'&&/^20[0-9]{2}-(spring|summer|autumn|winter|first|second|year)$/.test(v);
const idok=v=>typeof v==='string'&&/^[\w:.-]{1,200}$/.test(v);
const meta=(d,keys)=>Object.keys(d).every(k=>keys.includes(k));
export function valid(r) {
 if(!r||!idok(r.id)||!Number.isSafeInteger(r.updated)||r.updated<0||r.updated>Date.now()+300000)return false;
 const d=r.data;if(!d||typeof d!=='object'||Array.isArray(d)||JSON.stringify(d).length>6000)return false;
 switch(r.kind){
 case 'course':return meta(d,['name','url','term','academic','code','slots','room','start','end','meetings'])&&(d.academic===undefined||d.academic===''||academicOk(d.academic))&&str(d.name,220)&&(!d.url||!!cleUrl(d.url))&&str(d.url,700)&&str(d.term,100)&&str(d.code,60)&&Array.isArray(d.slots)&&d.slots.length<=20&&d.slots.every(s=>/^[0-6]-[1-9]$/.test(s))&&str(d.room??'',200)&&timeOk(d.start??'')&&timeOk(d.end??'')&&(d.meetings===undefined||Array.isArray(d.meetings)&&d.meetings.length<=20&&d.meetings.every(m=>m&&meta(m,['slot','room','start','end'])&&d.slots.includes(m.slot)&&str(m.room??'',200)&&timeOk(m.start??'')&&timeOk(m.end??'')));
 case 'course-deleted':case 'attendance-deleted':return Object.keys(d).length===0;
 case 'termcal':return /^20[0-9]{2}$/.test(r.id)&&meta(d,['summer','winter'])&&dateOk(d.summer)&&dateOk(d.winter)&&d.summer>=r.id+'-04-02'&&d.summer<r.id+'-10-01'&&d.winter>=r.id+'-10-02'&&d.winter< String(+r.id+1)+'-04-01';
 case 'settings':return meta(d,['auto','slots'])&&typeof d.auto==='boolean'&&(d.slots===null||Array.isArray(d.slots)&&d.slots.length<=20&&d.slots.every(s=>/^[0-6]-[1-9]$/.test(s)));
 case 'attendance':return meta(d,['course','date','status'])&&idok(d.course)&&dateOk(d.date)&&Object.hasOwn(states,d.status);
 case 'task':return meta(d,['title','course','date','time','url','source','removed','room','end'])&&str(d.title,240)&&(!d.course||idok(d.course))&&dateOk(d.date)&&timeOk(d.time)&&str(d.url,700)&&(!d.url||!!cleUrl(d.url))&&(!d.source||['calendar','manual','cle'].includes(d.source))&&(d.removed===undefined||typeof d.removed==='boolean')&&str(d.room??'',200)&&timeOk(d.end??'');
 case 'done':return meta(d,['done','official','dismissed','completedAt'])&&typeof d.done==='boolean'&&(d.official===undefined||typeof d.official==='boolean')&&(d.dismissed===undefined||typeof d.dismissed==='boolean')&&(d.completedAt===undefined||Number.isSafeInteger(d.completedAt)&&d.completedAt>=0);
 case 'file':return meta(d,['name','course','saved','removed','url'])&&str(d.name,240)&&idok(d.course)&&dateOk(d.saved)&&typeof d.removed==='boolean'&&str(d.url,700)&&(!d.url||!!cleUrl(d.url));
 default:return false;
 }
}
export function cleanRecord(r){
 if(!valid(r))return null;
 const {kind,id,updated,data}=r; const d={...data};
 if(kind==='course')Object.assign(d,{academic:d.academic??'',room:d.room??'',start:d.start??'',end:d.end??'',meetings:d.meetings??[]});
 if(kind==='task')Object.assign(d,{source:d.source??'manual',removed:d.removed??false});
 // Do not transfer calendar URL, credentials, local paths, or arbitrary extra fields.
 if(d.url){const u=cleUrl(d.url); d.url=u?u.origin+u.pathname:'';}
 return {kind,id,updated,data:d}
}
function applyDeletions(records){
 for(const [key,record] of Object.entries(records)){
  if(record.kind==='course'){
   if((records['course-deleted:'+record.id]?.updated??-1)>=record.updated)delete records[key];
  }else if(record.kind==='settings'){
   const erased=records['course-deleted:'+record.id];
   if(erased&&erased.updated>=(records['course:'+record.id]?.updated??-1))delete records[key];
  }else if(record.kind==='attendance'){
   if(Math.max(records['attendance-deleted:'+record.id]?.updated??-1,
     records['course-deleted:'+record.data.course]?.updated??-1)>=record.updated)delete records[key];
  }
 }
 return records;
}
export function localRecords(input){
 const out={};
 for(const v of Object.values(input||{})){const r=cleanRecord(v);if(r)out[recordKey(r)]=r;}
 return applyDeletions(out);
}
export function mergeRecords(prior,incoming){
 const out={...localRecords(prior)};
 for(const r of incoming){const v=cleanRecord(r);if(!v)throw new Error('不正な記録が含まれています。');const k=recordKey(v);if(!out[k]||v.updated>out[k].updated)out[k]=v}
 return applyDeletions(out)
}
export function editRecords(prior,changes){
 const out={...localRecords(prior)};
 for(const c of changes){
  const k=recordKey(c),base=c.kind.endsWith('-deleted')?c.kind.slice(0,-8):'';
  const counterpart=base?out[base+':'+c.id]:out[c.kind+'-deleted:'+c.id];
  const courseDeletion=c.kind==='attendance'?out['course-deleted:'+c.data.course]:null;
  const v=cleanRecord({...c,updated:Math.max(Date.now(),(out[k]?.updated??-1)+1,
    (counterpart?.updated??-1)+1,(courseDeletion?.updated??-1)+1)});
  if(!v)throw new Error('入力内容が不正です。');
  if(!base&&out[k]&&JSON.stringify(out[k].data)===JSON.stringify(v.data))continue;
  out[k]=v
 }return applyDeletions(out)
}
export function undoAttendance(records,{id,expected,previous}){
 const current=records['attendance:'+id];
 if(!current||current.updated!==expected)throw Error('この日の記録が変更されたため、取り消せません。');
 if(!Object.hasOwn(states,previous))throw Error('取り消し内容が不正です。');
 return editRecords(records,[{...current,data:{...current.data,status:previous}}]);
}
export function backup(records){
 // Only personal data, with PC-specific auto-save settings excluded: each PC decides separately.
 const all=localRecords(records);
 const payload=Object.values(all).filter(r=>r.kind!=='settings'&&r.kind!=='file').map(r=>{
  if(r.kind!=='course')return r;
  const settings=all['settings:'+r.id];if(!settings?.data.slots)return r;
  return {...r,updated:Math.max(r.updated,settings.updated),data:{...r.data,slots:settings.data.slots,meetings:r.data.meetings.filter(m=>settings.data.slots.includes(m.slot))}}
 });
 return JSON.stringify({format:'CLE-Note-Local',version:2,exported:new Date().toISOString(),records:payload},null,2)
}
export function readBackup(text){
 if(typeof text!=='string'||text.length>8_000_000)throw new Error('ファイルが大きすぎます。');
 let b;try{b=JSON.parse(text)}catch{throw new Error('JSONファイルを選んでください。')}
 if(b?.format!=='CLE-Note-Local'||![1,2].includes(b.version)||!Array.isArray(b.records)||b.records.length>15000||!b.records.every(valid))throw new Error('NOTEのバックアップ形式ではありません。');
 return b.records.filter(r=>!['settings','file'].includes(r.kind))
}
// Stable identifiers shared by the browser and native Android implementation.
export function hashId(s){let a=2166136261,b=0x9e3779b9;for(let i=0;i<s.length;i++){let c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,2246822519)}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')}
export function normalizeName(s){return String(s||'').normalize('NFKC').replace(/\s/g,'').toLowerCase()}
