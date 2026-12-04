const name='jot-shell-__VERSION__',shell=['/','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(name);await c.addAll(shell);await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('jot-shell-')&&k!==name)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(e.request.mode==='navigate'&&(u.pathname==='/'||u.pathname==='/app')){
    e.respondWith((async()=>{const c=await caches.open(name);try{const r=await fetch(e.request,{cache:'no-store',signal:AbortSignal.timeout(4500)});if(r.ok&&r.headers.get('content-type')?.includes('text/html')){try{await c.put('/',r.clone())}catch{}return r}return await c.match('/')||r}catch(error){const offline=await c.match('/');if(offline)return offline;throw error}})());return;
  }
  if(shell.includes(u.pathname))e.respondWith(caches.open(name).then(async c=>(await c.match(u.pathname))||fetch(e.request)));
});
