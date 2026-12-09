// Jot's AI bridge: the browser only talks to these routes; DSH credentials stay
// in data/ai.json on this server. Messages are not stored here — DSH is the
// source of truth, and the panel re-opens a Session's follow stream each time.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

const json=(res,status,data)=>{if(res.headersSent)return;res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
const originOf=cfg=>new URL(cfg.dshUrl).origin;
let configCache={mtime:0,value:null};
const cookieCache=new Map();

function readConfig(root){
  const file=path.join(root,'ai.json');
  try{
    const stat=fs.statSync(file);
    if(stat.mtimeMs!==configCache.mtime)configCache={mtime:stat.mtimeMs,value:JSON.parse(fs.readFileSync(file,'utf8'))};
    return configCache.value;
  }catch{return null}
}
function needConfig(root,res){
  const cfg=readConfig(root);
  if(!cfg?.dshUrl)throw Object.assign(Error('未配置 DSH：请在 data/ai.json 填写 dshUrl 和 dshToken/dshCookie'),{status:503});
  return cfg;
}
async function body(req,limit=1024*1024){
  const chunks=[];let size=0;
  for await(const chunk of req){
    if((size+=chunk.length)>limit)throw Object.assign(Error('内容过大'),{status:413});
    chunks.push(chunk);
  }
  const text=Buffer.concat(chunks).toString('utf8').trim();
  if(!text)return{};
  try{return JSON.parse(text)}catch{throw Object.assign(Error('请求格式无效'),{status:400})}
}
function dshRequest(cfg,url,{method='GET',headers={},payload,timeout=30000}={}){
  const mod=url.protocol==='http:'?http:https,ca=cfg.dshCa?fs.readFileSync(cfg.dshCa):undefined;
  return new Promise((resolve,reject)=>{
    const req=mod.request(url,{method,headers,ca,rejectUnauthorized:cfg.dshInsecure?false:undefined},res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>8*1024*1024){req.destroy(new Error('DSH 响应过大'));return}chunks.push(chunk)});
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);
    req.setTimeout(timeout,()=>req.destroy(new Error('DSH 请求超时')));
    if(payload!==undefined)req.write(payload);
    req.end();
  });
}
async function cookieFor(cfg){
  if(cfg.dshCookie)return cfg.dshCookie;
  if(!cfg.dshToken)throw Object.assign(Error('data/ai.json 缺少 dshToken 或 dshCookie'),{status:503});
  const key=cfg.dshUrl+'|'+cfg.dshToken,hit=cookieCache.get(key);
  if(hit&&hit.expires>Date.now())return hit.value;
  const url=new URL('/',cfg.dshUrl);url.searchParams.set('token',cfg.dshToken);
  const response=await dshRequest(cfg,url,{headers:{Accept:'text/html'}});
  const line=[].concat(response.headers['set-cookie']||[]).find(value=>/^dsh-auth-/.test(value));
  if(!line)throw Object.assign(Error('DSH token 未换到登录 Cookie'),{status:502});
  const value=line.split(';')[0];
  cookieCache.set(key,{value,expires:Date.now()+20*864e5});
  return value;
}
async function rpc(cfg,method,request,retry=true){
  const cookie=await cookieFor(cfg);
  const url=new URL(cfg.dshUrl.replace(/\/+$/,'')+'/api/'+method);
  const payload=JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload:{args:{request}}});
  const response=await dshRequest(cfg,url,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json',Origin:originOf(cfg),Cookie:cookie},payload});
  if(response.status===401){
    if(retry&&cfg.dshToken){cookieCache.delete(cfg.dshUrl+'|'+cfg.dshToken);return rpc(cfg,method,request,false)}
    throw Object.assign(Error('DSH 登录已失效，请更新 data/ai.json 里的凭据'),{status:401});
  }
  let data;
  try{data=JSON.parse(response.text)}catch{throw Object.assign(Error('DSH 返回了无法解析的响应'),{status:502})}
  const result=data.result;
  if(!result||!result.ok){
    const error=result?.error||{};
    const failure=Object.assign(Error(error.message||('DSH '+method+' 失败')),{status:502,dshCode:error.code});
    throw failure;
  }
  return result.value;
}
// Sessions grouped by `cwd` alone still land in DSH's unfiled list. Resolve the
// directory to a real Workspace so Jot conversations sit under JotData.
const workspaceIds=new Map();
async function workspaceFor(cfg){
  if(!cfg.cwd)return '';
  const cached=workspaceIds.get(cfg.cwd);
  if(cached)return cached;
  const value=await rpc(cfg,'workspace/create',{path:cfg.cwd});
  const workspaceId=value?.workspace?.workspaceId;
  if(!workspaceId)throw Error('无法关联 DSH 工作区');
  workspaceIds.set(cfg.cwd,workspaceId);
  return workspaceId;
}
function follow(cfg,sessionId,sink){
  let socket=null,stopped=false,timer=null;
  const start=async()=>{
    const cookie=await cookieFor(cfg);
    const base=new URL(cfg.dshUrl);
    const url=new URL('api/remote.mux',base.href.endsWith('/')?base.href:base.href+'/');
    url.protocol=base.protocol==='https:'?'wss:':'ws:';
    const ca=cfg.dshCa?fs.readFileSync(cfg.dshCa):undefined;
    socket=new WebSocket(url,{headers:{Cookie:cookie,Origin:base.origin},ca,rejectUnauthorized:cfg.dshInsecure?false:undefined});
    const streamId=randomUUID();
    socket.on('open',()=>{
      if(stopped)return;
      socket.send(JSON.stringify({type:'open',streamId,endpoint:'session/follow',payload:{args:{request:{
        address:{kind:'session',sessionId},activate:true,assistantStream:true,
        maxMessages:50,turnWindow:{minMessages:50,minTurns:2},
      }}}}));
    });
    socket.on('message',raw=>{
      if(stopped)return;
      let frame;
      try{frame=JSON.parse(raw.toString())}catch{return}
      if(frame.streamId&&frame.streamId!==streamId)return;
      if(frame.type==='item'){
        const value=frame.value;
        if(value?.type==='snapshot')sink.snapshot(value);
        else if(value?.type==='event')sink.entry(value);
        else if(value?.type==='assistant-stream')sink.assistant(value.frame);
      }else if(frame.type==='end'){
        stopped=true;sink.end();
      }else if(frame.type==='error'){
        stopped=true;sink.error(Object.assign(Error(frame.error?.message||'DSH 流失败'),{dshCode:frame.error?.code}));
      }
    });
    socket.on('close',()=>{if(!stopped){stopped=true;sink.end()}});
    socket.on('error',error=>{if(!stopped){stopped=true;sink.error(error)}});
    if(stopped){try{socket.close()}catch{};return}
    timer=setInterval(()=>{try{socket?.ping()}catch{}},30000);
  };
  start().catch(error=>sink.error(error));
  return ()=>{stopped=true;clearInterval(timer);try{socket?.close()}catch{}};
}

