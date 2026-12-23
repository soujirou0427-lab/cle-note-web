import {days} from './model.mjs';
import {parseTimetable} from './koan-import.mjs';

const cleanKoanCell=value=>String(value||'').normalize('NFKC').replace(/[\t\r\n]+/g,' ').trim();
const koanWeekday=value=>days.indexOf(cleanKoanCell(value).replace(/曜(?:日)?$/,''));
const koanPeriod=value=>cleanKoanCell(value).match(/^(?:第)?\s*([1-9])\s*(?:時限|限)?(?:\s|$)/)?.[1];
const koanInactive=/^[【[]\s*(?:取消|未確定|抽選待ち|落選|履修希望)\s*[】\]]|^(?:未登録|取消済|なし|空き|未選択|[-—])$/;

function gridToText(rows){
 const header=rows.slice(0,8).findIndex(row=>new Set(row.map(koanWeekday).filter(n=>n>=0)).size>=5);
 if(header<0)return '';
 const columns=rows[header].map(koanWeekday), result=[];
 for(const row of rows.slice(header+1)){
  const p=koanPeriod(row[0]);
  if(!p||row.length!==columns.length)continue;
  for(let col=1;col<row.length;col++){
   if(columns[col]<0)continue;
   const lines=String(row[col]).split(/\r?\n/).map(cleanKoanCell).filter(Boolean);
   if(!lines.length||lines.some(line=>koanInactive.test(line)))continue;
   const room=lines.find(line=>/^(?:教室|講義室|教場)[:：\s]|^(?:共|総|文|外|基|理|工)?[A-Z]\d{2,4}[A-Z]?$/.test(line))||'';
   const code=lines.find(line=>/^\d{6,10}$/.test(line))||'';
   const times=lines.join(' ').match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g)||[];
   const name=lines.find(line=>line!==room&&line!==code&&!/^(?:授業時間|時間割コード|教員|担当|\d{1,2}:\d{2})/.test(line))||'';
   if(name)result.push([days[columns[col]],p,name,room.replace(/^(?:教室|講義室|教場)\s*[:：]?\s*/,''),times[0]?.padStart(5,'0')||'',times[1]?.padStart(5,'0')||'',code].join('\t'));
  }
 }
 return result.join('\n');
}

export function koanPastedText(plain,html='',doc=globalThis.document){
 if(plain.length>500000||html.length>2000000)throw Error('時間割のコピーが大きすぎます。');
 const candidates=new Set();
 if(html&&doc){
  // A detached template is inert and is never inserted into the page.
  const template=doc.createElement('template');
  template.innerHTML=html;
  for(const table of template.content.querySelectorAll('table')){
   const rows=Array.from(table.rows,row=>Array.from(row.cells,cell=>{
    for(const br of cell.querySelectorAll('br'))br.replaceWith(doc.createTextNode('\n'));
    for(const block of cell.querySelectorAll('div,p'))block.append(doc.createTextNode('\n'));
    return cell.textContent;
   }));
   const result=gridToText(rows);
   if(result)candidates.add(result);
  }
 }
 if(!candidates.size){
  const result=gridToText(plain.split(/\r?\n/).map(line=>line.split('\t')));
  if(result)candidates.add(result);
 }
 if(candidates.size>1)throw Error('時間割の表を一つだけコピーしてください。');
 const text=[...candidates][0]||plain.trim();
 try{parseTimetable(text);return text}catch{throw Error('時間割表の列を読み取れません。KOANで曜日の見出しごと表をコピーしてください。')}
}
