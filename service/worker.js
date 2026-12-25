const name='jot-shell-__VERSION__',shell=['/','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
const checkedAt='/__shell-checked',recheck=10*60*1000;
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(name);await c.addAll(shell);await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('jot-shell-')&&k!==name)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(e.request.mode==='navigate'&&(u.pathname==='/'||u.pathname==='/app')){
    // 先把缓存里的壳交给页面：不必为一次 1.5 MB 的下载留出白屏，新版本在后台取回。
    e.respondWith((async()=>{
      const c=await caches.open(name),cached=await c.match('/');
      if(!cached)return fetch(e.request);
      const hit=await c.match(checkedAt),last=hit?Number(await hit.text())||0:0;
      if(Date.now()-last>recheck)e.waitUntil(refresh(c,e.request));
      return cached;
    })());return;
  }
  if(shell.includes(u.pathname))e.respondWith(caches.open(name).then(async c=>(await c.match(u.pathname))||fetch(e.request)));
});
async function refresh(c,request){
  try{
    const r=await fetch(request,{cache:'no-store',signal:AbortSignal.timeout(4500)});
    if(r.ok&&r.headers.get('content-type')?.includes('text/html'))await c.put('/',r.clone());
    await c.put(checkedAt,new Response(String(Date.now())));
  }catch{}
}