export async function handleAi(req,res,rawUrl,root){
  const url=new URL(rawUrl,'http://jot');
  try{
    if(url.pathname==='/api/ai/status'&&req.method==='GET'){
      const cfg=readConfig(root);
      if(!cfg?.dshUrl)return json(res,200,{configured:false});
      try{
        await cookieFor(cfg);
        const workspaceId=await workspaceFor(cfg).catch(()=> '');
        return json(res,200,{configured:true,authenticated:true,cwd:cfg.cwd||'',workspaceId});
      }catch(error){return json(res,200,{configured:true,authenticated:false,message:error.message,cwd:cfg.cwd||''})}
    }
    if(url.pathname==='/api/ai/sessions'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      const request={};
      const workspaceId=await workspaceFor(cfg).catch(()=> '');
      if(workspaceId)request.workspaceId=workspaceId;
      else if(cfg.cwd)request.cwd=cfg.cwd;
      if(cfg.agentPreset)request.agentPreset=cfg.agentPreset;
      const value=await rpc(cfg,'session/create',request);
      const sessionId=value.sessionId;
      const title=String(input.title||'').trim().slice(0,80);
      if(title)await rpc(cfg,'session/rename',{sessionId,title:'Jot · '+title}).catch(()=>{});
      return json(res,200,{sessionId,cwd:cfg.cwd||'',workspaceId});
    }
    if(url.pathname==='/api/ai/prompt'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      if(!input.sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      const text=String(input.text||'').trim();
      if(!text)throw Object.assign(Error('消息为空'),{status:400});
      let prompt=text;
      if(input.itemId&&/^\d{1,16}$/.test(String(input.itemId)))prompt+='\n\n[Jot 条目 ID: '+input.itemId+']';
      const requestId=input.requestId||randomUUID();
      await rpc(cfg,'session/prompt',{
        requestId,sessionId:input.sessionId,mode:'queue',
        content:[{type:'text',text:prompt}],
        clientTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Shanghai',
      });
      return json(res,200,{accepted:true,requestId});
    }
    if(url.pathname==='/api/ai/page'&&req.method==='GET'){
      const cfg=needConfig(root,res),sessionId=url.searchParams.get('sessionId');
      if(!sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      const request={address:{kind:'session',sessionId},maxMessages:Math.min(500,Math.max(1,Number(url.searchParams.get('maxMessages'))||50)),turnWindow:{minMessages:50,minTurns:2}};
      const rawBefore=url.searchParams.get('beforeSeq');
      if(rawBefore!==null){
        const before=Number(rawBefore);
        if(Number.isFinite(before)&&before>=0)request.beforeSeq=before;
      }
      return json(res,200,await rpc(cfg,'session/page',request));
    }
    if(url.pathname==='/api/ai/cancel'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      if(!input.sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      await rpc(cfg,'session/cancel',{sessionId:input.sessionId});
      return json(res,200,{cancelled:true});
    }
    if(url.pathname==='/api/ai/stream'&&req.method==='GET'){
      const cfg=needConfig(root,res),sessionId=url.searchParams.get('sessionId');
      if(!sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      await cookieFor(cfg);
      res.writeHead(200,{
        'Content-Type':'text/event-stream; charset=utf-8',
        'Cache-Control':'no-cache, no-transform',
        'Connection':'keep-alive',
        'X-Accel-Buffering':'no',
      });
      let closed=false;
      const send=(event,data)=>{if(!closed&&!res.writableEnded)res.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n')};
      const ping=setInterval(()=>{if(!closed&&!res.writableEnded)res.write(': ping\n\n')},15000);
      let stop=()=>{};
      const finish=()=>{if(closed)return;closed=true;clearInterval(ping);stop();if(!res.writableEnded)res.end()};
      res.on('close',finish);
      send('ready',{});
      stop=follow(cfg,sessionId,{
        snapshot:value=>send('snapshot',value),
        entry:value=>send('entry',value),
        assistant:value=>send('assistant',value),
        error:error=>{send('error',{message:error.message||'DSH 流失败',code:error.dshCode});finish()},
        end:()=>{send('end',{});finish()},
      });
      return;
    }
    return json(res,404,{message:'未知 AI 接口'});
  }catch(error){
    if(!res.headersSent)return json(res,error.status||500,{message:error.message||'AI 请求失败'});
    try{res.end()}catch{}
  }
}
