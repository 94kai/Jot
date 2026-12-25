import {login} from './login.js';
import {pushImages} from './storage.js';
import {loadWorkspace,commitWorkspace} from './workspace-db.js';
import {deviceHeaders} from './device.js';
import {splitLegacyGroups} from '../shared/groups.js';

export const newID=()=>crypto.getRandomValues(new Uint32Array(1))[0]*1048576+Math.floor(Math.random()*1048575)+1;
const sameJSON=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
const sameContent=(a,b)=>['t','title','body','g','p','date','time','done','doneAt','next','no','createdAt','updatedAt'].every(k=>a[k]===b[k])&&(a.ackDate||'')===(b.ackDate||'')&&['repeat','calendar','lunar','remind','remindTimes','allDay'].every(k=>sameJSON(a[k],b[k]));
async function check(r){if(!r.ok){const data=await r.json().catch(()=>({}));throw Object.assign(Error(data.message||`服务端返回 ${r.status}`),{status:r.status})}return r.json()}
// How long ago the last successful pull or upload finished, in the footer's own words.
function ago(ms){
  const m=Math.floor(ms/60000);
  if(m<1)return '刚才';
  if(m<60)return `${m} 分钟前`;
  const h=Math.floor(m/60);
  if(h<24)return `${h} 小时前`;
  return `${Math.floor(h/24)} 天前`;
}
const clock=ts=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export async function connect(items,render,groups,settleInput=()=>{}){
  const badge=document.querySelector('.sidefoot'),status=document.createElement('button');
  status.className='sync-state';status.type='button';status.setAttribute('aria-live','polite');badge.replaceChildren();
  const byId=new Map(),dirty=new Set(),assets=new Set(),due=new Map(),deleting=new Set();
  const readyHooks=[],accessHooks=[];
  let revs={},cursor=null,ready=false,access=false,localFault=false,offlineReady=false,lastSyncAt=0;
  let localTail=Promise.resolve(),netTail=Promise.resolve(),pullTask=null,uploadQueued=false,authDialog=null;
  let uploadTimer,away=false,accessGeneration=0,pullGeneration=-1;
  function say(label,state='notice',detail=''){
    if(localFault){label='本机保存失败，请勿关闭';state='error';detail='请复制尚未同步的内容，检查浏览器存储空间'}
    const needsAttention=state==='error'||state==='auth'||state==='conflict';
    const host=needsAttention?document.body:badge;if(status.parentNode!==host)host.append(status);
    if(status.textContent!==label)status.textContent=label;
    status.dataset.state=state;status.disabled=!ready||localFault;
    status.title=[detail,lastSyncAt?`上次同步 ${clock(lastSyncAt)}`:'',offlineReady?'离线已就绪':'',ready?'点击同步':''].filter(Boolean).join(' · ');
  }
  function setAccess(value){if(access===value)return;access=value;for(const hook of accessHooks)hook()}
  function summary(){
    if(!navigator.onLine){say(dirty.size?`离线 · ${dirty.size} 条待上传`:'离线 · 只读','offline');return}
    if(!access){say('等待同步 · 只读','notice');return}
    if(dirty.size)say(`待上传 · ${dirty.size} 条`,'pending');else say(lastSyncAt?`${ago(Date.now()-lastSyncAt)}同步`:'已同步','ok');
  }
  function failure(e){
    if(e.status===401||e.message.includes('认证')){setAccess(false);say('需要重新连接','auth','点击输入 Token，本机修改会保留')}
    else{if(!navigator.onLine)setAccess(false);say('同步失败 · 重试','error',e.message)}
  }
  function store(change){
    // commitWorkspace snapshots synchronously and commits in call order, even while a network request is in flight.
    localTail=commitWorkspace(change);localTail.catch(()=>{localFault=true;setAccess(false);say('本机保存失败，请勿关闭')});return localTail;
  }
  const row=x=>({item:x,rev:revs[x.id]||0,dirty:dirty.has(x.id)});
  function serial(fn){const job=netTail.then(fn);netTail=job.catch(()=>{});return job}
  function install(x){byId.set(x.id,x);revs[x.id]=x.rev;dirty.delete(x.id);due.delete(x.id)}
  function forget(id){byId.delete(id);delete revs[id];dirty.delete(id);due.delete(id)}
  function updateList(){items.length=0;for(const x of byId.values())items.push(x)}
  function fork(x){const copy={...x,id:newID(),rev:0,title:x.title+'（本机冲突副本）',next:false,no:0};byId.set(copy.id,copy);revs[copy.id]=0;dirty.add(copy.id);return copy}

  // Only editing a body starts this timer. It never pulls the library and has no maximum wait.
  function armUpload(){
    clearTimeout(uploadTimer);if(!access||!navigator.onLine||localFault)return;
    let first=Infinity;for(const t of due.values())first=Math.min(first,t);
    if(first!==Infinity)uploadTimer=setTimeout(queueUpload,Math.max(0,first-Date.now()));
  }
  function mark(changed,mode='now'){
    if(!ready||localFault)return;
    const list=Array.isArray(changed)?changed:[changed];
    for(const x of list){byId.set(x.id,x);dirty.add(x.id);due.set(x.id,mode==='body'?Date.now()+2000:0)}
    void store({put:list.map(row)}).catch(()=>{});summary();armUpload();
  }
  function queueUpload(){
    if(uploadQueued)return;uploadQueued=true;
    serial(async()=>{
      try{
        if(!access||!navigator.onLine||localFault)return;
        for(const id of [...dirty]){
          if(!access||localFault||!navigator.onLine)break;
          if(deleting.has(id)||!due.has(id)||due.get(id)>Date.now())continue;
          due.delete(id); // a failed send retries on user action/reconnection, not in a timer loop
          try{await upload(id)}catch(e){failure(e)}
        }
      }finally{uploadQueued=false;armUpload()}
    });
  }
  async function upload(id,force=false){
    await localTail;if(localFault)throw Error('本机未保存');
    const x=byId.get(id);if(!x||!dirty.has(id)||(!force&&due.get(id)>Date.now()))return;
    if(x.g&&!groups[x.t==='TODO'?'todo':'note'].includes(x.g)){x.g='';await store({put:[row(x)]})}
    const copy={...x,rev:revs[id]||0};await pushImages(copy.body,assets);
    // An image transfer or disk write can overlap further typing. Do not send until the new pause.
    if(!sameContent(copy,x))return;
    const r=await fetch('/api/items/'+id,{method:'PUT',headers:{'Content-Type':'application/json',...deviceHeaders()},body:JSON.stringify(copy)});
    if(r.status===409){
      const {current}=await r.json();await settleInput(new Set([id]));
      // A lost ACK can leave exactly the submitted content on the server. Keep newer local edits on that base.
      if(current&&sameContent(current,copy)){
        x.rev=revs[id]=current.rev;lastSyncAt=Date.now();if(sameContent(copy,x)){dirty.delete(id);due.delete(id)}await store({put:[row(x)]});summary();return;
      }
      const kept=!current||!sameContent(current,x)?fork(x):null;
      if(current)install(current);else forget(id);
      if(kept)due.set(kept.id,Date.now());updateList();
      const write=store({put:[...(current?[row(current)]:[]),...(kept?[row(kept)]:[])],remove:current?[]:[id]});
      render(new Set([id,...(kept?[kept.id]:[])]));await write;
      if(kept)say('发现冲突 · 已保留副本','conflict');else summary();return;
    }
    const {rev}=await check(r);x.rev=revs[id]=rev;
    lastSyncAt=Date.now();
    if(sameContent(x,copy)){dirty.delete(id);due.delete(id)}
    await store({put:[row(x)]});summary();
    // Only a successful pull advances the library cursor, never an individual PUT.
  }

  async function pull(generation){
    const headers=deviceHeaders(); // Assign the site ID on first open, even when this pull starts offline.
    if(localFault)throw Error('本机未保存');if(!navigator.onLine){setAccess(false);summary();return}
    say('正在同步…','busy');const url=cursor?'/api/sync?since='+encodeURIComponent(cursor):'/api/sync';
    const page=await check(await fetch(url,{cache:'no-store',headers}));
    const removed=new Set(page.deleted),received=new Set(page.items.map(x=>x.id));
    if(page.full)for(const id of byId.keys())if(!received.has(id))removed.add(id);
    const candidates=new Set(removed);
    for(const x of page.items)if(page.full||revs[x.id]!==x.rev)candidates.add(x.id);
    if(candidates.size)await settleInput(candidates);
    const changed=new Set(),put=[],remove=[];
    for(const x of page.items){
      if(dirty.has(x.id))continue; // Keep both the local draft and its original write revision.
      const old=byId.get(x.id);
      if(old&&revs[x.id]===x.rev&&(!page.full||sameContent(old,x)))continue;
      install(x);changed.add(x.id);put.push(row(x));
    }
    for(const id of removed)if(byId.has(id)&&!dirty.has(id)){forget(id);remove.push(id);changed.add(id)}
    const newGroups=page.groups!==undefined&&JSON.stringify(page.groups)!==JSON.stringify(groups);
    if(newGroups){
      if(Array.isArray(page.groups.todo))groups.todo.splice(0,groups.todo.length,...page.groups.todo);
      if(Array.isArray(page.groups.note))groups.note.splice(0,groups.note.length,...page.groups.note);
    }
    const write=cursor!==page.cursor||put.length||remove.length||page.groups!==undefined
      ?store({cursor:page.cursor,put,remove,...(page.groups!==undefined?{groups:page.groups}:{})}):localTail;
    if(changed.size)updateList();if(changed.size||newGroups)render(changed);
    await write;cursor=page.cursor;lastSyncAt=Date.now();
    if(generation!==accessGeneration||!navigator.onLine||localFault)return;
    setAccess(true);summary();for(const id of dirty)if(!due.has(id))due.set(id,0);armUpload();
  }
  function requestPull(){
    const generation=accessGeneration;
    if(!pullTask||generation!==pullGeneration){
      pullGeneration=generation;
      const task=serial(()=>pull(generation)).catch(e=>{if(generation===accessGeneration){setAccess(false);failure(e)}throw e})
        .finally(()=>{if(pullTask===task)pullTask=null});
      pullTask=task;
    }return pullTask;
  }
  function foreground(event){
    // Consume the departure once: focus, visibility and native resume may arrive far apart.
    if(!away||(document.hidden&&event?.type!=='jot:foreground'))return;
    away=false;accessGeneration++;setAccess(false);summary();void requestPull().catch(()=>{});
  }
  function resetForeground(){away=true}
  function online(){accessGeneration++;setAccess(false);void requestPull().catch(()=>{})}
  function offline(){accessGeneration++;setAccess(false);summary()}
  async function manual(){
    if(status.dataset.state==='auth'){authDialog??=login().finally(()=>{authDialog=null});await authDialog}
    await requestPull();
  }
  status.onclick=()=>void manual().catch(failure);
  // The footer says "刚才" right after a sync, so let it age while the page stays open.
  setInterval(()=>{if(access&&navigator.onLine&&!dirty.size&&status.dataset.state==='ok')summary()},30000);

  function syncPending(id){return serial(async()=>{if(access&&dirty.has(id))await upload(id,true)})}
  async function removeItem(id){
    if(!access||!navigator.onLine)throw Error('删除需要先同步');
    if(deleting.has(id))throw Error('正在删除此条目');
    const item=byId.get(id);if(!item)throw Error('条目已发生变化，请重新确认');
    const snap={...item},rev=revs[id],wasDirty=dirty.has(id);deleting.add(id);
    try{await serial(async()=>{
      if(!access||!navigator.onLine)throw Error('删除需要先同步');
      if(wasDirty&&dirty.has(id))await upload(id,true);
      if(byId.get(id)!==item||!sameContent(item,snap)||(!wasDirty&&revs[id]!==rev))throw Error('条目已发生变化，请重新确认');
      if(dirty.has(id)||!revs[id])throw Error('本机更改尚未同步，未删除');
      const r=await fetch('/api/items/'+id,{method:'DELETE',headers:{'Content-Type':'application/json',...deviceHeaders()},body:JSON.stringify({rev:revs[id]})});
      if(r.status===409)throw Error('服务端已更新，请同步后重新确认');await check(r);await settleInput(new Set([id]));
      const kept=!sameContent(snap,item)?fork(item):null;if(kept)due.set(kept.id,0);
      forget(id);updateList();const write=store({put:kept?[row(kept)]:[],remove:[id]});render(new Set([id]));await write;summary();
    })}finally{deleting.delete(id);armUpload()}
  }
  // Restores and group changes are server-side writes; pull them through the same cursor as all other changes.
  const adopt=()=>{accessGeneration++;return requestPull()};
  async function start(){
    const data=await loadWorkspace();revs=data.revs;cursor=data.cursor;
    if(data.groups){
      const sets=Array.isArray(data.groups)?splitLegacyGroups(data.groups,data.items):data.groups;
      if(Array.isArray(sets.todo))groups.todo.splice(0,groups.todo.length,...sets.todo);
      if(Array.isArray(sets.note))groups.note.splice(0,groups.note.length,...sets.note);
    }
    for(const x of data.items)byId.set(x.id,x);for(const id of data.dirty)dirty.add(id);updateList();
    ready=true;render();for(const hook of readyHooks)hook();readyHooks.length=0;
    window.addEventListener('offline',offline);window.addEventListener('online',online);
    window.addEventListener('blur',resetForeground);window.addEventListener('focus',foreground);
    window.addEventListener('jot:background',resetForeground);
    window.addEventListener('jot:foreground',foreground);
    document.addEventListener('visibilitychange',()=>document.hidden?resetForeground():foreground());
    away=document.hidden;
    if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true;if(status.dataset.state==='ok')summary()}).catch(()=>{});
    try{await requestPull()}catch(e){if(e.status===401&&!cursor&&!data.items.length)await manual()}
  }
  say('正在打开 Jot…','busy');
  if(navigator.locks)navigator.locks.request('jot-writing-window',{ifAvailable:true},async lock=>{
    if(!lock){say('另一标签正在编辑，请关闭它再刷新','error');return}
    try{await start()}catch(e){if(!ready)say('启动失败：'+e.message,'error');else failure(e)}await new Promise(()=>{});
  }).catch(e=>say('启动失败：'+e.message,'error'));
  else say('请通过 localhost 或 HTTPS 打开正式版','error');
  return {mark,syncPending,removeItem,adopt,refreshGroups:adopt,canEdit:()=>ready&&access&&!localFault,
    onAccessChange:hook=>accessHooks.push(hook),onReady:hook=>{if(ready)hook();else readyHooks.push(hook)}};
}
