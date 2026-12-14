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

const recommendedLabel=/\s*(?:\((?:recommended|推荐)\)|（(?:recommended|推荐)）)\s*$/i;
function QuestionCard({item,busy,error,onSubmit}){
  const questions=Array.isArray(item.questions)?item.questions:[];
  const [drafts,setDrafts]=useState(()=>questions.map(question=>{
    const recommended=(Array.isArray(question.options)?question.options:[]).filter(option=>typeof option?.label==='string'&&recommendedLabel.test(option.label)).map(option=>option.label);
    return{selected:question.multiSelect===true?recommended:recommended.slice(0,1),custom:'',skipped:false};
  }));
  const [localError,setLocalError]=useState('');
  const answerable=draft=>draft.skipped||draft.selected.length>0||draft.custom.trim()!=='';
  const allAnswered=drafts.length===questions.length&&drafts.every(answerable);
  const choose=(index,label)=>{
    const multi=questions[index]?.multiSelect===true;
    setLocalError('');
    setDrafts(list=>list.map((draft,i)=>{
      if(i!==index)return draft;
      if(multi){
        const selected=draft.selected.includes(label)?draft.selected.filter(value=>value!==label):[...draft.selected,label];
        return{...draft,selected,skipped:false};
      }
      return{selected:[label],custom:'',skipped:false};
    }));
  };
  const custom=(index,value)=>{
    const multi=questions[index]?.multiSelect===true;
    setLocalError('');
    setDrafts(list=>list.map((draft,i)=>i===index?{...draft,selected:multi?draft.selected:[],custom:value,skipped:false}:draft));
  };
  const skip=(index)=>{
    setLocalError('');
    setDrafts(list=>list.map((draft,i)=>i===index?{selected:[],custom:'',skipped:true}:draft));
  };
  const restore=index=>setDrafts(list=>list.map((draft,i)=>i===index?{...draft,skipped:false}:draft));
  const submit=skipAll=>{
    if(busy)return;
    const values=skipAll?questions.map(()=>({selected:[],custom:'',skipped:true})):drafts;
    if(!skipAll&&!values.every(answerable)){setLocalError('请回答或跳过每个问题');return}
    setLocalError('');
    const answers=questions.map((question,index)=>{
      const value=values[index];
      if(value.skipped)return{id:question.id,selected:[]};
      const text=value.custom.trim();
      return{id:question.id,selected:text&&question.multiSelect!==true?[]:value.selected,...(text?{custom:text}:{})};
    });
    onSubmit(item.eventId,{answers});
  };
  return <section className="ai-ask" aria-label="AI 提问">
    <header className="ai-ask-head">
      <span className="ai-ask-badge">{questions.length>1?questions.length+' 个问题':'AI 提问'}</span>
      <span className="ai-ask-hint">回答后 AI 会继续</span>
    </header>
    <div className="ai-ask-questions">
      {questions.map((question,index)=>{
        const draft=drafts[index]||{selected:[],custom:'',skipped:false};
        const options=Array.isArray(question.options)?question.options:[];
        return <div className="ai-ask-question" key={question.id||index}>
          {question.header?<span className="ai-ask-qhead">{question.header}</span>:null}
          <p className="ai-ask-q">{question.question}</p>
          {question.detail?<div className="ai-ask-detail"><Markdown text={question.detail}/></div>:null}
          {options.length?<div className="ai-ask-options">
            {options.map((option,optionIndex)=>{
              const recommended=typeof option.label==='string'&&recommendedLabel.test(option.label);
              const label=recommended?option.label.replace(recommendedLabel,''):option.label;
              return <button type="button" key={optionIndex} className="ai-ask-option" aria-pressed={!draft.skipped&&draft.selected.includes(option.label)} disabled={busy||draft.skipped} onClick={()=>choose(index,option.label)}>
                <span>{label}{recommended?<em className="ai-ask-reco">推荐</em>:null}</span>
                {option.description?<small>{option.description}</small>:null}
              </button>;
            })}
          </div>:null}
          <textarea className="ai-ask-custom" rows={2} value={draft.custom} disabled={busy||draft.skipped} placeholder={options.length?'或者输入其他回答…':'输入你的回答…'} onChange={event=>custom(index,event.target.value)} onKeyDown={event=>{
            if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();submit(false)}
          }}/>
          <div className="ai-ask-tools">
            {draft.skipped
              ?<><span className="ai-ask-skipped">已跳过</span><button type="button" className="ai-ask-skiplink" onClick={()=>restore(index)} disabled={busy}>恢复</button></>
              :<button type="button" className="ai-ask-skiplink" onClick={()=>skip(index)} disabled={busy}>跳过此题</button>}
          </div>
        </div>;
      })}
    </div>
    <footer className="ai-ask-foot">
      <button type="button" className="ai-ask-skip" onClick={()=>submit(true)} disabled={busy}>全部跳过</button>
      <button type="button" className="ai-ask-submit" onClick={()=>submit(false)} disabled={busy||!allAnswered}>{busy?'提交中…':'提交回答'}</button>
    </footer>
    {localError||error?<p className="ai-ask-error">{localError||error}</p>:null}
  </section>;
}

