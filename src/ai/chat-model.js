// Small client-side fold of DSH Session events into chat messages. It mirrors
// the DSH chat's core: user/assistant/tool rows, live assistant chunks and the
// turn error. History remains DSH-owned; nothing here is persisted.
const textOf=content=>Array.isArray(content)
  ?content.filter(block=>block?.type==='text').map(block=>block.text||'').join('')
  :typeof content==='string'?content:'';
const blocksOf=content=>Array.isArray(content)
  ?content.map(block=>{
    if(block?.type==='text')return{kind:'text',text:block.text||''};
    if(block?.type==='reasoning')return{kind:'reasoning',text:block.text||''};
    if(block?.type==='tool-call')return{kind:'tool',name:block.name||'',args:block.arguments||''};
    if(block?.type==='image')return{kind:'image'};
    return null;
  }).filter(Boolean)
  :[];
function addError(model,text,seq){
  model.messages.push({id:'e'+seq+':'+model.messages.length,role:'error',text,seq});
}
export function createModel(){
  return{messages:[],running:false,lastSeq:-1,hasMore:false,firstSeq:null,baselineAttempt:null};
}
export function reset(model,snapshot){
  model.messages=[];
  model.running=false;
  model.lastSeq=-1;
  model.hasMore=Boolean(snapshot?.hasMore);
  model.firstSeq=null;
  model.baselineAttempt=null;
  for(const record of snapshot?.records||[])applyEvent(model,record.event||record);
  const attempt=snapshot?.assistantStream?.activeAttempt;
  if(attempt){
    model.running=true;
    model.baselineAttempt=attempt.attemptId;
    model.messages.push({id:'live:'+attempt.attemptId,live:true,role:'assistant',blocks:[],streaming:true,turn:attempt.turn,step:attempt.step,waiting:true});
  }
  return model;
}
export function applyEntry(model,value){
  const event=value?.event||value;
  if(!event)return;
  if(Number.isFinite(event.seq)&&event.seq<=model.lastSeq)return;
  applyEvent(model,event);
}
export function applyEvent(model,event){
  if(!event)return;
  if(Number.isFinite(event.seq)){
    model.lastSeq=Math.max(model.lastSeq,event.seq);
    if(model.firstSeq===null)model.firstSeq=event.seq;
  }
  const data=event.data||{};
  switch(event.type){
    case 'user/message':{
      const text=textOf(data.message?.content??data.content??data.message?.text);
      const source=data.message?.source??data.source;
      // Injected context (workspace instructions, runtime data, catalogs) is
      // also a user-role message. Keep it, but the panel folds it into the
      // process list instead of showing it as something the reader typed.
      if(source?.kind&&source.kind!=='user'){
        model.messages.push({id:'c'+event.seq,role:'context',source,text,pending:false,seq:event.seq,time:event.time});
        return;
      }
      if(text.trimStart().startsWith('<system-reminder>')){
        model.messages.push({id:'c'+event.seq,role:'context',source:{kind:'system-reminder'},text,pending:false,seq:event.seq,time:event.time});
        return;
      }
      if(!text.trim())return;
      // The durable message carries the server-appended item ID, so it is a
      // superset of the optimistic bubble's text.
      const pending=model.messages.findIndex(message=>message.role==='user'&&message.pending&&(message.text===text||text.startsWith(message.text)));
      if(pending>=0)model.messages.splice(pending,1);
      model.messages.push({id:'u'+event.seq,role:'user',text,seq:event.seq,time:event.time});
      return;
    }
    case 'assistant/message':{
      const blocks=blocksOf(data.message?.content??data.content);
      const turn=data.turn,step=data.step;
      const live=model.messages.findIndex(message=>message.role==='assistant'&&message.live&&message.turn===turn&&message.step===step);
      const message={id:'a'+event.seq,role:'assistant',blocks,streaming:false,turn,step,seq:event.seq,time:event.time,interrupted:data.interrupted===true};
      if(live>=0)model.messages[live]=message;
      else model.messages.push(message);
      if(model.baselineAttempt&&model.messages.some(item=>item.turn===turn&&item.step===step&&!item.live))model.baselineAttempt=null;
      return;
    }
    case 'tool/call':{
      model.messages.push({
        id:'t'+event.seq,role:'tool',callId:data.callId,name:data.name||'工具',
        args:data.arguments||'',result:'',pending:true,seq:event.seq,time:event.time,
      });
      return;
    }
    case 'tool/result':{
      const callId=data.callId??data.message?.toolCallId??data.message?.source?.callId;
      const message=model.messages.find(item=>item.role==='tool'&&item.callId===callId);
      const text=textOf(data.message?.content)||(data.error?String(data.error.reason||data.error.name||data.error.code||''):'');
      const failed=Boolean(data.error)||data.message?.isError===true;
      if(message){message.result=text;message.pending=false;message.error=failed}
      else model.messages.push({id:'t'+event.seq,role:'tool',callId,name:'工具',args:'',result:text,pending:false,error:failed,seq:event.seq,time:event.time});
      return;
    }
    case 'turn/start':{
      model.running=true;
      return;
    }
    case 'turn/end':{
      model.running=false;
      const reason=data.reason||{};
      if(reason.kind==='error'){
        const error=reason.error||{};
        addError(model,error.message||'本轮执行失败',event.seq);
      }else if(reason.kind==='interrupted'){
        addError(model,'DSH 进程在回合结束前退出',event.seq);
      }else if(reason.kind==='aborted'&&reason.reason?.kind!=='user'){
        addError(model,'本轮已停止',event.seq);
      }
      return;
    }
    default:
      return;
  }
}
export function applyFrame(model,frame){
  if(!frame)return;
  if(frame.type==='start'){
    if(model.baselineAttempt===frame.attemptId)return;
    model.running=true;
    const id='live:'+frame.attemptId;
    if(!model.messages.some(message=>message.id===id)){
      model.messages.push({id,live:true,role:'assistant',blocks:[],streaming:true,turn:frame.turn,step:frame.step});
    }
    return;
  }
  if(frame.type==='chunk'){
    if(model.baselineAttempt===frame.attemptId)return;
    const message=model.messages.find(item=>item.id==='live:'+frame.attemptId);
    if(!message)return;
    applyChunk(message,frame.chunk);
    return;
  }
  if(frame.type==='end'){
    const message=model.messages.find(item=>item.id==='live:'+frame.attemptId);
    if(message){message.streaming=false;if(frame.outcome?.kind==='abandoned')message.abandoned=true}
    if(model.baselineAttempt===frame.attemptId)model.baselineAttempt=null;
    return;
  }
}
function ensureBlock(message,index,kind){
  const block=message.blocks[index];
  if(block&&block.kind===kind)return block;
  const next=kind==='reasoning'?{kind,text:''}:kind==='tool'?{kind,name:'',args:''}:{kind:'text',text:''};
  message.blocks[index]=next;
  return next;
}
function applyChunk(message,chunk){
  if(!chunk)return;
  switch(chunk.type){
    case 'block-start':{
      const kind=chunk.blockType==='reasoning'?'reasoning':chunk.blockType==='tool-call'?'tool':'text';
      message.blocks[chunk.index]=kind==='reasoning'?{kind,text:''}:kind==='tool'?{kind,name:'',args:''}:{kind:'text',text:''};
      return;
    }
    case 'text-delta':{
      const block=ensureBlock(message,chunk.index,'text');
      block.text+=chunk.text||'';
      return;
    }
    case 'reasoning-delta':{
      const block=ensureBlock(message,chunk.index,'reasoning');
      block.text+=chunk.text||'';
      return;
    }
    case 'tool-call-delta':{
      const block=ensureBlock(message,chunk.index,'tool');
      if(chunk.name)block.name=chunk.name;
      block.args=(block.args||'')+(chunk.argumentsDelta||'');
      return;
    }
    case 'block-end':{
      const block=chunk.block;
      if(!block)return;
      if(block.type==='text')message.blocks[chunk.index]={kind:'text',text:block.text||''};
      else if(block.type==='reasoning')message.blocks[chunk.index]={kind:'reasoning',text:block.text||''};
      else if(block.type==='tool-call')message.blocks[chunk.index]={kind:'tool',name:block.name||'',args:block.arguments||''};
      return;
    }
    default:
      return;
  }
}
