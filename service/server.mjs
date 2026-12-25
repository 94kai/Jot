import {defaultGroups,validGroup,validNoteGroup,splitLegacyGroups,notePathSep,moveGroup} from '../shared/groups.js';
import {eventTime,eventReminders,eventRemindTimes,eventReminderTime,eventOccurrences,EVENT_DEFAULT_TIME,addDays,dateKey,parseDate} from '../shared/recurrence.js';
import {startReminders} from './reminders.mjs';
import {handleAi} from './ai.mjs';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID,createHash,createHmac,timingSafeEqual} from 'node:crypto';
const here=path.dirname(fileURLToPath(import.meta.url));
const tls=process.env.JOT_TLS_CERT&&process.env.JOT_TLS_KEY?{cert:fs.readFileSync(process.env.JOT_TLS_CERT),key:fs.readFileSync(process.env.JOT_TLS_KEY)}:null;
const root=path.resolve(process.env.JOT_DATA||path.join(here,'../data'));
const notes=path.join(root,'notes'),assets=path.join(notes,'assets');fs.mkdirSync(assets,{recursive:true,mode:0o700});
const tokenPath=path.join(root,'token');
if(!fs.existsSync(tokenPath)||process.argv.includes('--reset-token'))fs.writeFileSync(tokenPath,randomBytes(32).toString('hex')+'\n',{mode:0o600});
if(process.argv.includes('--reset-token')){console.log('Token 已重置，所有旧会话已失效');process.exit()}
const page=fs.readFileSync(path.join(here,'../dist/index.html'),'utf8').replace('<html lang="zh-CN">','<html lang="zh-CN" data-jot-server>').replace('<title>', '<link rel="manifest" href="/manifest.webmanifest"><title>');
const icon=fs.readFileSync(path.join(here,'icon.svg')),manifest=JSON.stringify({name:'Jot',short_name:'Jot',start_url:'/',display:'standalone',background_color:'#fffdf8',theme_color:'#2f5d50',icons:[192,512].map(n=>({src:`/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose:'any maskable'}))});
const sw=fs.readFileSync(path.join(here,'worker.js'),'utf8').replace('__VERSION__',createHash('sha256').update(page).update(icon).update(manifest).digest('hex').slice(0,16));
const staticFiles=new Map([['/',['text/html; charset=utf-8',page]],['/app',['text/html; charset=utf-8',page]],['/sw.js',['text/javascript',sw]],['/manifest.webmanifest',['application/manifest+json',manifest]],['/icon.svg',['image/svg+xml',icon]]]);
for(const n of [192,512])staticFiles.set(`/icon-${n}.png`,['image/png',fs.readFileSync(path.join(here,`icon-${n}.png`))]);
const sharePageFile=path.join(here,'../dist/share.html');
const sharePage=fs.existsSync(sharePageFile)?fs.readFileSync(sharePageFile,'utf8').replace('<html lang="zh-CN">','<html lang="zh-CN" data-jot-server>'):null;
const sharesFile=path.join(root,'shares.json');
let sharesCache=null;
function shareStore(){
  if(sharesCache)return sharesCache;
  let data=null;
  try{data=JSON.parse(fs.readFileSync(sharesFile,'utf8'))}catch{}
  sharesCache=data&&typeof data==='object'&&!Array.isArray(data)?data:{};
  return sharesCache;
}
const saveShares=()=>atomic(sharesFile,JSON.stringify(shareStore()));
const shareFor=item=>{for(const [id,rec] of Object.entries(shareStore()))if(rec&&rec.item===item)return{id,rec};return null};
const shareLink=(id,rec)=>({id,path:'/s/'+id,createdAt:rec.createdAt,visits:Array.isArray(rec.visits)?rec.visits:[]});
function clientIp(req){
  const forwarded=req.headers['x-forwarded-for'];
  const raw=(typeof forwarded==='string'&&forwarded.split(',')[0].trim())||req.socket.remoteAddress||'';
  return raw.replace(/^::ffff:/,'');
}
function logVisit(rec,req){
  const visit={at:new Date().toISOString(),ip:clientIp(req),ua:String(req.headers['user-agent']||'').slice(0,300)};
  rec.visits=(Array.isArray(rec.visits)?rec.visits:[]).concat(visit).slice(-200);
  saveShares();
}
const equal=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a,'utf8'),Buffer.from(b,'utf8'));
const fail=(code,message)=>{throw Object.assign(new Error(message),{code})};
async function bytes(req,limit){const chunks=[];let n=0;for await(const b of req){if((n+=b.length)>limit)fail(413,'内容过大');chunks.push(b)}return Buffer.concat(chunks)}
const atomic=(name,content,flush=false)=>{const tmp=name+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,content,{mode:0o600,flush});fs.renameSync(tmp,name)};
const notePath=id=>path.join(notes,id+'.md');
const trash=path.join(root,'trash'),trashPath=id=>path.join(trash,id+'.md');
const historyRoot=path.join(root,'history');
const historyDir=id=>path.join(historyRoot,String(id));
const trashTtl=30*24*60*60*1000;
const checkpointMs=60*1000,lastCheckpoint=new Map();
const editsFile=path.join(root,'edits.jsonl'),syncFile=path.join(root,'sync.jsonl');
function deviceFor(req){
  const name=req.headers['x-jot-device'];
  if(typeof name==='string'&&/^[a-z0-9][a-z0-9-]{0,31}:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name))return name;
  if(req.headers.authorization)return 'api';
  const ua=req.headers['user-agent']||'';
  if(/Android/i.test(ua))return /; wv\)/i.test(ua)?'android-webview':'android';
  if(/iPhone|iPad/i.test(ua))return 'ios';
  if(/Macintosh/i.test(ua))return 'mac';
  if(/Windows/i.test(ua))return 'windows';
  return 'browser';
}
function deviceNameFor(req){
  const value=req.headers['x-jot-device-name'];
  if(typeof value!=='string'||value.length>384)return; // 32 code points, at most 12 percent-encoded bytes each
  try{return [...decodeURIComponent(value).replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,'').trim()].slice(0,32).join('').trim()||undefined}catch{return}
}
// Diagnostic history only; a failed append must not invite a second mutation or pull.
function appendAudit(file,fields){
  try{
    const line=JSON.stringify({at:new Date().toISOString(),...fields})+'\n';
    const fd=fs.openSync(file,'a',0o600);
    try{fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,line)}finally{fs.closeSync(fd)}
    return true;
  }catch(e){console.error(`审计日志 ${path.basename(file)} 追加失败 (${e.code||'IO'})`);return false}
}
const logEdit=(device,op,itemId,rev,deviceName)=>appendAudit(editsFile,{device,deviceName,op,itemId,rev});
function archivedRevs(dir){return fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^[1-9]\d*\.md$/.test(f)).map(f=>Number(f.slice(0,-3))).sort((a,b)=>a-b):[]}
function checkpointDue(id,dir){
  if(!lastCheckpoint.has(id)){
    const rev=archivedRevs(dir).at(-1);
    lastCheckpoint.set(id,rev?fs.statSync(path.join(dir,rev+'.md')).mtimeMs:0);
  }
  return Date.now()-lastCheckpoint.get(id)>=checkpointMs;
}
function readFile(file){const raw=fs.readFileSync(file,'utf8');const end=raw.indexOf('\n---\n',4);if(end<0)throw Error('invalid note');return {...JSON.parse(raw.slice(4,end)),body:raw.slice(end+5)}}
const read=id=>readFile(notePath(id));
// 提醒服务每 30 秒扫描一次，复用这份内存缓存，避免反复读全部笔记文件。
let reminderCache=null;
const invalidateReminderCache=()=>{reminderCache=null};
function flushDir(dir){const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
// Sync every change; keep the state before the first edit in each checkpoint window.
function writeNote(meta,body,prev){
  const current=notePath(meta.id);
  const dir=historyDir(meta.id);
  if(prev&&checkpointDue(meta.id,dir)){
    const snapshot=path.join(dir,prev.rev+'.md');
    const raw=fs.readFileSync(current);
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if(!fs.existsSync(snapshot))atomic(snapshot,raw,true);
    else if(!fs.readFileSync(snapshot).equals(raw))throw Error('revision archive mismatch');
    flushDir(dir);flushDir(historyRoot);flushDir(root);
    lastCheckpoint.set(meta.id,fs.statSync(snapshot).mtimeMs);
  }
  atomic(current,'---\n'+JSON.stringify(meta)+'\n---\n'+body);
  invalidateReminderCache();
}
function history(id,requested){
  if(!fs.existsSync(notePath(id)))fail(404,'条目不存在');
  const current=read(id),dir=historyDir(id);
  // An interrupted replacement can leave a staged snapshot of the still-current
  // revision. Hide it in both endpoints; a retry verifies and reuses its bytes.
  if(requested){
    const file=path.join(dir,requested+'.md');
    if(Number(requested)>=current.rev||!fs.existsSync(file))fail(404,'历史版本不存在');
    return readFile(file);
  }
  let lastShown=0;
  const versions=archivedRevs(dir).filter(rev=>rev<current.rev).map(rev=>{
    const file=path.join(dir,rev+'.md'),{updatedAt,title}=readFile(file);
    const at=fs.statSync(file).mtimeMs,intermediate=at-lastShown<checkpointMs;
    if(!intermediate)lastShown=at;
    return {rev,updatedAt,title,intermediate};
  }).reverse();
  return {current,versions};
}
// The trash keeps the note byte-for-byte; the file mtime records when it was deleted.
function purgeTrash(){
  if(!fs.existsSync(trash))return 0;
  const cutoff=Date.now()-trashTtl;let removed=0;
  for(const f of fs.readdirSync(trash)){
    if(!/^\d+\.md$/.test(f))continue;
    const file=path.join(trash,f);
    try{if(fs.statSync(file).mtimeMs<cutoff){fs.unlinkSync(file);removed++;logEdit('server','purge',Number(f.slice(0,-3)))}}catch{}
  }
  return removed;
}
function trashNote(id,file){
  const at=fs.statSync(file).mtimeMs;
  return {...readFile(file),id,deletedAt:new Date(at).toISOString(),expiresAt:new Date(at+trashTtl).toISOString()};
}
function trashNotes(){
  purgeTrash();
  if(!fs.existsSync(trash))return [];
  return fs.readdirSync(trash).filter(f=>/^\d+\.md$/.test(f)).flatMap(f=>{
    const id=Number(f.slice(0,-3));
    try{return Number.isSafeInteger(id)?[trashNote(id,path.join(trash,f))]:[]}catch{return []}
  }).sort((a,b)=>b.deletedAt.localeCompare(a.deletedAt));
}
const all=()=>fs.readdirSync(notes).filter(f=>/^\d+\.md$/.test(f)).map(f=>read(f.slice(0,-3)));
const readAllForReminders=()=>reminderCache||(reminderCache=all());
const catalogFile=path.join(root,'groups.json');
const defaultCatalog=()=>({todo:[...defaultGroups],note:[...defaultGroups]});
function migrateCatalog(){
  if(!fs.existsSync(catalogFile))return;
  const data=JSON.parse(fs.readFileSync(catalogFile,'utf8'));
  if(!Array.isArray(data))return;
  atomic(catalogFile,JSON.stringify(splitLegacyGroups(data,all())));
  console.log('分组已拆分为待办、笔记两套');
}
migrateCatalog();
const catalog=()=>fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile,'utf8')):defaultCatalog();

// A log entry identifies a changed note (or null for the group catalog), not a
// historical body. On restart, the new epoch makes all previous cursors expire.
const syncEpoch=randomUUID(),logLimit=16384,changeLog=[];
let syncSeq=0;
function logChange(id){changeLog[syncSeq%logLimit]=id;syncSeq++}
function syncSince(since){
  const cursor=`${syncEpoch}:${syncSeq}`;
  const match=since?.match(/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):(0|[1-9]\d{0,15})$/);
  const after=match?Number(match[2]):-1;
  let reason;
  if(since===null)reason='initial';
  else if(!match||!Number.isSafeInteger(after))reason='invalid';
  else if(match[1]!==syncEpoch)reason='restart';
  else if(after>syncSeq)reason='invalid';
  else if(after<syncSeq-logLimit)reason='expired';
  if(reason)return {page:{full:true,cursor,items:all(),deleted:[],groups:catalog()},reason};
  const ids=new Set(),items=[],deleted=[];let groupsChanged=false;
  for(let i=after;i<syncSeq;i++){
    const id=changeLog[i%logLimit];if(id===null)groupsChanged=true;else ids.add(id);
  }
  for(const id of ids){if(fs.existsSync(notePath(id)))items.push(read(id));else deleted.push(id)}
  const page={full:false,cursor,items,deleted};if(groupsChanged)page.groups=catalog();return {page};
}
function syncSummary(req,since,page,reason){
  const itemCount=page.items.length,deletedCount=page.deleted.length,groupsChanged=!page.full&&page.groups!==undefined;
  const mode=page.full?'full':itemCount||deletedCount||groupsChanged?'delta':'empty';
  const summary={device:deviceFor(req),deviceName:deviceNameFor(req),from:reason==='invalid'?null:since,to:page.cursor,mode,itemCount,deletedCount,reason};
  if(!page.full)summary.groupsChanged=groupsChanged;
  if(mode==='delta'&&itemCount+deletedCount<=20){summary.itemIds=page.items.map(x=>x.id);summary.deletedIds=page.deleted}
  return summary;
}
const mime={png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif',bmp:'image/bmp'};
const privateMime={...mime,pdf:'application/pdf'};
const handle=async(req,res)=>{const url=req.url.split('?')[0];const send=(status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});res.end(type==='application/json'?JSON.stringify(data):data)};
const audit=(op,id,rev)=>{if(!logEdit(deviceFor(req),op,id,rev,deviceNameFor(req)))res.setHeader('X-Jot-Audit','failed')};
try{
  if(req.method==='GET'&&staticFiles.has(url)){const [type,data]=staticFiles.get(url);return send(200,data,type)}
  if(req.headers.origin){let host;try{host=new URL(req.headers.origin).host}catch{}if(host!==req.headers.host)fail(403,'不同来源')}
  const secret=fs.readFileSync(tokenPath,'utf8').trim(),sign=n=>createHmac('sha256',secret).update(n).digest('hex');
  if(url==='/api/login'&&req.method==='POST'){
    if(!equal((await bytes(req,512)).toString(),secret))fail(401,'Token 不正确');
    const nonce=randomBytes(24).toString('hex');res.setHeader('Set-Cookie',`jot=${nonce}.${sign(nonce)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${process.env.JOT_HTTPS==='1'?'; Secure':''}`);return send(200,{ok:true})}
  const sharePublic=url.match(/^\/s\/([A-Za-z0-9_-]{20,32})(?:\/assets\/([a-f0-9-]{36}\.([a-z]+)))?$/);
  if(sharePublic&&req.method==='GET'){
    const rec=shareStore()[sharePublic[1]];
    if(sharePublic[2]){
      const dest=path.join(assets,sharePublic[2]);
      if(!Object.hasOwn(mime,sharePublic[3])||!rec||!fs.existsSync(dest))fail(404,'文件不存在');
      return send(200,fs.readFileSync(dest),mime[sharePublic[3]]);
    }
    if(!rec)return send(404,'<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><p style="font:15px/1.8 system-ui;padding:72px 24px;text-align:center;color:#66756d">分享链接不存在或已取消</p>','text/html; charset=utf-8');
    if(!sharePage)fail(503,'分享页面尚未构建');
    logVisit(rec,req);
    return send(200,sharePage,'text/html; charset=utf-8');
  }
  const shareData=url.match(/^\/api\/share\/([A-Za-z0-9_-]{20,32})$/);
  if(shareData&&req.method==='GET'){
    const rec=shareStore()[shareData[1]];
    if(!rec)fail(404,'分享不存在或已取消');
    if(!fs.existsSync(notePath(rec.item)))fail(404,'分享的条目已不存在');
    const {body,...meta}=read(rec.item);
    return send(200,{title:meta.title,t:meta.t,createdAt:meta.createdAt,updatedAt:meta.updatedAt,body});
  }
  const cookie=(req.headers.cookie||'').match(/(?:^|;\s*)jot=([a-f0-9]{48})\.([a-f0-9]{64})(?:;|$)/);
  if(!(cookie&&equal(cookie[2],sign(cookie[1])))&&!equal(req.headers.authorization,'Bearer '+secret))fail(401,'需要连接 Jot');
  if(url.startsWith('/api/ai/'))return handleAi(req,res,req.url,root);
  if(url==='/api/agenda'&&req.method==='GET'){
    const query=new URLSearchParams(req.url.split('?')[1]||'');
    const raw=query.get('date');
    const today=raw?(parseDate(raw)?raw:null):dateKey(new Date());
    if(!today)fail(400,'日期格式错误');
    const daysParam=query.get('days');
    let days=2;
    if(daysParam!==null){
      if(!/^\d+$/.test(daysParam))fail(400,'天数格式错误');
      days=Number(daysParam);
      if(days<1||days>31)fail(400,'天数取 1–31');
    }
    const tomorrow=addDays(today,1),dayCount=Math.max(days,2),rangeStart=today,rangeEnd=addDays(today,dayCount-1);
    const byDay=new Map();
    for(let i=0;i<dayCount;i++)byDay.set(addDays(rangeStart,i),[]);
    const push=(day,item)=>{const list=byDay.get(day);if(list)list.push(item)};
    for(const x of all()){
      if(x.t==='TODO'){
        if(!x.date||!byDay.has(x.date))continue;
        push(x.date,{kind:'todo',id:x.id,title:x.title||'无标题',time:x.time||'09:00',done:Boolean(x.done)});
      }else if(x.t==='日程'){
        for(const occurrence of eventOccurrences(x,rangeStart,rangeEnd))push(occurrence,{kind:'event',id:x.id,title:x.title||'无标题',time:eventTime(x),done:false,ack:x.ackDate===occurrence});
        const leads=eventReminders(x).filter(n=>n>0);
        if(!leads.length)continue;
        const maxLead=Math.max(...leads);
        for(const occurrence of eventOccurrences(x,rangeStart,addDays(rangeEnd,maxLead))){
          for(const lead of leads){
            const day=addDays(occurrence,-lead);
            if(!byDay.has(day))continue;
            push(day,{kind:'remind',id:x.id,title:x.title||'无标题',time:eventReminderTime(x,lead),done:false,lead,occurrence});
          }
        }
      }
    }
    const rank={event:0,remind:1,todo:2};
    const order=(a,b)=>{
      if(Boolean(a.done)!==Boolean(b.done))return a.done?1:-1;
      if(a.time!==b.time)return a.time<b.time?-1:1;
      return (rank[a.kind]-rank[b.kind])||String(a.title).localeCompare(String(b.title),'zh');
    };
    for(const list of byDay.values())list.sort(order);
    const response={today:{date:today,items:byDay.get(today)||[]},tomorrow:{date:tomorrow,items:byDay.get(tomorrow)||[]}};
    if(daysParam!==null)response.days=Array.from(byDay.entries()).slice(0,days).map(([date,items])=>({date,items}));
    return send(200,response);
  }
  if(url==='/api/sync'&&req.method==='GET'){
    const since=new URLSearchParams(req.url.slice(url.length+1)).get('since');
    const {page,reason}=syncSince(since),summary=syncSummary(req,since,page,reason);
    // 'finish' confirms the response was written by the server, not that IndexedDB committed it.
    res.once('finish',()=>{if(res.statusCode===200)appendAudit(syncFile,summary)});
    return send(200,page);
  }
  if(url==='/api/groups'){
    if(req.method==='GET')return send(200,catalog());
    if(req.method==='POST'){let op,name,type,dir;try{({op,name,type,dir}=JSON.parse(await bytes(req,1024)))}catch{fail(400,'无效请求')}
      if(!['add','delete','move'].includes(op)||!['todo','note'].includes(type)||(op!=='move'&&(type==='note'?!validNoteGroup(name):!validGroup(name))))fail(400,'分组名称或类型无效');
      if(op==='move'&&dir!==1&&dir!==-1)fail(400,'移动方向无效');
      const sets=catalog();
      const reassign=(filter,to)=>{for(const x of all().filter(it=>it.t==='笔记'&&filter(it))){const {body,...meta}=x;meta.g=to;meta.rev++;meta.updatedAt=new Date().toISOString();writeNote(meta,body,x);logChange(meta.id);audit('ungroup',meta.id,meta.rev)}};
      if(op==='move'){
        if(!sets[type].includes(name))fail(404,'分组不存在');
        if(!moveGroup(sets[type],type,name,dir))return send(200,sets);
      }else if(op==='add'){
        if(sets[type].includes(name))fail(409,'分组已存在');
        if(type==='note'&&name.includes(notePathSep)){
          const parent=name.split(notePathSep)[0];
          if(!sets.note.includes(parent))fail(422,'一级分类不存在');
        }
        sets[type].push(name);
      }else{
        if(!sets[type].includes(name))fail(404,'分组不存在');
        if(type==='note'&&name.includes(notePathSep)){
          const parent=name.split(notePathSep)[0];
          reassign(it=>it.g===name,parent);
          sets.note.splice(sets.note.indexOf(name),1);
        }else if(type==='note'){
          reassign(it=>it.g===name||it.g?.startsWith(name+notePathSep),'');
          sets.note=sets.note.filter(g=>g!==name&&!g.startsWith(name+notePathSep));
        }else{
          for(const x of all().filter(it=>it.t==='TODO'&&it.g===name)){const {body,...meta}=x;meta.g='';meta.rev++;meta.updatedAt=new Date().toISOString();writeNote(meta,body,x);logChange(meta.id);audit('ungroup',meta.id,meta.rev)}
          sets.todo.splice(sets.todo.indexOf(name),1);
        }
      }atomic(catalogFile,JSON.stringify(sets));logChange(null);return send(200,sets)
    }
  }
  if(url==='/api/items'&&req.method==='GET')return send(200,all());
  const shareItem=url.match(/^\/api\/items\/([1-9]\d{0,15})\/share$/);
  if(shareItem){
    const id=Number(shareItem[1]);
    if(!fs.existsSync(notePath(id)))fail(404,'条目不存在');
    if(req.method==='POST'){
      let found=shareFor(id);
      if(!found){const sid=randomBytes(16).toString('base64url');shareStore()[sid]={item:id,createdAt:new Date().toISOString(),visits:[]};saveShares();found={id:sid,rec:shareStore()[sid]}}
      return send(200,shareLink(found.id,found.rec));
    }
    if(req.method==='GET'){const found=shareFor(id);return send(200,found?{shared:true,...shareLink(found.id,found.rec)}:{shared:false})}
    if(req.method==='DELETE'){
      let removed=false;
      for(const [sid,rec] of Object.entries(shareStore()))if(rec&&rec.item===id){delete shareStore()[sid];removed=true}
      if(removed)saveShares();
      return send(200,{ok:true});
    }
  }
  if(url==='/api/trash'&&req.method==='GET')return send(200,trashNotes());
  const trashMatch=url.match(/^\/api\/trash\/([1-9]\d{0,15})(\/restore)?$/);
  if(trashMatch&&(req.method==='POST'||req.method==='DELETE')){
    const id=Number(trashMatch[1]),file=trashPath(id);
    if(!fs.existsSync(file))fail(404,'回收站中没有此条目');
    if(req.method==='POST'&&trashMatch[2]){
      if(fs.existsSync(notePath(id)))fail(409,'已有同编号条目，无法还原');
      const {body,...meta}=readFile(file);
      fs.renameSync(file,notePath(id));invalidateReminderCache();logChange(id);
      // A group may have been removed while the note sat in the trash.
      if(meta.g&&!catalog()[meta.t==='TODO'?'todo':'note'].includes(meta.g)){meta.g='';meta.rev++;meta.updatedAt=new Date().toISOString();writeNote(meta,body,null)}
      flushDir(trash);flushDir(notes);flushDir(root);audit('restore',id,meta.rev);return send(200,{...meta,body})}
    if(req.method==='DELETE'){fs.unlinkSync(file);flushDir(trash);flushDir(root);audit('purge',id);return send(200,{ok:true})}
    fail(404,'未找到资源');
  }
  const historyMatch=url.match(/^\/api\/items\/([1-9]\d{0,15})\/history(?:\/([1-9]\d{0,15}))?$/);
  if(historyMatch&&req.method==='GET')return send(200,history(historyMatch[1],historyMatch[2]));
  const match=url.match(/^\/api\/items\/([1-9]\d{0,15})$/);
  if(match&&req.method==='DELETE'){
    const id=Number(match[1]),raw=await bytes(req,1024);let rev;
    try{({rev}=JSON.parse(raw))}catch{fail(400,'JSON 格式错误')}
    if(!Number.isSafeInteger(id)||!Number.isSafeInteger(rev)||rev<0)fail(400,'条目编号或版本无效');
    if(!fs.existsSync(notePath(id)))fail(404,'条目不存在');
    const current=read(id);if(current.rev!==rev)return send(409,{current});
    fs.mkdirSync(trash,{recursive:true,mode:0o700});
    if(fs.existsSync(trashPath(id)))fail(409,'回收站已有同编号条目');
    fs.renameSync(notePath(id),trashPath(id));invalidateReminderCache();logChange(id);const now=new Date();fs.utimesSync(trashPath(id),now,now);lastCheckpoint.delete(id);
    flushDir(trash);flushDir(notes);flushDir(root);audit('delete',id,current.rev);return send(200,{ok:true})}
  if(match&&req.method==='PUT'){
    const id=Number(match[1]);let x;try{x=JSON.parse(await bytes(req,4*1024*1024))}catch(e){if(e.code===413)throw e;fail(400,'JSON 格式错误')}
    const prev=fs.existsSync(notePath(id))?read(id):null;
    if(x&&prev)for(const k of ['repeat','calendar','lunar','remind','remindTimes','ackDate'])if(x[k]===undefined)x[k]=prev[k];
    if(x&&typeof x.time!=='string')x.time='';
    if(x&&x.date&&!x.time)x.time=x.t==='日程'?EVENT_DEFAULT_TIME:'09:00';
    const sets=catalog();
    if(!x||![ 'TODO','笔记','日程' ].includes(x.t))fail(400,'条目格式错误');
    if(x.t==='日程'){x.g='';x.p='';x.done=false;x.doneAt='';x.next=false;x.no=0;x.calendar=x.calendar==='lunar'?'lunar':'solar';if(typeof x.ackDate!=='string')x.ackDate='';delete x.allDay;x.time=eventTime(x);x.remind=eventReminders(x);x.remindTimes=eventRemindTimes(x)}
    const repeatOK=x.repeat==null||(typeof x.repeat==='object'&&['DAILY','WEEKLY','MONTHLY','YEARLY'].includes(x.repeat.freq)&&Number.isInteger(x.repeat.interval)&&x.repeat.interval>=1&&x.repeat.interval<=365&&(!x.repeat.until||/^\d{4}-\d{2}-\d{2}$/.test(x.repeat.until)));
    const lunarOK=x.lunar==null||(typeof x.lunar==='object'&&Number.isInteger(x.lunar.month)&&x.lunar.month>=1&&x.lunar.month<=12&&Number.isInteger(x.lunar.day)&&x.lunar.day>=1&&x.lunar.day<=30&&typeof x.lunar.leap==='boolean');
    if(!Number.isSafeInteger(id)||x.id!==id||!Number.isInteger(x.rev)||!['','中','高','低'].includes(x.p)||(x.g!==''&&!sets[x.t==='TODO'?'todo':'note'].includes(x.g))||typeof x.title!=='string'||typeof x.body!=='string'||!['done','next'].every(k=>typeof x[k]==='boolean')||(x.doneAt!==undefined&&x.doneAt!==''&&(typeof x.doneAt!=='string'||!Number.isFinite(Date.parse(x.doneAt))))||(x.ackDate!==undefined&&(typeof x.ackDate!=='string'||!/^$|^\d{4}-\d{2}-\d{2}$/.test(x.ackDate)))||!Number.isFinite(x.no)||typeof x.date!=='string'||!/^$|^\d{4}-\d{2}-\d{2}$/.test(x.date)||!/^$|^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)||!repeatOK||!lunarOK||(x.t==='日程'&&(!x.date||(x.calendar==='lunar'&&!x.lunar))))fail(400,'条目格式错误');
    if((prev?.rev??0)!==x.rev||(!prev&&fs.existsSync(trashPath(id))))return send(409,{current:prev});
    if(x.next&&(x.done||x.t!=='TODO'||all().filter(y=>y.next&&!y.done&&y.id!==id).length>=3))fail(422,'接下来最多三条未完成待办');
    const meta=Object.fromEntries(['id','t','title','g','p','date','time','done','doneAt','ackDate','next','no'].map(k=>[k,x[k]]));for(const k of ['repeat','calendar','lunar','remind','remindTimes'])if(x[k]!==undefined)meta[k]=x[k];if(x.doneAt===undefined&&prev?.doneAt)meta.doneAt=prev.doneAt;if(!x.done)meta.doneAt='';const now=new Date().toISOString();meta.createdAt=prev?.createdAt||(Number.isFinite(Date.parse(x.createdAt))?new Date(x.createdAt).toISOString():now);meta.updatedAt=Number.isFinite(Date.parse(x.updatedAt))?new Date(x.updatedAt).toISOString():now;meta.rev=x.rev+1;
    writeNote(meta,x.body,prev);logChange(id);audit(prev?'update':'create',id,meta.rev);return send(200,{rev:meta.rev})}
   const file=url.match(/^\/api\/assets\/([a-f0-9-]{36}\.([a-z]+))$/);if(file&&Object.hasOwn(privateMime,file[2])){const dest=path.join(assets,file[1]);if(req.method==='GET'&&fs.existsSync(dest))return send(200,fs.readFileSync(dest),privateMime[file[2]]);if(req.method==='PUT'){const b=await bytes(req,20*1024*1024);if(file[2]==='pdf'&&!b.subarray(0,5).equals(Buffer.from('%PDF-')))fail(400,'不是 PDF 文件');if(!fs.existsSync(dest))atomic(dest,b);else if(!fs.readFileSync(dest).equals(b))fail(409,'附件名称冲突');return send(200,{ok:true})}}
  fail(404,'未找到资源');
}catch(e){send(Number.isInteger(e.code)?e.code:500,{message:Number.isInteger(e.code)?e.message:'服务端文件操作失败'})}
};
const purged=purgeTrash();if(purged)console.log(`回收站已清理 ${purged} 条超过 30 天的记录`);
setInterval(()=>{const n=purgeTrash();if(n)console.log(`回收站已清理 ${n} 条超过 30 天的记录`)},60*60*1000).unref();
(tls?https.createServer(tls,handle):http.createServer(handle)).listen(Number(process.env.PORT||4173),process.env.HOST||'127.0.0.1',function(){console.log(`Jot: ${tls?'https':'http'}://${this.address().address}:${this.address().port}  Token 文件: ${tokenPath}`)});
startReminders({root,readAll:readAllForReminders});
