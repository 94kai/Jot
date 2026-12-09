import {useCallback,useEffect,useRef,useState} from 'react';
import {createModel,reset,applyEntry,applyFrame} from './chat-model.js';
import {loadThread,saveThread,loadDraft,saveDraft} from './store.js';
import {Markdown} from './markdown.jsx';

const keyOf=scope=>scope.kind==='item'?'item:'+scope.id:'global';
const labelOf=scope=>scope.kind==='item'
  ?(scope.type==='TODO'?'待办':'笔记')+' · '+(scope.title||'无标题')+' · #'+scope.id
  :'全局 AI';
const sparkle='M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 10.9 10.1 9z';
const pad=value=>String(value).padStart(2,'0');
function timeLabel(value){
  if(!value)return '';
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return '';
  const now=new Date();
  const same=(a,b)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();
  const time=pad(date.getHours())+':'+pad(date.getMinutes());
  if(same(date,now))return time;
  const yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
  if(same(date,yesterday))return '昨天 '+time;
  if(date.getFullYear()===now.getFullYear())return (date.getMonth()+1)+'月'+date.getDate()+'日 '+time;
  return date.getFullYear()+'年'+(date.getMonth()+1)+'月'+date.getDate()+'日 '+time;
}
function Time({value}){
  const label=timeLabel(value);
  return label?<span className="ai-time">{label}</span>:null;
}
function contextLabel(source){
  if(!source)return '上下文';
  if(source.summary)return source.summary;
  if(source.kind==='agent-instructions'){
    const paths=[...new Set((source.changes||[]).map(change=>change.path).filter(Boolean))];
    return paths.length?paths.join(' · '):'AGENTS.md';
  }
  return source.kind||'上下文';
}
function LazyRow({summary,children}){
  const [open,setOpen]=useState(false);
  return <details className="ai-proc-item" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{summary}</summary>
    {open?<div className="ai-proc-body">{children}</div>:null}
  </details>;
}
const firstLine=text=>String(text||'').replace(/[`*_>#-]/g,'').split('\n').map(line=>line.trim()).find(Boolean)?.slice(0,72)||'';
function toolInfo(message){
  let args={};
  try{args=JSON.parse(message.args||'{}')}catch{}
  if(message.name==='bash')return{kind:'命令',label:args.description||args.command||'bash'};
  if(message.name==='skill')return{kind:'技能',label:args.name||args.skill||'skill'};
  if(['read','write','edit','glob','grep','ls'].includes(message.name))return{kind:'文件',label:args.file_path||args.path||args.pattern||message.name};
  return{kind:'工具',label:message.name||'工具'};
}
function isProcess(message){
  if(message.role==='tool')return true;
  if(message.role==='context')return true;
  if(message.role!=='assistant')return false;
  return !(message.blocks||[]).some(block=>block.kind==='text'&&block.text.trim());
}
function ProcessGroup({items,active}){
  const [open,setOpen]=useState(active);
  const previous=useRef(active);
  useEffect(()=>{
    if(previous.current===active)return;
    previous.current=active;
    setOpen(active);
  },[active]);
  const rows=[];
  let first=Infinity,last=-Infinity;
  for(const item of items){
    if(item.time){first=Math.min(first,item.time);last=Math.max(last,item.time)}
    if(item.role==='tool'){rows.push({kind:'tool',item});continue}
    if(item.role==='context'){rows.push({kind:'context',item});continue}
    for(const block of item.blocks||[])if(block.kind==='reasoning'&&block.text.trim())rows.push({kind:'reason',text:block.text,time:item.time});
  }
  const end=active?Date.now():last;
  const seconds=Number.isFinite(first)&&Number.isFinite(end)?Math.max(0,Math.round((end-first)/1000)):0;
  const duration=seconds>=1?' · '+seconds+' 秒':'';
  return <details className="ai-process" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>
      <span className={active?'ai-dot running':'ai-dot'} aria-hidden="true"/>
      <span className="ai-proc-label">{active?'运行中':'已完成'}{duration}</span>
    </summary>
    <div className="ai-proc-list">
      {rows.map((row,index)=>{
        if(row.kind==='reason')return <LazyRow key={'r'+index} summary={<><span className="ai-proc-kind">思考</span><span className="ai-proc-line">{firstLine(row.text)}</span></>}>
          <Markdown text={row.text}/>
        </LazyRow>;
        if(row.kind==='context')return <LazyRow key={'c'+row.item.id} summary={<><span className="ai-proc-kind">上下文</span><span className="ai-proc-line">{contextLabel(row.item.source)}</span></>}>
          <pre className="ai-proc-text">{row.item.text||'（无内容）'}</pre>
        </LazyRow>;
        const info=toolInfo(row.item);
        return <LazyRow key={'t'+row.item.id} summary={<><span className="ai-proc-kind">{info.kind}</span><span className="ai-proc-line">{info.label}</span></>}>
          {row.item.args?<pre>{row.item.args}</pre>:null}
          {row.item.result?<pre>{row.item.result}</pre>:null}
        </LazyRow>;
      })}
    </div>
  </details>;
}
function Conversation({messages,running}){
  const nodes=[];let group=[];
  const flush=active=>{
    if(!group.length)return;
    nodes.push(<ProcessGroup key={'process:'+group[0].id} items={group} active={active}/>);
    group=[];
  };
  messages.forEach((message,index)=>{
    if(isProcess(message)){group.push(message);return}
    if(message.role==='assistant'){
      const reasoning=(message.blocks||[]).filter(block=>block.kind==='reasoning'&&block.text.trim());
      if(reasoning.length)group.push({...message,id:message.id+':process',blocks:reasoning});
    }
    flush(running&&index===messages.length-1);
    nodes.push(<Message key={message.id} message={message}/>);
  });
  flush(running);
  return nodes;
}

function Spark(){
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d={sparkle}/></svg>;
}
function Assistant({message}){
  const blocks=(message.blocks||[]).filter(block=>block.kind==='text');
  return <div className="ai-row assistant">
    <div className="ai-assistant-stack">
      <div className="ai-assistant" data-streaming={message.streaming||undefined}>
        {blocks.length===0&&message.streaming?<p className="ai-muted">正在思考…</p>:null}
        {blocks.map((block,index)=>{
          if(block.kind==='text')return <Markdown key={index} text={block.text}/>;
          return null;
        })}
        {message.streaming?<span className="ai-caret" aria-hidden="true"/>:null}
        {message.abandoned?<p className="ai-muted">生成已中断</p>:null}
      </div>
      <Time value={message.time}/>
    </div>
  </div>;
}
function Message({message}){
  if(message.role==='user')return <div className={'ai-row user'+(message.pending?' pending':'')}><div className="ai-user-stack"><div className="ai-bubble">{message.text}</div><Time value={message.time}/></div></div>;
  if(message.role==='error')return <div className="ai-error">{message.text}</div>;
  if(message.role==='tool')return <details className="ai-tool">
    <summary>
      <span className={message.pending?'ai-dot running':'ai-dot'} aria-hidden="true"/>
      <span className="ai-tool-status">{message.pending?'运行中':'已完成'}</span>
      <span className="ai-tool-name">{message.name||'工具'}</span>
    </summary>
    {message.args?<pre>{message.args}</pre>:null}
    {message.result?<pre>{message.result}</pre>:null}
  </details>;
  return <Assistant message={message}/>;
}

export function AiApp({bridge,onReady}){
  const [open,setOpen]=useState(false);
  const [scope,setScope]=useState(null);
  const [sessionId,setSessionId]=useState(null);
  const [draft,setDraft]=useState('');
  const [sending,setSending]=useState(false);
  const [stopping,setStopping]=useState(false);
  const [connected,setConnected]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [version,setVersion]=useState(0);
  const [width,setWidth]=useState(()=>{
    const saved=Number(localStorage.getItem('jot.ai.width'));
    return Number.isFinite(saved)&&saved>=360?Math.min(900,saved):480;
  });

  const model=useRef(createModel());
  const stream=useRef(null);
  const scopeRef=useRef(null);
  const sessionRef=useRef(null);
  const draftRef=useRef('');
  const frameTimer=useRef(0);
  const listRef=useRef(null);
  const atBottom=useRef(true);
  const openGen=useRef(0);

  const bump=useCallback(()=>setVersion(value=>value+1),[]);
  const bumpSoon=useCallback(()=>{
    if(frameTimer.current)return;
    frameTimer.current=setTimeout(()=>{frameTimer.current=0;bump()},55);
  },[bump]);
  const stopStream=useCallback(()=>{
    if(stream.current){stream.current.close();stream.current=null}
    clearTimeout(frameTimer.current);frameTimer.current=0;
    setConnected(false);
  },[]);
  const startStream=useCallback(id=>{
    stopStream();
    const source=new EventSource('/api/ai/stream?sessionId='+encodeURIComponent(id));
    stream.current=source;
    source.addEventListener('ready',()=>{setConnected(true);setError('')});
    source.addEventListener('snapshot',event=>{
      try{reset(model.current,JSON.parse(event.data));bump()}catch{}
    });
    source.addEventListener('entry',event=>{
      try{applyEntry(model.current,JSON.parse(event.data))}catch{}
      bump();
    });
    source.addEventListener('assistant',event=>{
      try{applyFrame(model.current,JSON.parse(event.data))}catch{}
      bumpSoon();
    });
    source.addEventListener('error',event=>{
      if(event.data===undefined){setConnected(false);return}
      let message='AI 连接中断';
      try{message=JSON.parse(event.data).message||message}catch{}
      setError(message);setConnected(false);
    });
    source.addEventListener('end',()=>{
      setConnected(false);
      source.close();
      if(stream.current===source)stream.current=null;
    });
    source.onopen=()=>setConnected(true);
    source.onerror=()=>setConnected(false);
  },[bump,bumpSoon,stopStream]);

  const openFor=useCallback(async next=>{
    if(!next)return;
    const generation=++openGen.current;
    stopStream();
    scopeRef.current=next;
    setOpen(true);setScope(next);setError('');setNotice('');setSending(false);
    setSessionId(null);sessionRef.current=null;
    model.current=createModel();bump();
    const currentDraft=loadDraft(keyOf(next));
    draftRef.current=currentDraft;setDraft(currentDraft);
    const [status,thread]=await Promise.all([
      fetch('/api/ai/status').then(response=>response.json()).catch(()=>null),
      loadThread(keyOf(next)),
    ]);
    if(generation!==openGen.current)return;
    if(status&&!status.configured)setError(status.message||'未配置 DSH：请在 data/ai.json 填写连接信息');
    else if(status&&status.authenticated===false)setError(status.message||'DSH 登录失效');
    const configCwd=status?.cwd||'';
    const configWorkspace=status?.workspaceId||'';
    const stale=thread?.sessionId&&(configWorkspace?thread.workspaceId!==configWorkspace:configCwd?thread.cwd!==configCwd:false);
    if(thread?.sessionId&&!stale){
      setSessionId(thread.sessionId);sessionRef.current=thread.sessionId;
      startStream(thread.sessionId);
    }else if(thread?.sessionId){
      const workspace=configCwd.split('/').filter(Boolean).pop()||configCwd;
      setNotice('上次会话不在「'+workspace+'」工作区，已开始新会话');
    }
    atBottom.current=true;
  },[bump,startStream,stopStream]);

  useEffect(()=>{onReady?.(openFor)},[onReady,openFor]);

  const newThread=useCallback(()=>{
    stopStream();
    setSessionId(null);sessionRef.current=null;
    model.current=createModel();bump();
    setError('');setNotice('');
  },[bump,stopStream]);
  const close=useCallback(()=>{stopStream();setOpen(false)},[stopStream]);
  const startResize=useCallback(event=>{
    event.preventDefault();
    const startX=event.clientX;
    const panel=event.currentTarget.parentElement;
    const startWidth=panel?.getBoundingClientRect().width||width;
    const move=moveEvent=>{
      const next=Math.round(Math.min(900,Math.max(360,startWidth+(startX-moveEvent.clientX))));
      setWidth(next);
      try{localStorage.setItem('jot.ai.width',String(next))}catch{}
    };
    const stop=()=>{
      window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',stop);
      document.body.classList.remove('ai-resizing');
    };
    document.body.classList.add('ai-resizing');
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',stop);
  },[width]);

  const ensureSession=useCallback(async current=>{
    if(sessionRef.current)return sessionRef.current;
    const response=await fetch('/api/ai/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:labelOf(current)})});
    const data=await response.json();
    if(!response.ok)throw Error(data.message||'创建会话失败');
    const thread={sessionId:data.sessionId,title:labelOf(current),cwd:data.cwd||'',workspaceId:data.workspaceId||'',updatedAt:Date.now()};
    await saveThread(keyOf(current),thread);
    setSessionId(data.sessionId);sessionRef.current=data.sessionId;
    setNotice('');
    startStream(data.sessionId);
    return data.sessionId;
  },[startStream]);

  const cancelRun=useCallback(async()=>{
    const id=sessionRef.current;
    if(!id||stopping)return;
    setStopping(true);
    try{
      const response=await fetch('/api/ai/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:id})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(data.message||'停止失败');
    }catch(cancelError){
      setError(cancelError.message||'停止失败');
    }finally{
      setStopping(false);
    }
  },[stopping]);

  const send=useCallback(async event=>{
    event?.preventDefault();
    const text=draftRef.current.trim();
    const current=scopeRef.current;
    if(!text||sending||!current)return;
    setSending(true);setError('');
    try{
      if(current.kind==='item'){
        try{await bridge?.flushItem?.(current.id)}catch(flushError){throw Error(flushError.message||'条目尚未保存，先稍后再发')}
      }
      const id=await ensureSession(current);
      model.current.messages.push({id:'pending:'+Date.now(),role:'user',text,pending:true});
      bump();
      draftRef.current='';setDraft('');saveDraft(keyOf(current),'');
      const response=await fetch('/api/ai/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:id,text,itemId:current.kind==='item'?current.id:undefined})});
      const data=await response.json();
      if(!response.ok)throw Error(data.message||'发送失败');
    }catch(sendError){
      model.current.messages=model.current.messages.filter(message=>!message.pending);
      draftRef.current=text;setDraft(text);
      if(scopeRef.current)saveDraft(keyOf(scopeRef.current),text);
      bump();
      setError(sendError.message||'发送失败');
    }finally{setSending(false)}
  },[bump,ensureSession,sending]);

  const changeDraft=useCallback(event=>{
    const value=event.target.value;
    draftRef.current=value;setDraft(value);
    if(scopeRef.current)saveDraft(keyOf(scopeRef.current),value);
  },[]);
  const keyDown=useCallback(event=>{
    if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){
      event.preventDefault();
      void send(event);
    }
  },[send]);

  useEffect(()=>{
    if(!open||!atBottom.current)return;
    const list=listRef.current;
    if(list)list.scrollTop=list.scrollHeight;
  },[open,draft,sending,sessionId,connected,error,version]);

  if(!open)return null;
  const data=model.current;
  const running=Boolean(data.running);
  const status=error?'异常':sending?'发送中':running?'运行中':connected?'已连接':sessionId?'连接中…':'本地草稿';
  const empty=data.messages.length===0;
  return <div className="ai-panel" role="dialog" aria-label="AI 对话" style={{'--ai-w':width+'px'}}>
    <div className="ai-resize" onPointerDown={startResize} aria-hidden="true"/>
    <header className="ai-head">
      <div className="ai-head-main">
        <span className="ai-mark"><Spark/></span>
        <div className="ai-head-text">
          <b>{scope?labelOf(scope):'AI'}</b>
          <span className={'ai-status'+(error?' bad':'')}><i/>{status}</span>
        </div>
      </div>
      <div className="ai-head-actions">
        {sessionId?<button type="button" onClick={newThread}>新会话</button>:null}
        <button type="button" className="ai-close" onClick={close} aria-label="关闭">✕</button>
      </div>
    </header>
    {error?<div className="ai-banner">{error}{sessionId?<button type="button" onClick={()=>startStream(sessionId)}>重试</button>:null}</div>:null}
    {notice?<div className="ai-note">{notice}</div>:null}
    <div className="ai-list" ref={listRef} onScroll={()=>{
      const list=listRef.current;
      if(list)atBottom.current=list.scrollHeight-list.scrollTop-list.clientHeight<90;
    }}>
      {empty?<div className="ai-empty">
        <span className="ai-empty-mark"><Spark/></span>
        <b>{scope?.kind==='item'?'和 AI 聊这条':'和 AI 聊点什么'}</b>
        <p>{scope?.kind==='item'?'AI 会读到这条的 ID，需要时会自己打开条目。':'消息会写进 DSH 会话，重新打开会从 DSH 拉取。'}</p>
      </div>:null}
      <Conversation messages={data.messages} running={running}/>
      {running&&!data.messages.some(message=>message.streaming)?<div className="ai-row assistant"><div className="ai-thinking">正在处理<span/><span/><span/></div></div>:null}
    </div>
    <form className="ai-compose" onSubmit={send}>
      <textarea rows={2} value={draft} onChange={changeDraft} onKeyDown={keyDown} placeholder={scope?.kind==='item'?'问这条笔记/待办…':'给 AI 发消息…'} aria-label="给 AI 发消息"/>
      {running||sending?<button type="button" className="ai-stop" onClick={cancelRun} disabled={stopping} aria-label={stopping?'停止中':'停止'} title="停止"><span className="ai-stop-mark"/></button>:<button type="submit" disabled={!draft.trim()} aria-label="发送">↑</button>}
    </form>
    <div className="ai-foot">
      <span>{scope?.kind==='item'?'发送时会自动带上条目 ID':'消息从 DSH 实时拉取，本地只存会话 ID'}</span>
      {running?<span>DSH 正在处理，可以关掉面板稍后回来看</span>:null}
    </div>
  </div>;
}