function ApprovalCard({item,busy,error,onSubmit}){
  const display=item.displayReason;
  const reason=(display&&(display.zh||display.en))||item.reason||('AI 想执行 '+item.toolName+'，需要你确认。');
  return <section className="ai-ask ai-ask-approval" aria-label="AI 请求确认">
    <header className="ai-ask-head">
      <span className="ai-ask-badge warn">需要确认</span>
      <span className="ai-ask-tool">{item.toolName}</span>
    </header>
    <p className="ai-ask-approval-text">{reason}</p>
    <footer className="ai-ask-foot">
      <button type="button" className="ai-ask-reject" onClick={()=>onSubmit(item.eventId,{decision:'rejected'})} disabled={busy}>拒绝</button>
      <button type="button" className="ai-ask-allow" onClick={()=>onSubmit(item.eventId,{decision:'allowed-once'})} disabled={busy}>{busy?'提交中…':'允许一次'}</button>
    </footer>
    {error?<p className="ai-ask-error">{error}</p>:null}
  </section>;
}

function InteractionDock({items,busy,error,onSubmit}){
  return <div className="ai-ask-dock" aria-live="polite">
    {error.id===''&&error.message?<p className="ai-ask-error ai-ask-banner">{error.message}</p>:null}
    {items.map(item=>item.kind==='approval'
      ?<ApprovalCard key={item.eventId} item={item} busy={busy===item.eventId} error={error.id===item.eventId?error.message:''} onSubmit={onSubmit}/>
      :<QuestionCard key={item.eventId} item={item} busy={busy===item.eventId} error={error.id===item.eventId?error.message:''} onSubmit={onSubmit}/>)}
  </div>;
}

