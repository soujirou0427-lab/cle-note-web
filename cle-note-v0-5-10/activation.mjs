// Public verification key only. The administrator prepares a distribution copy.
// Never insert any private key or university credential here.
export const ISSUER_SPKI = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEs9z6wgfGlEPLpY2PXWaTsc0S0chJWnpnJBEL4w8Uw5cpQD47LXw4cx_6aBMIR7ObnHJy6Vga4_WSNWEWlF1_wA';
const reqPat=/^CLENOTE-REQ1-(PC|WEB|ANDROID)-([0-9a-f]{32})$/;
export const activationRequestOk = (request,platform)=>typeof request==='string'&&reqPat.test(request)&&(!platform||request.split('-')[2]===platform);
export const activationConfigured = ()=>/^[A-Za-z0-9_-]{80,200}$/.test(ISSUER_SPKI);
export function makeActivationRequest(platform){
 if(!['PC','WEB','ANDROID'].includes(platform)||!globalThis.crypto?.getRandomValues)throw Error('安全な認証を利用できない環境です。');
 return 'CLENOTE-REQ1-'+platform+'-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
}
function activationDecode(v){
 if(typeof v!=='string'||!v||! /^[A-Za-z0-9_-]+$/.test(v)||v.length%4===1)throw Error('認証形式が不正です。');
 return Uint8Array.from(atob(v.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-v.length%4)%4)),c=>c.charCodeAt(0))
}
export async function verifyActivation(request,code,key=ISSUER_SPKI){
 try{
  if(!activationRequestOk(request)||typeof code!=='string'||code.length>250||!globalThis.crypto?.subtle)return false;
  const parts=code.trim().split('.');
  if(parts.length!==2||parts[0]!==request.replace('REQ1','OK1'))return false;
  const sig=activationDecode(parts[1]);if(sig.length!==64)return false;
  const publicKey=await crypto.subtle.importKey('spki',activationDecode(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,sig,new TextEncoder().encode('CLE-NOTE-OFFLINE-AUTH-V1|'+request));
 }catch{return false}
}
