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
    if(stat.mtimeMs!==configCache.mtime){
      const value=JSON.parse(fs.readFileSync(file,'utf8'));
      configCache={mtime:stat.mtimeMs,value:value&&typeof value==='object'?{...value,root}:value};
    }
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
  // DSH 的登录 Cookie 由 profile 里的持久密钥签名，重启 DSH 不会失效；把它落盘复用，
  // 这样 Jot 重启后不必再用 token 换一次（token 只在 Cookie 缺失或被拒时才需要）。
  const saved=readSavedCookie(cfg);
  if(saved){cookieCache.set(key,{value:saved,expires:Date.now()+20*864e5});return saved}
  const url=new URL('/',cfg.dshUrl);url.searchParams.set('token',cfg.dshToken);
  const response=await dshRequest(cfg,url,{headers:{Accept:'text/html'}});
  const line=[].concat(response.headers['set-cookie']||[]).find(value=>/^dsh-auth-/.test(value));
  if(!line)throw Object.assign(Error('DSH token 未换到登录 Cookie'),{status:502});
  const value=line.split(';')[0];
  cookieCache.set(key,{value,expires:Date.now()+20*864e5});
  saveCookie(cfg,value);
  return value;
}
const rejectedCookie=error=>/401|unauthorized/i.test(String(error?.message||''));
const cookieFile=cfg=>cfg.root?path.join(cfg.root,'ai-cookie.json'):'';
function readSavedCookie(cfg){
  const file=cookieFile(cfg);if(!file)return '';
  try{
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    return data&&data.url===cfg.dshUrl&&typeof data.cookie==='string'&&data.expires>Date.now()?data.cookie:'';
  }catch{return ''}
}
function saveCookie(cfg,cookie){
  const file=cookieFile(cfg);if(!file)return;
  try{
    const tmp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify({url:cfg.dshUrl,cookie,expires:Date.now()+29*864e5}),{mode:0o600});
    fs.renameSync(tmp,file);
  }catch{}
}
function forgetCookie(cfg){
  cookieCache.delete(cfg.dshUrl+'|'+cfg.dshToken);
  const file=cookieFile(cfg);if(!file)return;
  try{fs.unlinkSync(file)}catch{}
}
async function rpcArgs(cfg,method,args,retry=true){
  const cookie=await cookieFor(cfg);
  const url=new URL(cfg.dshUrl.replace(/\/+$/,'')+'/api/'+method);
  const payload=JSON.stringify({type:'client-request',rpcId:randomUUID(),method,payload:{args}});
  const response=await dshRequest(cfg,url,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json',Origin:originOf(cfg),Cookie:cookie},payload});
  if(response.status===401){
    if(retry&&cfg.dshToken){forgetCookie(cfg);return rpcArgs(cfg,method,args,false)}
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
async function rpc(cfg,method,request,retry=true){return rpcArgs(cfg,method,{request},retry)}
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
    socket.on('error',error=>{if(!stopped){stopped=true;if(rejectedCookie(error))forgetCookie(cfg);sink.error(error)}});
    if(stopped){try{socket.close()}catch{};return}
    timer=setInterval(()=>{try{socket?.ping()}catch{}},30000);
  };
  start().catch(error=>sink.error(error));
  return ()=>{stopped=true;clearInterval(timer);try{socket?.close()}catch{}};
}

// DSH forwards human-interaction waterfalls (ask_user_question, approvals) to
// connected clients. Jot keeps one event stream open and relays only the
// sessions it created or a panel registered; answers travel back through
// $events/result so the waiting tool call can continue.
const knownSessions=new Set();
const interactionBridge={cfg:null,socket:null,opening:false,clientId:'',pending:new Map(),subscribers:new Set(),retry:null,ping:null};
const approvalWaitMs=5*60*1000;
function clearInteractionTimer(item){
  if(!item?.timer)return;
  clearTimeout(item.timer);
  item.timer=null;
}

function interactionView(item){
  if(item.kind==='approval')return{
    eventId:item.eventId,sessionId:item.sessionId,kind:'approval',toolName:item.request.toolName,
    callId:item.request.callId,reason:item.request.reason,displayReason:item.request.displayReason,
  };
  return{eventId:item.eventId,sessionId:item.sessionId,kind:'question',questions:item.request.questions,wait:item.request.wait};
}
function sendInteraction(res,data){
  if(res.writableEnded)return;
  try{res.write('data: '+JSON.stringify(data)+'\n\n')}catch{}
}
function broadcastInteraction(data,sessionId){
  for(const subscriber of interactionBridge.subscribers){
    if(sessionId&&subscriber.sessionId!==sessionId)continue;
    sendInteraction(subscriber.res,data);
  }
}
function scheduleInteractionReconnect(){
  if(interactionBridge.retry||!interactionBridge.cfg)return;
  interactionBridge.retry=setTimeout(()=>{
    interactionBridge.retry=null;
    void openInteractionStream(interactionBridge.cfg).catch(()=>{});
  },3000);
  interactionBridge.retry.unref?.();
}
async function delegateInteraction(eventId){
  const cfg=interactionBridge.cfg,clientId=interactionBridge.clientId;
  if(!cfg||!clientId)return;
  try{await rpcArgs(cfg,'$events/result',{clientId,eventId,outcome:{kind:'next'}})}catch{}
}
function handleInteractionEvent(value){
  if(!value||typeof value!=='object')return;
  if(value.type==='ready'){interactionBridge.clientId=String(value.clientId||'');return}
  if(value.type==='cancel'){
    const item=interactionBridge.pending.get(String(value.eventId||''));
    if(!item)return;
    clearInteractionTimer(item);
    interactionBridge.pending.delete(item.eventId);
    broadcastInteraction({type:'cancel',eventId:item.eventId},item.sessionId);
    return;
  }
  if(value.type!=='waterfall'||!value.eventId)return;
  const request=value.request||{};
  const sessionId=String(value.agentId||'');
  if(value.event!=='user-questions/request'&&value.event!=='approval/request'){void delegateInteraction(value.eventId);return}
  if(!sessionId||!knownSessions.has(sessionId)){void delegateInteraction(value.eventId);return}
  if(value.event==='user-questions/request'&&(!Array.isArray(request.questions)||request.questions.length===0)){void delegateInteraction(value.eventId);return}
  if(value.event==='approval/request'&&typeof request.toolName!=='string'){void delegateInteraction(value.eventId);return}
  const item={
    eventId:String(value.eventId),sessionId,
    kind:value.event==='approval/request'?'approval':'question',request,
  };
  clearInteractionTimer(interactionBridge.pending.get(item.eventId));
  if(item.kind==='approval'){
    item.timer=setTimeout(()=>{
      if(interactionBridge.pending.get(item.eventId)!==item)return;
      interactionBridge.pending.delete(item.eventId);
      broadcastInteraction({type:'cancel',eventId:item.eventId},item.sessionId);
      void delegateInteraction(item.eventId);
    },approvalWaitMs);
    item.timer.unref?.();
  }
  interactionBridge.pending.set(item.eventId,item);
  broadcastInteraction({type:'interaction',interaction:interactionView(item)},item.sessionId);
}
async function openInteractionStream(cfg){
  interactionBridge.cfg=cfg;
  if(interactionBridge.socket||interactionBridge.opening)return;
  interactionBridge.opening=true;
  let socket=null;
  try{
    const cookie=await cookieFor(cfg);
    const base=new URL(cfg.dshUrl);
    const url=new URL('api/remote.mux',base.href.endsWith('/')?base.href:base.href+'/');
    url.protocol=base.protocol==='https:'?'wss:':'ws:';
    const ca=cfg.dshCa?fs.readFileSync(cfg.dshCa):undefined;
    socket=new WebSocket(url,{headers:{Cookie:cookie,Origin:base.origin},ca,rejectUnauthorized:cfg.dshInsecure?false:undefined});
    interactionBridge.socket=socket;
    const streamId=randomUUID();
    let stopped=false;
    const finish=reason=>{
      if(stopped)return;
      stopped=true;
      try{socket?.close()}catch{}
      clearInterval(interactionBridge.ping);interactionBridge.ping=null;
      if(interactionBridge.socket===socket)interactionBridge.socket=null;
      interactionBridge.clientId='';
      for(const item of interactionBridge.pending.values()){
        clearInteractionTimer(item);
        broadcastInteraction({type:'cancel',eventId:item.eventId},item.sessionId);
      }
      interactionBridge.pending.clear();
      if(reason)broadcastInteraction({type:'error',message:reason.message||'AI 互动连接中断'});
      scheduleInteractionReconnect();
    };
    socket.on('open',()=>{
      if(stopped)return;
      socket.send(JSON.stringify({type:'open',streamId,endpoint:'$events',payload:{args:{}}}));
    });
    socket.on('message',raw=>{
      if(stopped)return;
      let frame;try{frame=JSON.parse(raw.toString())}catch{return}
      if(frame.streamId&&frame.streamId!==streamId)return;
      if(frame.type==='item')handleInteractionEvent(frame.value);
      else if(frame.type==='end')finish();
      else if(frame.type==='error')finish(Object.assign(Error(frame.error?.message||'AI 互动连接中断'),{dshCode:frame.error?.code}));
    });
    socket.on('close',()=>finish());
    socket.on('error',error=>{if(rejectedCookie(error))forgetCookie(cfg);finish(error)});
    interactionBridge.ping=setInterval(()=>{try{socket?.ping()}catch{}},30000);
    interactionBridge.ping.unref?.();
  }catch(error){
    interactionBridge.socket=null;
    broadcastInteraction({type:'error',message:error.message||'AI 互动连接中断'});
    scheduleInteractionReconnect();
    throw error;
  }finally{interactionBridge.opening=false}
}
async function answerInteraction(cfg,eventId,value){
  const item=interactionBridge.pending.get(eventId);
  if(!item)throw Object.assign(Error('这个提问已经结束'),{status:409});
  const clientId=interactionBridge.clientId;
  if(!clientId)throw Object.assign(Error('AI 互动连接未就绪'),{status:503});
  await rpcArgs(cfg,'$events/result',{clientId,eventId,outcome:{kind:'result',value}});
  clearInteractionTimer(item);
  interactionBridge.pending.delete(eventId);
  broadcastInteraction({type:'settled',eventId},item.sessionId);
}
const recommendedSuffix=/\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/i;
function submittedOptionLabel(question,label){
  const stripped=label.replace(recommendedSuffix,'');
  return (Array.isArray(question.options)?question.options:[]).some(option=>option?.label===stripped)?label:stripped;
}
function normalizeInteractionAnswers(questions,input){
  if(!Array.isArray(input))throw Object.assign(Error('回答格式无效'),{status:400});
  const byId=new Map();
  for(const answer of input){
    if(!answer||typeof answer.id!=='string'||!Array.isArray(answer.selected)||!answer.selected.every(value=>typeof value==='string')){
      throw Object.assign(Error('回答格式无效'),{status:400});
    }
    if(answer.custom!==undefined&&typeof answer.custom!=='string')throw Object.assign(Error('回答格式无效'),{status:400});
    if(byId.has(answer.id))throw Object.assign(Error('回答格式无效'),{status:400});
    byId.set(answer.id,answer);
  }
  if(byId.size!==questions.length)throw Object.assign(Error('请回答每个问题'),{status:400});
  return questions.map(question=>{
    const answer=byId.get(question.id);
    if(!answer)throw Object.assign(Error('请回答每个问题'),{status:400});
    const custom=typeof answer.custom==='string'?answer.custom.trim():'';
    return{id:question.id,selected:answer.selected.map(value=>submittedOptionLabel(question,value)),...(custom?{custom}:{})};
  });
}

export async function handleAi(req,res,rawUrl,root){
  const url=new URL(rawUrl,'http://jot');
  try{
    if(url.pathname==='/api/ai/status'&&req.method==='GET'){
      const cfg=readConfig(root);
      if(!cfg?.dshUrl)return json(res,200,{configured:false});
      try{
        await cookieFor(cfg);
        void openInteractionStream(cfg).catch(()=>{});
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
      knownSessions.add(sessionId);
      void openInteractionStream(cfg).catch(()=>{});
      const title=String(input.title||'').trim().slice(0,80);
      if(title)await rpc(cfg,'session/rename',{sessionId,title:'Jot · '+title}).catch(()=>{});
      return json(res,200,{sessionId,cwd:cfg.cwd||'',workspaceId});
    }
    if(url.pathname==='/api/ai/interactions/register'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      const sessionId=String(input.sessionId||'').trim();
      if(!sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      knownSessions.add(sessionId);
      void openInteractionStream(cfg).catch(()=>{});
      return json(res,200,{registered:true});
    }
    if(url.pathname==='/api/ai/prompt'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      if(!input.sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      const text=String(input.text||'').trim();
      if(!text)throw Object.assign(Error('消息为空'),{status:400});
      const itemId=input.itemId&&/^\d{1,16}$/.test(String(input.itemId))?String(input.itemId):'';
      let prompt=text;
      if(itemId){
        const title=String(input.itemTitle||'').replace(/\s+/g,' ').trim().slice(0,80);
        const kind=input.itemType==='TODO'?'待办':'笔记';
        const origin=title?'当前会话从Jot客户端的「'+title+'」'+kind+'界面发起。':'当前会话从Jot客户端的'+kind+'界面发起。';
        prompt+='\n\n['+origin+' Jot 条目 ID: '+itemId+']';
      }else{
        prompt+='\n\n[当前会话从Jot客户端发起]';
      }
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
    if(url.pathname==='/api/ai/interactions/answer'&&req.method==='POST'){
      const cfg=needConfig(root,res),input=await body(req);
      const eventId=String(input.eventId||'');
      const item=interactionBridge.pending.get(eventId);
      if(!item)throw Object.assign(Error('这个提问已经结束'),{status:409});
      let value;
      if(item.kind==='approval'){
        if(input.decision!=='allowed-once'&&input.decision!=='rejected')throw Object.assign(Error('确认结果无效'),{status:400});
        value=input.decision;
      }else{
        value={answers:normalizeInteractionAnswers(item.request.questions,input.answers)};
      }
      await answerInteraction(cfg,eventId,value);
      return json(res,200,{answered:true});
    }
    if(url.pathname==='/api/ai/interactions/stream'&&req.method==='GET'){
      const cfg=needConfig(root,res),sessionId=String(url.searchParams.get('sessionId')||'').trim();
      if(!sessionId)throw Object.assign(Error('缺少会话'),{status:400});
      knownSessions.add(sessionId);
      await cookieFor(cfg);
      void openInteractionStream(cfg).catch(()=>{});
      res.writeHead(200,{
        'Content-Type':'text/event-stream; charset=utf-8',
        'Cache-Control':'no-cache, no-transform',
        'Connection':'keep-alive',
        'X-Accel-Buffering':'no',
      });
      const subscriber={res,sessionId};
      interactionBridge.subscribers.add(subscriber);
      const send=data=>sendInteraction(res,data);
      send({type:'snapshot',items:[...interactionBridge.pending.values()].filter(item=>item.sessionId===sessionId).map(interactionView)});
      const ping=setInterval(()=>{if(!res.writableEnded)res.write(': ping\n\n')},15000);
      const finish=()=>{
        clearInterval(ping);
        interactionBridge.subscribers.delete(subscriber);
        if(!res.writableEnded)res.end();
      };
      res.on('close',finish);
      return;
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
