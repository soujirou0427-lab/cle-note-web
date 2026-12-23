const CACHE_PREFIX='cle-note-invite-shell:'+self.registration.scope+':';
const CACHE=CACHE_PREFIX+'0535-new-admin-1';
const ASSETS=['./','./index.html','./style.css','./note-forest.webp','./app.mjs','./activation.mjs','./frequency.mjs','./model.mjs','./calendar.mjs','./task-groups.mjs','./cle-tasks.mjs','./schedule-grid.mjs','./terms.mjs','./koan-import.mjs','./koan-paste.mjs','./direct-sync.mjs','./qr.mjs','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(CACHE_PREFIX)&&k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{const url=new URL(e.request.url);if(url.origin!==self.location.origin||e.request.method!=='GET')return;if(!ASSETS.some(a=>new URL(a,self.registration.scope).pathname===url.pathname))return;e.respondWith(caches.open(CACHE).then(async c=>(await c.match(e.request,{ignoreSearch:true}))||fetch(e.request)))});
