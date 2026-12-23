import {backup,cleanRecord,valid,localRecords,recordKey} from './model.mjs';

const SYNC_TAG='CLELOCAL4', MAX_CODE=65536, MAX_SDP=32000, MAX_STREAM=8000000, MAX_RECORDS=15000, CHUNK=8192;
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const allowedKinds=new Set(['course','attendance','task','done','termcal','course-deleted','attendance-deleted']);
const syncKeyOk=k=>typeof k==='string'&&/^(course|attendance|task|done|termcal|course-deleted|attendance-deleted):[\w:.-]{1,200}$/.test(k);
const hexBytes=a=>[...a].map(v=>v.toString(16).padStart(2,'0')).join('');
const later=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fail(text){throw new Error(text)}
function randomHex(n){return hexBytes(crypto.getRandomValues(new Uint8Array(n)))}
async function digest(s){return hexBytes(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))))}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=0x4000)s+=String.fromCharCode(...bytes.subarray(i,i+0x4000));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function unb64(s,max){
 if(typeof s!=='string'||s.length>Math.ceil(max*4/3)+4||!/^[A-Za-z0-9_-]*$/.test(s)||s.length%4===1)fail('接続データの形式が不正です。');
 let raw;try{raw=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice(0,(4-s.length%4)%4))}catch{fail('接続データの形式が不正です。')}
 if(raw.length>max)fail('接続データが大きすぎます。');
 return Uint8Array.from(raw,c=>c.charCodeAt(0))
}
async function streamBytes(stream,limit){
 const reader=stream.getReader(),parts=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>limit){await reader.cancel();fail('接続コードが大きすぎます。')}parts.push(value)}}finally{reader.releaseLock()}
 const out=new Uint8Array(n);let p=0;for(const part of parts){out.set(part,p);p+=part.length}return out
}
// An SDP code is a short-lived signaling message, not a record/credential. Accept only a data
// channel with local/private host ICE candidates, never audio/video, STUN or TURN candidates.
function localAddress(a){
 if(/^[a-z0-9-]{1,80}\.local$/i.test(a))return true;
 const ip=a.split('.').map(Number);
 if(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(a)&&ip.every(n=>n<=255&&n>=0)){
  return ip[0]===10||ip[0]===127||(ip[0]===192&&ip[1]===168)||(ip[0]===172&&ip[1]>=16&&ip[1]<=31)||(ip[0]===169&&ip[1]===254)
 }
 return /^[\da-f:]+$/i.test(a)&&a.includes(':')&&(/^(?:fc|fd|fe[89ab])/i.test(a)||a==='::1')
}
function candidateOk(line){
 const p=line.trim().split(/\s+/);
 return p.length>=8&&p[6]==='typ'&&p[7]==='host'&&['udp','tcp'].includes(p[2].toLowerCase())&&localAddress(p[4])&&/^\d{1,5}$/.test(p[5])&&+p[5]>0&&+p[5]<=65535
}
export function inspectSDP(input,filter=false){
 if(typeof input!=='string'||input.length>MAX_SDP||/[^\x09\x0a\x0d\x20-\x7e]/.test(input))fail('接続情報が不正です。');
 const lines=input.trim().split(/\r?\n/),media=lines.filter(x=>x.startsWith('m='));
 if(lines[0]!=='v=0'||media.length!==1||!/^m=application \d+ (?:UDP\/DTLS\/SCTP webrtc-datachannel|DTLS\/SCTP \d+)$/i.test(media[0]))fail('データ同期専用の接続ではありません。');
 if(lines.some(l=>/^a=(?:rtpmap|ssrc|msid|extmap|remote-candidates):/i.test(l)))fail('メディア通信を含む接続は許可しません。');
 const fp=[...new Set(lines.filter(x=>/^a=fingerprint:/i.test(x)).map(l=>l.match(/^a=fingerprint:sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i)?.[1].toLowerCase()))];
 if(fp.length!==1||!fp[0])fail('暗号化の確認に必要な接続情報がありません。');
 const candidates=lines.filter(l=>/^a=candidate:/i.test(l)),good=candidates.filter(candidateOk);
 if(!good.length)fail('同じWi-Fiの接続候補を取得できませんでした。両端末のネットワークをご確認ください。');
 if(!filter&&good.length!==candidates.length)fail('ローカルネットワーク以外の接続候補は使用できません。');
 // The connection line is a fallback for the candidate, not a new connection path.
 // Block external addresses in it as well, allowing standard zero placeholders.
 for(const l of lines.filter(l=>l.startsWith('c='))){
  const addr=l.trim().split(/\s+/).at(-1);
  if(addr!=='0.0.0.0'&&addr!=='::'&&!localAddress(addr))fail('ローカルネットワーク以外の接続は許可しません。')
 }
 const sdp=lines.filter(l=>!/^a=candidate:/i.test(l)||candidateOk(l)).join('\r\n')+'\r\n';
 return {sdp,fingerprint:fp[0]}
}
export async function encodeSyncCode({type,session,expires,sdp}){
 const payload=encoder.encode(JSON.stringify({v:4,type,session,expires,sdp}));
 let mode='r',bytes=payload;
 if(typeof CompressionStream==='function'){
  try{const c=await streamBytes(new Blob([payload]).stream().pipeThrough(new CompressionStream('deflate')),MAX_CODE);if(c.length<payload.length){bytes=c;mode='z'}}catch{}
 }
 return SYNC_TAG+'-'+mode+'-'+b64(bytes)
}
export async function decodeSyncCode(raw,expected,now=Date.now()){
 const code=String(raw??'').replace(/\s/g,'');
 if(code.startsWith('CLELOCAL1-')||code.startsWith('CLELOCAL2-')||code.startsWith('CLELOCAL3-'))fail('旧版の接続コードです。両方をv0.5.1へ更新してから同期してください。');
 if(code.length>MAX_CODE||!code.startsWith(SYNC_TAG+'-'))fail('NOTEの接続コードを入力してください。');
 const mode=code.slice(SYNC_TAG.length+1,SYNC_TAG.length+2);
 if(!['r','z'].includes(mode)||code[SYNC_TAG.length+2]!=='-')fail('接続コードの形式が不正です。');
 let data=unb64(code.slice(SYNC_TAG.length+3),MAX_SDP+1024);
 if(mode==='z'){
  if(typeof DecompressionStream!=='function')fail('この端末では圧縮コードを読めません。接続元で「非圧縮コード」を選んでください。');
  try{data=await streamBytes(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')),MAX_SDP+1024)}catch{fail('接続コードを読み取れませんでした。')}
 }
 let obj;try{obj=JSON.parse(decoder.decode(data))}catch{fail('接続コードの形式が不正です。')}
 if(!obj||Object.keys(obj).sort().join(',')!=='expires,sdp,session,type,v'||obj.v!==4||obj.type!==expected||!/^[a-f0-9]{32}$/.test(obj.session??'')||!Number.isSafeInteger(obj.expires))fail('対応する接続コードではありません。');
 if(obj.expires<=now||obj.expires>now+10*60*1000+300000)fail('接続コードの期限が切れたか、端末の時刻がずれています。最初からやり直してください。');
 const parsed=inspectSDP(obj.sdp);
 return {...obj,sdp:parsed.sdp,fingerprint:parsed.fingerprint}
}
export function encodePlainCode(obj){return SYNC_TAG+'-r-'+b64(encoder.encode(JSON.stringify({v:4,type:obj.type,session:obj.session,expires:obj.expires,sdp:obj.sdp})))}
export async function verificationCode(session,offerFingerprint,answerFingerprint){
 const val=(await digest('CLE-NOTE-DIRECT-v4|'+session+'|'+offerFingerprint+'|'+answerFingerprint)).slice(0,12).toUpperCase();
 return val.match(/.{4}/g).join('-')
}
export function canonical(v){
 if(v===null||typeof v!=='object')return JSON.stringify(v);
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'
}
function directRecord(r){
 const clean=cleanRecord(r);if(!clean||!allowedKinds.has(clean.kind))return null;
 // Never transmit even a CLE link path. Preserve those links on the receiving device.
 if(clean.kind==='course'||clean.kind==='task')clean.data={...clean.data,url:''};
 return clean
}
export function syncSnapshot(records){
 const rows=JSON.parse(backup(records)).records.map(directRecord).filter(Boolean);
 if(rows.length>MAX_RECORDS||encoder.encode(JSON.stringify(rows)).length>MAX_STREAM)fail('同期対象が大きすぎます。JSONでのバックアップをご利用ください。');
 return rows
}
export async function makeInventory(rows){
 const result=[];
 for(let i=0;i<rows.length;i+=64){
  const part=await Promise.all(rows.slice(i,i+64).map(async r=>[recordKey(r),r.updated,await digest(canonical(r))]));
  result.push(...part)
 }return result.sort((a,b)=>a[0].localeCompare(b[0]))
}
function checkInventory(list){
 if(!Array.isArray(list)||list.length>MAX_RECORDS)fail('同期情報の形式が不正です。');
 const map=new Map();for(const a of list){
  if(!Array.isArray(a)||a.length!==3||!syncKeyOk(a[0])||!Number.isSafeInteger(a[1])||a[1]<0||a[1]>Date.now()+300000||!/^[a-f0-9]{64}$/.test(a[2])||map.has(a[0]))fail('同期情報を確認できませんでした。');
  map.set(a[0],a)
 }return map
}
function shouldSend(a,b){return !b||a[1]>b[1]||(a[1]===b[1]&&a[2]!==b[2])}
export function selectDelta(rows,inventory,remote){
 const theirs=checkInventory(remote),mine=new Map(inventory.map(a=>[a[0],a]));
 return rows.filter(r=>shouldSend(mine.get(recordKey(r)),theirs.get(recordKey(r))))
}
function validateIncoming(rows){
 if(!Array.isArray(rows)||rows.length>MAX_RECORDS||encoder.encode(JSON.stringify(rows)).length>MAX_STREAM)fail('受信記録の形式が不正です。');
 const seen=new Set();
 for(const r of rows){
  if(!r||Object.keys(r).sort().join(',')!=='data,id,kind,updated'||!valid(r)||!allowedKinds.has(r.kind)||(['course','task'].includes(r.kind)&&r.data.url!=='')||seen.has(recordKey(r)))fail('受信記録に許可されていないデータがあります。');
  seen.add(recordKey(r))
 }
 return rows
}
async function validateDelta(rows,remoteManifest,localManifest){
 validateIncoming(rows);
 const their=checkInventory(remoteManifest),ours=checkInventory(localManifest);
 const expected=new Map([...their].filter(([k,a])=>shouldSend(a,ours.get(k))));
 const arrived=await makeInventory(rows);
 if(expected.size!==arrived.length)fail('記録の一部を受信できませんでした。');
 for(const a of arrived){const b=expected.get(a[0]);if(!b||a[1]!==b[1]||a[2]!==b[2])fail('受信した記録の検証に失敗しました。')}
}
export function mergeDirectRecords(prior,incoming){
 const out=localRecords(prior);
 validateIncoming(incoming);
 for(const raw of incoming){
  const r=directRecord(raw),k=recordKey(r),old=out[k];
  if(old&&r.updated<old.updated)continue;
  if(old&&r.updated===old.updated){
   const a=canonical(r),b=canonical(directRecord(old));if(a<=b)continue;
   // Equal millisecond conflicts are sorted deterministically and advanced so native storage
   // also accepts the winner. A future-skewed timestamp is still bounded by validation.
   r.updated=Math.min(Date.now()+300000,Math.max(r.updated+1,Date.now()));if(r.updated<=old.updated)fail('端末の時刻設定を確認してから同期してください。')
  }
  if(old&&['course','task'].includes(r.kind))r.data.url=old.data.url||'';
  out[k]=r
 }return localRecords(out)
}
// Data-channel framing: 8 KiB UTF-8 chunks, ordered messages, hard stream-size bounds.
// No application records are emitted until each side has consented.
export class SyncProtocol{
 constructor({send,getRecords,apply,onDone=()=>{},onError=()=>{},onStatus=()=>{}}){
  Object.assign(this,{send,getRecords,apply,onDone,onError,onStatus});
  this.localReady=false;this.remoteReady=false;this.started=false;this.closed=false;this.done=false;
  this.receiving=null;this.inventoryReceived=false;this.recordsReceived=false;this.sentRecords=false;this.peerAck=false;this.ownAck=false;this.tx=Promise.resolve();this.rx=Promise.resolve();this.rxCount=0
 }
 stop(){this.closed=true;this.receiving=null}
 error(e){if(this.closed)return;this.stop();this.onError(e instanceof Error?e:new Error('同期に失敗しました。'))}
 queue(fn){const next=this.tx.then(async()=>{if(this.closed)fail('接続が終了しました。');await fn()});this.tx=next.catch(()=>{});return next}
 frame(o){return this.queue(()=>this.send(JSON.stringify(o)))}
 async confirm(){
  if(this.closed||this.localReady)return;
  this.localReady=true;
  await this.frame({k:'ready'});this.start()
 }
 start(){
  if(this.closed||!this.localReady||!this.remoteReady||this.started)return;
  this.started=true;this.onStatus('変更された記録を確認しています…');
  this.snapshot=Promise.resolve().then(async()=>{const rows=syncSnapshot(await this.getRecords());return {rows,inventory:await makeInventory(rows)}});
  this.snapshot.then(s=>this.sendStream('inventory',s.inventory)).catch(e=>this.error(e))
 }
 sendStream(stream,value){
  const bytes=encoder.encode(JSON.stringify(value));if(bytes.length>MAX_STREAM)fail('同期データが大きすぎます。');
  const parts=Math.ceil(bytes.length/CHUNK);
  return this.queue(async()=>{
   await this.send(JSON.stringify({k:'begin',stream,bytes:bytes.length,parts}));
   for(let i=0;i<parts;i++){if(this.closed)fail('接続が終了しました。');await this.send(JSON.stringify({k:'part',i,data:b64(bytes.subarray(i*CHUNK,(i+1)*CHUNK))}))}
   await this.send(JSON.stringify({k:'end',stream}))
  })
 }
 receive(raw){
  if(++this.rxCount>2200||typeof raw!=='string'||raw.length>14000){this.error(new Error('通信量の上限を超えました。'));return Promise.resolve()}
  const next=this.rx.then(()=>this.handle(raw));this.rx=next.catch(e=>this.error(e));return this.rx
 }
 async handle(raw){
  if(this.closed)return;
  if(typeof raw!=='string'||raw.length>14000)fail('受信通信の形式が不正です。');
  let m;try{m=JSON.parse(raw)}catch{fail('受信通信の形式が不正です。')}
  if(!m||typeof m.k!=='string')fail('受信通信の形式が不正です。');
  if(m.k==='ready'){
   if(this.remoteReady)fail('重複した確認を受信しました。');
   this.remoteReady=true;this.start();return
  }
  if(!this.started||!this.localReady||!this.remoteReady)fail('双方の確認前のデータは受け取りません。');
  if(m.k==='begin'){
   const expected=this.inventoryReceived?'records':'inventory';
   if(this.receiving||this.recordsReceived||m.stream!==expected||!Number.isInteger(m.bytes)||m.bytes<2||m.bytes>MAX_STREAM||m.parts!==Math.ceil(m.bytes/CHUNK))fail('同期データの形式が不正です。');
   this.receiving={type:m.stream,bytes:new Uint8Array(m.bytes),parts:m.parts,next:0,pos:0};return
  }
  if(m.k==='part'){
   const r=this.receiving;if(!r||m.i!==r.next||m.i>=r.parts)fail('同期データの順序が不正です。');
   const chunk=unb64(m.data,CHUNK),want=Math.min(CHUNK,r.bytes.length-r.pos);
   if(chunk.length!==want)fail('同期データが欠落しています。');
   r.bytes.set(chunk,r.pos);r.pos+=chunk.length;r.next++;return
  }
  if(m.k==='end'){
   const r=this.receiving;
   if(!r||m.stream!==r.type||r.next!==r.parts||r.pos!==r.bytes.length)fail('同期データが欠落しています。');
   this.receiving=null;let value;try{value=JSON.parse(decoder.decode(r.bytes))}catch{fail('同期データの形式が不正です。')}
   const snap=await this.snapshot;if(this.closed)return;
   if(r.type==='inventory'){
    checkInventory(value);this.remoteInventory=value;this.inventoryReceived=true;
    const delta=selectDelta(snap.rows,snap.inventory,value);this.sentCount=delta.length;
    this.onStatus('差分データを交換しています…');
    // Mark before send: an immediately returned acknowledgement is valid.
    this.sentRecords=true;await this.sendStream('records',delta);return
   }
   await validateDelta(value,this.remoteInventory,snap.inventory);if(this.closed)return;
   await this.apply(value);if(this.closed)return;
   this.receivedCount=value.length;this.recordsReceived=true;
   await this.frame({k:'ack'});this.ownAck=true;this.finish();return
  }
  if(m.k==='ack'){
   if(!this.sentRecords||this.peerAck)fail('同期完了情報が不正です。');
   this.peerAck=true;this.finish();return
  }
  fail('未対応の同期通信です。')
 }
 finish(){
  if(this.done||this.closed||!this.peerAck||!this.ownAck)return;
  this.done=true;this.onDone({sent:this.sentCount??0,received:this.receivedCount??0})
 }
}
async function gather(pc){
 if(pc.iceGatheringState==='complete')return;
 await new Promise((resolve,reject)=>{
  const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',change);resolve()};
  const change=()=>{if(pc.iceGatheringState==='complete')finish()};
  const timer=setTimeout(()=>{pc.removeEventListener('icegatheringstatechange',change);reject(new Error('Wi-Fiの接続候補の準備が時間内に終わりませんでした。'))},12000);
  pc.addEventListener('icegatheringstatechange',change);change()
 })
}
export class DirectSession{
 constructor({getRecords,apply,claimRound=async()=>{},onStatus=()=>{},onVerify=()=>{},onDone=()=>{},onError=()=>{},rtc=()=>new RTCPeerConnection({iceServers:[],iceTransportPolicy:'all'})}){
  Object.assign(this,{getRecords,apply,claimRound,onStatus,onVerify,onDone,onError,rtc});
  this.closed=false;this.channel=null;this.code='';this.verified=false;this.verifying=false;this.round=0;this.continuing=false;this.incoming=Promise.resolve();this.roundTimer=null;this.nextTimer=null;this.expiryTimer=null;this.activeUntil=0
 }
 init(){
  if(!globalThis.crypto?.subtle||!globalThis.crypto?.getRandomValues)fail('この画面では安全な直接同期が使えません。HTTPSまたは対応アプリで開いてください。');
  this.pc=this.rtc();this.pc.onconnectionstatechange=()=>{
   if(!this.closed&&['failed','disconnected'].includes(this.pc.connectionState)){if(this.pc.connectionState==='failed')this.abort(new Error('直接接続できませんでした。同じWi-Fiに接続しているか確認してください。'));else this.onStatus('接続が一時中断しました…')}
  };
  this.pc.ondatachannel=e=>{if(this.role!=='answer'||this.channel||e.channel.label!=='cle-local-sync-v4'){e.channel.close();return}this.attach(e.channel)};
  this.timer=setTimeout(()=>this.abort(new Error('接続の有効時間が終了しました。もう一度接続コードを作成してください。')),10*60*1000)
 }
 async offer(){
  this.role='offer';this.session=randomHex(16);this.expires=Date.now()+10*60*1000;this.init();
  this.onStatus('PCの接続コードを準備しています…');
  this.attach(this.pc.createDataChannel('cle-local-sync-v4',{ordered:true}));
  await this.pc.setLocalDescription(await this.pc.createOffer());await gather(this.pc);if(this.closed)fail('接続は終了しました。');
  const local=inspectSDP(this.pc.localDescription.sdp,true);this.offerFingerprint=local.fingerprint;
  this.outgoing={type:'offer',session:this.session,expires:this.expires,sdp:local.sdp};
  this.code=await encodeSyncCode(this.outgoing);this.onStatus('スマホで接続コードを読み込み、返信コードをPCに入力してください。');return this.code
 }
 async respond(code){
  const remote=await decodeSyncCode(code,'offer');this.role='answer';this.session=remote.session;this.expires=remote.expires;this.offerFingerprint=remote.fingerprint;
  this.init();this.onStatus('返信コードを準備しています…');
  await this.pc.setRemoteDescription({type:'offer',sdp:remote.sdp});
  await this.pc.setLocalDescription(await this.pc.createAnswer());await gather(this.pc);if(this.closed)fail('接続は終了しました。');
  const local=inspectSDP(this.pc.localDescription.sdp,true);this.answerFingerprint=local.fingerprint;
  this.outgoing={type:'answer',session:this.session,expires:this.expires,sdp:local.sdp};
  this.code=await encodeSyncCode(this.outgoing);this.onStatus('返信コードをPCに入力してください。');void this.maybeVerify();return this.code
 }
 async accept(code){
  if(this.closed||this.role!=='offer'||!this.outgoing||this.pc.signalingState!=='have-local-offer')fail('先にPCの接続コードを作成してください。');
  const remote=await decodeSyncCode(code,'answer');if(remote.session!==this.session||remote.expires!==this.expires)fail('別の接続の返信コードです。');
  this.answerFingerprint=remote.fingerprint;
  this.onStatus('スマホとの直接接続を待っています…');
  await this.pc.setRemoteDescription({type:'answer',sdp:remote.sdp});void this.maybeVerify()
 }
 attach(dc){
  this.channel=dc;
  this.setupRound(dc);
  dc.onopen=()=>void this.maybeVerify();
  dc.onmessage=e=>{
   this.incoming=this.incoming.then(()=>this.receiveFrame(e.data)).catch(err=>this.abort(err));
  };
  dc.onerror=()=>this.abort(new Error('直接通信に失敗しました。'));
  dc.onclose=()=>{if(!this.closed){if(this.round>=1&&this.protocol?.done)this.close();else this.abort(new Error('接続が閉じました。再開する場合はもう一度照合してください。'))}};
  if(dc.readyState==='open')void this.maybeVerify()
 }
 setupRound(dc){
  this.protocol=new SyncProtocol({
   send:async raw=>{
    const end=Date.now()+30000;
    while(dc.bufferedAmount>256000){if(this.closed||dc.readyState!=='open'||Date.now()>end)fail('通信に時間がかかりすぎています。');await later(20)}
    if(this.closed||dc.readyState!=='open')fail('接続が閉じています。');dc.send(raw)
   },
   getRecords:async()=>{await this.claimRound(this.round===0);return this.getRecords()},apply:this.apply,onStatus:this.onStatus,onError:e=>this.abort(e),
   onDone:info=>this.roundFinished(info)
  })
 }
 roundFinished(info){
  clearTimeout(this.roundTimer);
  if(!this.continuing){
   this.continuing=true;clearTimeout(this.timer);this.nextAt=Date.now()+24*60*60*1000;this.activeUntil=Date.now()+26*60*60*1000;
   // The one-time pairing code expires in ten minutes. Once both people confirm,
   // a connected session may exchange once more after 24 hours, then stops.
   this.expiryTimer=setTimeout(()=>this.abort(new Error('自動同期の有効時間（最長26時間）が終了しました。')),26*60*60*1000)
  }
  this.onDone({...info,final:this.round>=1});
  if(this.round>=1){setTimeout(()=>this.close(),1500);return;}
  if(this.role==='offer'){
   clearTimeout(this.nextTimer);
   this.nextTimer=setTimeout(()=>void this.beginNextRound().catch(e=>this.abort(e)),Math.max(1000,this.nextAt-Date.now()))
  }
 }
 armRoundTimeout(){
  clearTimeout(this.roundTimer);
  this.roundTimer=setTimeout(()=>this.abort(new Error('自動同期が時間内に完了しませんでした。')),120000)
 }
 async beginNextRound(){
  if(this.closed||!this.continuing||this.round!==0||Date.now()<this.nextAt||Date.now()>=this.activeUntil||!this.protocol?.done||this.role!=='offer'||this.channel?.readyState!=='open')fail('自動同期の接続を確認できません。');
  this.round++;this.setupRound(this.channel);this.armRoundTimeout();
  this.channel.send(JSON.stringify({k:'cycle',n:this.round}));
  await this.protocol.confirm()
 }
 async receiveFrame(raw){
  if(this.closed)return;
  if(this.continuing&&Date.now()>=this.activeUntil)fail('自動同期の有効時間が終了しました。');
  if(typeof raw!=='string'||raw.length>14000)fail('同期通信が不正です。');
  let m;try{m=JSON.parse(raw)}catch{fail('同期通信が不正です。')}
  if(m?.k==='cycle'){
   if(Object.keys(m).sort().join(',')!=='k,n'||this.role!=='answer'||!this.continuing||!this.protocol?.done||!Number.isSafeInteger(m.n)||m.n!==1||this.round!==0||Date.now()+300000<this.nextAt)fail('自動同期の順序が不正です。');
   this.round=m.n;this.setupRound(this.channel);this.armRoundTimeout();await this.protocol.confirm();return
  }
  await this.protocol.receive(raw)
 }
 async maybeVerify(){
  if(this.closed||this.verifying||this.verified||this.channel?.readyState!=='open'||!this.offerFingerprint||!this.answerFingerprint)return;
  this.verifying=true;
  try{
   // A selected relay/srflx pair is never allowed; the absence of stats on a browser is
   // not a permission to use alternate transports (both SDP and ICE config are host-only).
   try{
    const stats=await this.pc.getStats();let pair;
    for(const r of stats.values())if(r.type==='transport'&&r.selectedCandidatePairId)pair=stats.get(r.selectedCandidatePairId);
    if(!pair)for(const r of stats.values())if(r.type==='candidate-pair'&&r.state==='succeeded'&&(r.selected||r.nominated)){pair=r;break}
    if(pair){for(const id of [pair.localCandidateId,pair.remoteCandidateId]){const c=stats.get(id);if(c?.candidateType&&c.candidateType!=='host')fail('ローカル直接接続以外は許可しません。')}}
   }catch(e){if(e?.message==='ローカル直接接続以外は許可しません。')throw e}
   const code=await verificationCode(this.session,this.offerFingerprint,this.answerFingerprint);
   if(this.closed)return;this.verified=true;this.onVerify(code);this.onStatus('両方の画面の照合コードが一致することを確認してください。')
  }catch(e){this.abort(e)}finally{this.verifying=false}
 }
 async confirm(){
  if(this.closed||!this.verified||this.channel?.readyState!=='open')fail('先に照合コードを確認してください。');
  this.onStatus('相手の端末の確認を待っています…');await this.protocol.confirm()
 }
 plain(){if(!this.outgoing||this.closed)return '';return encodePlainCode(this.outgoing)}
 abort(e){if(this.closed)return;this.close();this.onError(e instanceof Error?e:new Error('同期に失敗しました。'))}
 close(){
  if(this.closed)return;this.closed=true;clearTimeout(this.timer);clearTimeout(this.roundTimer);clearTimeout(this.nextTimer);clearTimeout(this.expiryTimer);this.protocol?.stop();
  try{this.channel?.close()}catch{}try{this.pc?.close()}catch{}
  this.outgoing=null;this.code=''
 }
}
