import {defaultGroups,validGroup} from '../shared/groups.js';
import {startReminders} from './reminders.mjs';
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
const icon=fs.readFileSync(path.join(here,'icon.svg')),manifest=JSON.stringify({name:'Jot 小记',short_name:'小记',start_url:'/',display:'standalone',background_color:'#fffdf8',theme_color:'#2f5d50',icons:[192,512].map(n=>({src:`/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose:'any maskable'}))});
const sw=fs.readFileSync(path.join(here,'worker.js'),'utf8').replace('__VERSION__',createHash('sha256').update(page).update(icon).update(manifest).digest('hex').slice(0,16));
const staticFiles=new Map([['/',['text/html; charset=utf-8',page]],['/app',['text/html; charset=utf-8',page]],['/sw.js',['text/javascript',sw]],['/manifest.webmanifest',['application/manifest+json',manifest]],['/icon.svg',['image/svg+xml',icon]]]);
for(const n of [192,512])staticFiles.set(`/icon-${n}.png`,['image/png',fs.readFileSync(path.join(here,`icon-${n}.png`))]);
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
    try{if(fs.statSync(file).mtimeMs<cutoff){fs.unlinkSync(file);removed++}}catch{}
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
const catalogFile=path.join(root,'groups.json');
const catalog=()=>fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile,'utf8')):[...defaultGroups];
const mime={png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif',bmp:'image/bmp'};
const handle=async(req,res)=>{const url=req.url.split('?')[0];const send=(status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});res.end(type==='application/json'?JSON.stringify(data):data)};
try{
  if(req.method==='GET'&&staticFiles.has(url)){const [type,data]=staticFiles.get(url);return send(200,data,type)}
  if(req.headers.origin){let host;try{host=new URL(req.headers.origin).host}catch{}if(host!==req.headers.host)fail(403,'不同来源')}
  const secret=fs.readFileSync(tokenPath,'utf8').trim(),sign=n=>createHmac('sha256',secret).update(n).digest('hex');
  if(url==='/api/login'&&req.method==='POST'){
    if(!equal((await bytes(req,512)).toString(),secret))fail(401,'Token 不正确');
    const nonce=randomBytes(24).toString('hex');res.setHeader('Set-Cookie',`jot=${nonce}.${sign(nonce)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${process.env.JOT_HTTPS==='1'?'; Secure':''}`);return send(200,{ok:true})}
  const cookie=(req.headers.cookie||'').match(/(?:^|;\s*)jot=([a-f0-9]{48})\.([a-f0-9]{64})(?:;|$)/);
  if(!(cookie&&equal(cookie[2],sign(cookie[1])))&&!equal(req.headers.authorization,'Bearer '+secret))fail(401,'需要连接 Jot');
  if(url==='/api/groups'){
    if(req.method==='GET')return send(200,catalog());
    if(req.method==='POST'){let op,name;try{({op,name}=JSON.parse(await bytes(req,1024)))}catch{fail(400,'无效请求')}
      if(!validGroup(name)||!['add','delete'].includes(op))fail(400,'分组名称无效或与系统入口重名');
      const list=catalog();if(op==='add'){if(list.includes(name))fail(409,'分组已存在');list.push(name)}else{
        if(!list.includes(name))fail(404,'分组不存在');
        for(const x of all().filter(it=>it.g===name)){const {body,...meta}=x;meta.g='';meta.rev++;meta.updatedAt=new Date().toISOString();writeNote(meta,body,x)}
        list.splice(list.indexOf(name),1)
      }atomic(catalogFile,JSON.stringify(list));return send(200,list)
    }
  }
  if(url==='/api/items'&&req.method==='GET')return send(200,all());
  if(url==='/api/trash'&&req.method==='GET')return send(200,trashNotes());
  const trashMatch=url.match(/^\/api\/trash\/([1-9]\d{0,15})(\/restore)?$/);
  if(trashMatch&&(req.method==='POST'||req.method==='DELETE')){
    const id=Number(trashMatch[1]),file=trashPath(id);
    if(!fs.existsSync(file))fail(404,'回收站中没有此条目');
    if(req.method==='POST'&&trashMatch[2]){
      if(fs.existsSync(notePath(id)))fail(409,'已有同编号条目，无法还原');
      const {body,...meta}=readFile(file);
      fs.renameSync(file,notePath(id));
      // A group may have been removed while the note sat in the trash.
      if(meta.g&&!catalog().includes(meta.g)){meta.g='';meta.rev++;meta.updatedAt=new Date().toISOString();writeNote(meta,body,null)}
      flushDir(trash);flushDir(notes);flushDir(root);return send(200,{...meta,body})}
    if(req.method==='DELETE'){fs.unlinkSync(file);flushDir(trash);flushDir(root);return send(200,{ok:true})}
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
    fs.renameSync(notePath(id),trashPath(id));const now=new Date();fs.utimesSync(trashPath(id),now,now);lastCheckpoint.delete(id);
    flushDir(trash);flushDir(notes);flushDir(root);return send(200,{ok:true})}
  if(match&&req.method==='PUT'){
    const id=Number(match[1]);let x;try{x=JSON.parse(await bytes(req,4*1024*1024))}catch(e){if(e.code===413)throw e;fail(400,'JSON 格式错误')}
    if(x&&typeof x.time!=='string')x.time='';
    if(x&&x.date&&!x.time)x.time='09:00';
    if(!x||!Number.isSafeInteger(id)||x.id!==id||!Number.isInteger(x.rev)||!['TODO','笔记'].includes(x.t)||!['','中','高','低'].includes(x.p)||(x.g!==''&&!catalog().includes(x.g))||typeof x.title!=='string'||typeof x.body!=='string'||!['done','next'].every(k=>typeof x[k]==='boolean')||!Number.isFinite(x.no)||typeof x.date!=='string'||!/^$|^\d{4}-\d{2}-\d{2}$/.test(x.date)||!/^$|^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))fail(400,'条目格式错误');
    const prev=fs.existsSync(notePath(id))?read(id):null;
    if((prev?.rev??0)!==x.rev||(!prev&&fs.existsSync(trashPath(id))))return send(409,{current:prev});
    if(x.next&&(x.done||x.t!=='TODO'||all().filter(y=>y.next&&y.id!==id).length>=3))fail(422,'接下来最多三条未完成待办');
    const meta=Object.fromEntries(['id','t','title','g','p','date','time','done','next','no'].map(k=>[k,x[k]]));const now=new Date().toISOString();meta.createdAt=prev?.createdAt||(Number.isFinite(Date.parse(x.createdAt))?new Date(x.createdAt).toISOString():now);meta.updatedAt=Number.isFinite(Date.parse(x.updatedAt))?new Date(x.updatedAt).toISOString():now;meta.rev=x.rev+1;
    writeNote(meta,x.body,prev);return send(200,{rev:meta.rev})}
  const file=url.match(/^\/api\/assets\/([a-f0-9-]{36}\.([a-z]+))$/);if(file&&Object.hasOwn(mime,file[2])){const dest=path.join(assets,file[1]);if(req.method==='GET'&&fs.existsSync(dest))return send(200,fs.readFileSync(dest),mime[file[2]]);if(req.method==='PUT'){const b=await bytes(req,20*1024*1024);if(!fs.existsSync(dest))atomic(dest,b);else if(!fs.readFileSync(dest).equals(b))fail(409,'附件名称冲突');return send(200,{ok:true})}}
  fail(404,'未找到资源');
}catch(e){send(Number.isInteger(e.code)?e.code:500,{message:Number.isInteger(e.code)?e.message:'服务端文件操作失败'})}
};
const purged=purgeTrash();if(purged)console.log(`回收站已清理 ${purged} 条超过 30 天的记录`);
setInterval(()=>{const n=purgeTrash();if(n)console.log(`回收站已清理 ${n} 条超过 30 天的记录`)},60*60*1000).unref();
(tls?https.createServer(tls,handle):http.createServer(handle)).listen(Number(process.env.PORT||4173),process.env.HOST||'127.0.0.1',function(){console.log(`Jot: ${tls?'https':'http'}://${this.address().address}:${this.address().port}  Token 文件: ${tokenPath}`)});
startReminders({root,readAll:all});