// DSH 直连：AI 面板不再经过 NAS，直接访问公司这台机器上的网桥。
// 网桥地址和访问口令只存在当前浏览器，Jot 数据仍然走 NAS。
const LINK_KEY='jot.ai.bridge';
function loadLink(){
  try{
    const value=JSON.parse(localStorage.getItem(LINK_KEY)||'null');
    if(!value||typeof value.url!=='string'||!value.url.trim())return null;
    return {url:value.url.trim().replace(/\/+$/,''),token:String(value.token||'')};
  }catch{return null}
}
function linkUrl(path,params,link=loadLink()){
  if(!link)return path;
  const url=new URL(link.url+path);
  for(const [key,value] of Object.entries(params||{}))if(value!==undefined&&value!==null)url.searchParams.set(key,value);
  if(link.token)url.searchParams.set('bridgeToken',link.token);
  return url.toString();
}
function linkHeaders(link=loadLink()){
  return link?.token?{'X-Jot-Bridge-Token':link.token}:{};
}
function aiGet(path,params){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5000);
  return fetch(linkUrl(path,params),{headers:linkHeaders(),signal:controller.signal}).finally(()=>clearTimeout(timer));
}
function aiPost(path,body){
  return fetch(linkUrl(path),{method:'POST',headers:{'Content-Type':'application/json',...linkHeaders()},body:JSON.stringify(body)});
}
const linkError=error=>error instanceof TypeError?'连不上 DSH：确认已开 VPN，直连地址和口令正确':'';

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
  const [interactions,setInteractions]=useState([]);
  const [interactionError,setInteractionError]=useState({id:'',message:''});
  const [answering,setAnswering]=useState('');
  const [unreachable,setUnreachable]=useState(false);
  const [link,setLink]=useState(loadLink);
  const [linkPanel,setLinkPanel]=useState(false);
  const [linkUrlText,setLinkUrlText]=useState('');
  const [linkTokenText,setLinkTokenText]=useState('');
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
  const interactionStream=useRef(null);
  const openRef=useRef(false);
  useEffect(()=>{openRef.current=open},[open]);

  const bump=useCallback(()=>setVersion(value=>value+1),[]);
  const bumpSoon=useCallback(()=>{
    if(frameTimer.current)return;
    frameTimer.current=setTimeout(()=>{frameTimer.current=0;bump()},55);
  },[bump]);
  const stopStream=useCallback(()=>{
    const source=stream.current;stream.current=null;
    if(source)source.close();
    clearTimeout(frameTimer.current);frameTimer.current=0;
    setConnected(false);
  },[]);
  const startStream=useCallback(id=>{
    stopStream();
    const source=new EventSource(linkUrl('/api/ai/stream',{sessionId:id}));
    stream.current=source;
    source.addEventListener('ready',()=>{setConnected(true);setUnreachable(false);setError('')});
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
    source.onerror=()=>{
      setConnected(false);
      if(stream.current!==source||!openRef.current)return;
      setUnreachable(true);
      setError('连不上 DSH：确认已开公司 VPN，再点重试');
    };
  },[bump,bumpSoon,stopStream]);

  const stopInteractions=useCallback(()=>{
    if(interactionStream.current){interactionStream.current.close();interactionStream.current=null}
  },[]);
  const startInteractions=useCallback(id=>{
    stopInteractions();
    setInteractions([]);setInteractionError({id:'',message:''});
    if(!id)return;
    const source=new EventSource(linkUrl('/api/ai/interactions/stream',{sessionId:id}));
    interactionStream.current=source;
    source.onmessage=event=>{
      let data;try{data=JSON.parse(event.data)}catch{return}
      if(data.type==='snapshot'){
        setInteractions(Array.isArray(data.items)?data.items:[]);
        setInteractionError({id:'',message:''});
        return;
      }
      if(data.type==='interaction'&&data.interaction){
        const item=data.interaction;
        setInteractions(list=>[...list.filter(entry=>entry.eventId!==item.eventId),item]);
        setInteractionError({id:'',message:''});
        return;
      }
      if(data.type==='settled'||data.type==='cancel'){
        setInteractions(list=>list.filter(entry=>entry.eventId!==data.eventId));
        setInteractionError(current=>current.id===data.eventId?{id:'',message:''}:current);
        return;
      }
      if(data.type==='error')setInteractionError({id:'',message:data.message||'AI 互动连接中断'});
    };
    source.onerror=()=>{};
  },[stopInteractions]);
  const registerSession=useCallback(async id=>{
    if(!id)return;
    const response=await aiPost('/api/ai/interactions/register',{sessionId:id});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.message||'AI 互动通道未就绪');
  },[]);
  useEffect(()=>{
    if(!open||!sessionId){
      stopInteractions();
      setInteractions([]);setInteractionError({id:'',message:''});
      return;
    }
    startInteractions(sessionId);
    return ()=>stopInteractions();
  },[open,sessionId,startInteractions,stopInteractions]);

  const openFor=useCallback(async next=>{
    if(!next)return;
    const generation=++openGen.current;
    stopStream();stopInteractions();
    setInteractions([]);setInteractionError({id:'',message:''});setAnswering('');
    scopeRef.current=next;
    setOpen(true);setScope(next);setError('');setNotice('');setSending(false);
    setSessionId(null);sessionRef.current=null;
    model.current=createModel();bump();
    const currentDraft=loadDraft(keyOf(next));
    draftRef.current=currentDraft;setDraft(currentDraft);
    const linked=loadLink();
    const [statusResponse,thread]=await Promise.all([
      aiGet('/api/ai/status').catch(()=>null),
      loadThread(keyOf(next)),
    ]);
    const status=statusResponse?.ok?await statusResponse.json().catch(()=>null):null;
    if(generation!==openGen.current)return;
    setUnreachable(!status);
    if(statusResponse?.status===401)setError('直连口令不对：重新点右上角「连接」');
    else if(!linked&&!status?.configured)setError('还没连接 DSH：点右上角「连接」填写公司机器的直连地址');
    else if(!status&&!linked)setError('连不上 DSH：检查网络后再试');
    else if(!status)setError('连不上 DSH：确认已开公司 VPN，再点「重新连接」');
    else if(status&&!status.configured)setError(status.message||'DSH 直连网桥未配置');
    else if(status&&status.authenticated===false)setError(status.message||'DSH 登录失效');
    const configCwd=status?.cwd||'';
    const configWorkspace=status?.workspaceId||'';
    const stale=thread?.sessionId&&(configWorkspace?thread.workspaceId!==configWorkspace:configCwd?thread.cwd!==configCwd:false);
    if(thread?.sessionId&&!stale){
      setSessionId(thread.sessionId);sessionRef.current=thread.sessionId;
      startStream(thread.sessionId);
      void registerSession(thread.sessionId).catch(()=>{});
    }else if(thread?.sessionId){
      const workspace=configCwd.split('/').filter(Boolean).pop()||configCwd;
      setNotice('上次会话不在「'+workspace+'」工作区，已开始新会话');
    }
    atBottom.current=true;
  },[bump,registerSession,startStream,stopInteractions,stopStream]);

  const applyLink=useCallback(next=>{
    try{
      if(next)localStorage.setItem(LINK_KEY,JSON.stringify(next));
      else localStorage.removeItem(LINK_KEY);
    }catch{}
    setLink(next);
    setLinkPanel(false);
    if(scopeRef.current)void openFor(scopeRef.current);
  },[openFor]);
  const saveLink=useCallback(()=>{
    const url=linkUrlText.trim().replace(/\/+$/,'');
    if(!/^https:\/\//i.test(url)){setError('直连地址要以 https:// 开头');return}
    applyLink({url,token:linkTokenText.trim()});
  },[applyLink,linkUrlText,linkTokenText]);

  useEffect(()=>{onReady?.(openFor)},[onReady,openFor]);

  const newThread=useCallback(()=>{
    stopStream();
    setSessionId(null);sessionRef.current=null;
    model.current=createModel();bump();
    setError('');setNotice('');setAnswering('');
  },[bump,stopStream]);
  const close=useCallback(()=>{stopStream();stopInteractions();setOpen(false)},[stopInteractions,stopStream]);
  useEffect(()=>{
    if(!open)return;
    const outside=event=>{
      const target=event.target;
      if(!(target instanceof Element)||target.closest('.ai-panel,.ai-fab'))return;
      close();
    };
    document.addEventListener('pointerdown',outside,true);
    return ()=>document.removeEventListener('pointerdown',outside,true);
  },[open,close]);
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
    const response=await aiPost('/api/ai/sessions',{title:labelOf(current)});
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
      const response=await aiPost('/api/ai/cancel',{sessionId:id});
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
      await registerSession(id);
      model.current.messages.push({id:'pending:'+Date.now(),role:'user',text,pending:true});
      bump();
      draftRef.current='';setDraft('');saveDraft(keyOf(current),'');
      const response=await aiPost('/api/ai/prompt',{sessionId:id,text,itemId:current.kind==='item'?current.id:undefined,itemTitle:current.kind==='item'?current.title:undefined,itemType:current.kind==='item'?current.type:undefined});
      const data=await response.json();
      if(!response.ok)throw Error(data.message||'发送失败');
      setUnreachable(false);
    }catch(sendError){
      model.current.messages=model.current.messages.filter(message=>!message.pending);
      draftRef.current=text;setDraft(text);
      if(scopeRef.current)saveDraft(keyOf(scopeRef.current),text);
      bump();
      if(sendError instanceof TypeError){setUnreachable(true);setError(linkError(sendError))}
      else setError(sendError.message||'发送失败');
    }finally{setSending(false)}
  },[bump,ensureSession,registerSession,sending]);

  const answerInteraction=useCallback(async(eventId,value)=>{
    if(answering)return;
    setAnswering(eventId);setInteractionError({id:'',message:''});
    try{
      const response=await aiPost('/api/ai/interactions/answer',{eventId,...value});
      const data=await response.json().catch(()=>({}));
      if(response.status===409){setInteractions(list=>list.filter(item=>item.eventId!==eventId));return}
      if(!response.ok)throw Error(data.message||'提交失败');
      setInteractions(list=>list.filter(item=>item.eventId!==eventId));
    }catch(answerError){
      setInteractionError({id:eventId,message:answerError.message||'提交失败'});
    }finally{setAnswering('')}
  },[answering]);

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
  const status=unreachable?'连不上':error?'异常':sending?'发送中':running?'运行中':connected?'已连接':sessionId?'连接中…':'本地草稿';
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
        <button type="button" className={link?(unreachable?'ai-linked bad':'ai-linked'):''} title={link?link.url:'设置 DSH 直连'} onClick={()=>{
          const saved=loadLink();
          setLinkUrlText(saved?.url||'');
          setLinkTokenText(saved?.token||'');
          setLinkPanel(value=>!value);
        }}>直连</button>
        {sessionId?<button type="button" onClick={newThread}>新会话</button>:null}
        <button type="button" className="ai-close" onClick={close} aria-label="关闭">✕</button>
      </div>
    </header>
    {linkPanel?<div className="ai-link">
      <div className="ai-link-head">
        <b>DSH 直连</b>
        <span>只在公司网络 / VPN 下可用，Jot 数据仍走 NAS</span>
      </div>
      <label className="ai-link-row"><span>地址</span><input value={linkUrlText} onChange={event=>setLinkUrlText(event.target.value)} placeholder="https://10.37.64.126:3082" spellCheck={false} autoCapitalize="off"/></label>
      <label className="ai-link-row"><span>口令</span><input type="password" value={linkTokenText} onChange={event=>setLinkTokenText(event.target.value)} placeholder="网桥访问口令"/></label>
      <div className="ai-link-actions">
        <button type="button" onClick={saveLink} disabled={!linkUrlText.trim()}>保存并重连</button>
        <button type="button" onClick={()=>applyLink(null)}>清除</button>
      </div>
    </div>:null}
    {error?<div className="ai-banner">{error}
      {sessionId?<button type="button" onClick={()=>startStream(sessionId)}>重试</button>
        :unreachable&&scopeRef.current?<button type="button" onClick={()=>void openFor(scopeRef.current)}>重新连接</button>:null}
    </div>:null}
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
    {interactions.length>0||(interactionError.id===''&&interactionError.message)?<InteractionDock items={interactions} busy={answering} error={interactionError} onSubmit={answerInteraction}/>:null}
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
