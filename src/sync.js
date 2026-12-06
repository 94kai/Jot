import {login} from './login.js';
import {pushImages} from './storage.js';
const key='jot.server.workspace.v1';
export const newID=()=>crypto.getRandomValues(new Uint32Array(1))[0]*1048576+Math.floor(Math.random()*1048575)+1;
const signature=x=>JSON.stringify([x.t,x.title,x.body,x.g,x.p,x.date,x.time,x.done,x.next,x.no,x.createdAt,x.updatedAt]);
export async function connect(items,render,groups){
  const badge=document.querySelector('.sidefoot'),status=document.createElement('button');
  status.className='sync-state';status.type='button';status.setAttribute('aria-live','polite');badge.replaceChildren();
  const say=(label,state='notice',detail='')=>{
    const host=state==='ok'?badge:document.body;
    if(status.parentNode!==host)host.append(status);
    status.dataset.state=state;status.disabled=!ready;
    if(status.textContent!==label)status.textContent=label;
    status.title=[detail,offlineReady?'离线已就绪':'',ready?'点击同步':''].filter(Boolean).join(' · ');
  };
  const pending=()=>say(`未同步 · ${dirty.size} 条`,'pending',navigator.onLine?'更改已保存在本机':'已离线，更改已保存在本机');
  const offline=()=>dirty.size?pending():say('已离线','offline','本机没有待上传的更改');
  let ready=false,busy=false,dirty=new Set(),revs={},seen=new Map(),assets=new Set(),timer,offlineReady=false,readyHooks=[];
  const store=()=>localStorage.setItem(key,JSON.stringify({items,revs,groups,dirty:[...dirty]}));
  const mark=()=>{if(!ready)return;let changed=false;for(const x of items){const s=signature(x);if(seen.get(x.id)!==s){seen.set(x.id,s);dirty.add(x.id);changed=true}}if(changed){try{store();pending();clearTimeout(timer);timer=setTimeout(sync,650)}catch{say('本机保存失败，请勿关闭','error')}}};
  function replace(x){const i=items.findIndex(y=>y.id===x.id);if(i<0)items.push(x);else items[i]=x;seen.set(x.id,signature(x));revs[x.id]=x.rev}
  const deleting=new Set();
  function forget(id){const i=items.findIndex(y=>y.id===id);if(i!==-1)items.splice(i,1);dirty.delete(id);seen.delete(id);delete revs[id]}
  function keepConflict(x){const fork={...x,id:newID(),rev:0,title:x.title+'（本机冲突副本）',next:false,no:0};items.push(fork);dirty.add(fork.id);seen.set(fork.id,signature(fork))}
  function adopt(x){replace(x);dirty.delete(x.id);store();render()}
  const editorActive=()=>document.activeElement?.matches('input:not(#newtitle):not([type=checkbox]),textarea,[contenteditable=true]');
  async function sync(){if(!ready||busy)return;if(!navigator.onLine){offline();return}busy=true;let redraw=false,conflict=false;
   const progress=setTimeout(()=>say('同步中…','busy','正在与服务端交换更改'),250);if(dirty.size)say('同步中…','busy');
   try{const gc=await fetch('/api/groups');if(gc.status===401){say('需要重新连接','auth','点击输入 Token，待同步更改会保留');return}if(!gc.ok)throw Error('无法读取分组');const fresh=await gc.json();if(JSON.stringify(fresh)!==JSON.stringify(groups)){groups.splice(0,groups.length,...fresh);redraw=true;store()}
    for(const id of [...dirty]){
      const x=items.find(y=>y.id===id);if(!x)continue;
      if(x.g&&!groups.includes(x.g)){x.g='';seen.set(x.id,signature(x));redraw=true;store()}
      const copy={...x,rev:revs[id]||0},snap=signature(copy);await pushImages(copy.body,assets);
      const r=await fetch('/api/items/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(copy)});
      if(r.status===401){say('需要重新连接','auth','点击输入 Token，待同步更改会保留');return}
      if(r.status===409){
        const {current}=await r.json();if(current===null||signature(current)!==signature(x)){keepConflict(x);conflict=true}
        if(current===null)forget(id);else{replace(current);dirty.delete(id)}
        // The mounted editor still refers to x. Detach it before another network await.
        store();render();redraw=false;continue;
      }else{if(!r.ok)throw Error((await r.json()).message);revs[id]=(await r.json()).rev;if(signature(x)===snap)dirty.delete(id)}store()
    }
    // Never replace the editor while the user is typing or composing.
    if(!editorActive()){const r=await fetch('/api/items');if(r.status===401){say('需要重新连接','auth','点击输入 Token，待同步更改会保留');return}if(!r.ok)throw Error('暂时无法读取服务端');const remote=await r.json();if(!editorActive()){
      const ids=new Set(remote.map(x=>x.id));
      for(const x of remote){if(!dirty.has(x.id)&&!deleting.has(x.id)&&revs[x.id]!==x.rev){replace(x);redraw=true}}
      for(const x of [...items]){if(!ids.has(x.id)&&!dirty.has(x.id)&&!deleting.has(x.id)){forget(x.id);redraw=true}}
      if(redraw)store()}}
    if(redraw)render();conflict?say('发现冲突 · 已保留副本','pending'):dirty.size?pending():say('已同步','ok','本机更改已保存到服务端');if(dirty.size)timer=setTimeout(sync,1000)
   }catch(e){if(!navigator.onLine)offline();else if(e.message.includes('认证'))say('需要重新连接','auth');else say(dirty.size?`未同步 · ${dirty.size} 条 · 重试`:'连接失败 · 重试','error',e.message)}finally{clearTimeout(progress);busy=false}}
  status.onclick=async()=>{if(status.dataset.state==='auth')await login();await sync()};
  async function start(){let cached=localStorage.getItem(key);if(cached){const data=JSON.parse(cached);items.splice(0,items.length,...data.items);if(Array.isArray(data.groups))groups.splice(0,groups.length,...data.groups);dirty=new Set(data.dirty);revs=data.revs;for(const x of items)seen.set(x.id,signature(x))}else{let r=await fetch('/api/items');if(r.status===401){await login();r=await fetch('/api/items')}if(!r.ok)throw Error('首次连接需要可用的服务端');const gc=await fetch('/api/groups');if(!gc.ok)throw Error('无法读取分组');groups.splice(0,groups.length,...await gc.json());items.length=0;for(const x of await r.json())replace(x);store()}
    ready=true;render();for(const f of readyHooks)f();readyHooks=[];dirty.size?pending():say('正在连接…','busy');void sync();window.addEventListener('offline',offline);window.addEventListener('online',sync);window.addEventListener('focus',sync);setInterval(()=>{if(!document.hidden)void sync()},15000);
    if('serviceWorker' in navigator){try{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;offlineReady=true;if(!dirty.size&&!busy)void sync()}catch{say('离线启动尚未就绪')}}}
  say('正在打开小记…','busy');
  if(!navigator.locks){say('请通过 localhost 或 HTTPS 打开正式版','error');return {}}
  async function syncPending(id){if(!dirty.has(id))return;while(busy)await new Promise(r=>setTimeout(r,40));if(dirty.has(id))await sync()}
  async function removeItem(id){
    if(!ready||!navigator.onLine)throw Error('删除需要连接服务端');
    if(deleting.has(id))throw Error('正在删除此条目');
    const item=items.find(x=>x.id===id);if(!item)throw Error('条目已发生变化，请重新确认');
    const snap=signature(item),rev=revs[id],wasDirty=dirty.has(id);
    deleting.add(id);
    try{
      // A conflicting upload replaces the object: never delete the revision that won the conflict.
      if(wasDirty)await syncPending(id);
      while(busy)await new Promise(r=>setTimeout(r,40));
      if(items.find(x=>x.id===id)!==item||signature(item)!==snap||(!wasDirty&&revs[id]!==rev))throw Error('条目已发生变化，请重新确认');
      if(dirty.has(id)||!revs[id])throw Error('本机更改尚未同步，未删除');
      busy=true;
      try{
        let r;try{r=await fetch('/api/items/'+id,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({rev:revs[id]})})}catch{throw Error('无法确认删除结果，本机条目已保留')}
        if(r.status===409)throw Error('服务端版本已更新，请同步并重新确认');
        if(r.status===404)throw Error('服务端已无此条目，请同步后查看');
        if(r.status===401){say('需要重新连接','auth');throw Error('请重新连接后再删除')}
        if(!r.ok||(await r.json()).ok!==true)throw Error('删除失败，本机条目已保留');
        const changed=signature(item)!==snap;if(changed)keepConflict(item);
        forget(id);store();render();
        if(changed)say('删除期间的编辑已保留为副本','pending');else if(dirty.size)pending();else say('已同步','ok');
      }finally{busy=false;if(dirty.size){clearTimeout(timer);timer=setTimeout(sync,650)}}
    }finally{deleting.delete(id)}
  }
  navigator.locks.request('jot-writing-window',{ifAvailable:true},async lock=>{if(!lock){say('另一标签正在编辑，请关闭它再刷新');return}await start();await new Promise(()=>{})}).catch(e=>say('启动失败：'+e.message,'error'));return {mark,syncPending,removeItem,adopt,onReady:f=>{if(ready)f();else readyHooks.push(f)},refreshGroups:async()=>{store();while(busy)await new Promise(r=>setTimeout(r,40));await sync()}};
}
