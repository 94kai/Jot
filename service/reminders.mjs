// 到点提醒：定时扫描带日期和时间的条目，通过 Server酱 Max（SCMax）推送。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {eventOccurrences,addDays,dateKey} from '../shared/recurrence.js';

const CHECK_MS=30*1000;
// 服务端重启或短暂离线后，只补发最近两小时的提醒；更早的静默记为已处理。
const GRACE_MS=2*60*60*1000;
const RETRY_MS=10*60*1000;
const KEEP_MS=60*24*60*60*1000;
const PRUNE_MS=24*60*60*1000;
const DEFAULT_TIME='09:00';
const SCMAX_KEY=/^scx-(\d+)-[A-Za-z0-9]{20,}$/;
const sendKeyFile=path.join(os.homedir(),'.scmax-key');
const clock=/^([01]\d|2[0-3]):[0-5]\d$/;
const baseUrl=(process.env.JOT_PUBLIC_URL||'https://10.37.64.126:4173').replace(/\/+$/,'');

const oneLine=value=>String(value??'').replace(/[\r\n]+/g,' ').replace(/\s+/g,' ').trim();
const clip=(value,max)=>{const chars=[...oneLine(value)];return chars.length<=max?chars.join(''):`${chars.slice(0,max-1).join('')}…`};
const clipText=(value,max)=>{const chars=[...String(value??'')];return chars.length<=max?chars.join(''):`${chars.slice(0,max-1).join('')}…`};

function readSendKey(){
  const fromEnv=(process.env.SERVERCHAN_SENDKEY??'').trim();
  if(fromEnv)return fromEnv;
  try{return fs.readFileSync(sendKeyFile,'utf8').trim()}catch{return ''}
}

function message(x,hm){
  const [month,day]=[Number(x.date.slice(5,7)),Number(x.date.slice(8,10))];
  const name=clip(x.title||'无标题',60);
  const short=clip(`Jot · ${month}月${day}日 ${hm}${x.g?` · ${x.g}`:''}`,200);
  const lines=['## ⏰ 计划提醒','',`**${name}**`,'',`- 时间：${x.date} ${hm}`];
  if(x.g)lines.push(`- 分组：${x.g}`);
  if(x.p)lines.push(`- 优先级：${x.p}`);
  const body=String(x.body??'').replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').trim();
  if(body)lines.push('',clipText(body,1200));
  // 优先拉起 nas-kit Android App 的 Jot 入口（JotActivity 会打开它自己保存的当前链接），
  // 没装 App 或没配置入口时仍可用下面的浏览器链接。
  const openApp=`[打开 Jot](scopen://top.fnaio.direct?jot=1&jotItem=${x.id}&sc.component=top.fnaio.direct/top.fnaio.direct.JotActivity&sc.button=1&sc.style=default&sc.icon=external-link&sc.title=${encodeURIComponent('打开 Jot')})`;
  lines.push('',openApp,'',`[在浏览器打开](${baseUrl}/app?item=${x.id})`);
  return {title:clip(`⏰ 定时 · ${name}`,100),short,desp:lines.join('\n'),tags:['Jot']};
}

async function push(payload){
  const key=readSendKey(),match=SCMAX_KEY.exec(key);
  if(!match)throw Error('未配置有效的 SCMax SendKey（scx-<uid>-…）');
  const response=await fetch(`https://${match[1]}.max.ft07.com/v1/send`,{
    method:'POST',
    headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(10_000),
  });
  if(!response.ok)throw Error(`SCMax HTTP ${response.status}`);
  const result=await response.json().catch(()=>null);
  if(!result?.pushid)throw Error('SCMax 响应缺少 pushid');
  return result;
}

export function startReminders({root,readAll,log=console}){
  const stateFile=path.join(root,'reminders.json');
  let state={};
  try{const saved=JSON.parse(fs.readFileSync(stateFile,'utf8'));if(saved&&typeof saved==='object'&&!Array.isArray(saved))state=saved}catch{}
  let busy=false,warned=false;
  const save=()=>{
    try{
      const tmp=`${stateFile}.${randomUUID()}.tmp`;
      fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});
      fs.renameSync(tmp,stateFile);
    }catch(error){log.error?.(`Jot 提醒状态写入失败：${error.message}`)}
  };

  let lastPruned=0;
  function prune(now){
    if(now-lastPruned<PRUNE_MS)return;
    let changed=false;
    for(const [key,value] of Object.entries(state)){
      const at=Date.parse(value?.at);
      if(!Number.isFinite(at)||now-at>KEEP_MS){delete state[key];changed=true}
    }
    lastPruned=now;
    if(changed)save();
  }

  async function tick(){
    if(busy)return;busy=true;
    try{
      const now=Date.now();
      prune(now);
      if(!SCMAX_KEY.test(readSendKey())){
        if(!warned)log.warn?.('Jot 提醒未启用：缺少 ~/.scmax-key 或 SERVERCHAN_SENDKEY');
        warned=true;return;
      }
      warned=false;
      for(const x of readAll()){
        if(x.t==='日程'){await remindEvent(x,now);continue}
        if(!x.date||x.done)continue;
        const hm=clock.test(x.time||'')?x.time:DEFAULT_TIME;
        const dueAt=new Date(`${x.date}T${hm}:00`).getTime();
        if(!Number.isFinite(dueAt)||dueAt>now)continue;
        const key=`${x.id}@${x.date}T${hm}`,entry=state[key];
        if(entry?.ok)continue;
        if(entry&&now-(Date.parse(entry.at)||0)<RETRY_MS)continue;
        // 已经过去的旧提醒不补发；设置时间之前就已过期的条目不打扰。
        if(now-dueAt>GRACE_MS||Date.parse(x.createdAt)>dueAt){
          state[key]={at:new Date().toISOString(),ok:true,skipped:true};save();continue;
        }
        try{
          const result=await push(message(x,hm));
          state[key]={at:new Date().toISOString(),ok:true};save();
          log.log?.(`Jot 提醒已发送：${x.title||'无标题'}（${x.date} ${hm}）pushid=${result.pushid}`);
        }catch(error){
          state[key]={at:new Date().toISOString(),ok:false};save();
          log.error?.(`Jot 提醒发送失败：${error.message}`);
        }
      }
    }catch(error){
      log.error?.(`Jot 提醒检查失败：${error.message}`);
    }finally{busy=false}
  }

  async function remindEvent(x,now){
    if(!x.date||x.done||!Array.isArray(x.remind)||!x.remind.length)return;
    const leads=[...new Set(x.remind.map(Number).filter(n=>Number.isInteger(n)&&n>=0&&n<=30))];
    if(!leads.length)return;
    const hm=x.allDay?DEFAULT_TIME:clock.test(x.time||'')?x.time:DEFAULT_TIME;
    const today=dateKey(new Date(now));
    const start=addDays(today,-2),end=addDays(today,Math.max(...leads)+2);
    for(const occurrence of eventOccurrences(x,start,end)){
      for(const lead of leads){
        const reminderDate=addDays(occurrence,-lead);
        const dueAt=new Date(`${reminderDate}T${hm}:00`).getTime();
        if(!Number.isFinite(dueAt)||dueAt>now)continue;
        const key=`${x.id}@${occurrence}@${lead}`,entry=state[key];
        if(entry?.ok)continue;
        if(entry&&now-(Date.parse(entry.at)||0)<RETRY_MS)continue;
        // 服务离线太久不补发；系列在提醒日期之后才创建也不补发。
        if(now-dueAt>GRACE_MS||Date.parse(x.createdAt)>dueAt){
          state[key]={at:new Date().toISOString(),ok:true,skipped:true};save();continue;
        }
        try{
          const result=await push(message({...x,date:occurrence},hm));
          state[key]={at:new Date().toISOString(),ok:true};save();
          log.log?.(`Jot 日程提醒已发送：${x.title||'无标题'}（${occurrence} ${hm}，提前 ${lead} 天）pushid=${result.pushid}`);
        }catch(error){
          state[key]={at:new Date().toISOString(),ok:false};save();
          log.error?.(`Jot 日程提醒发送失败：${error.message}`);
        }
      }
    }
  }

  const timer=setInterval(()=>void tick(),CHECK_MS);
  timer.unref();
  void tick();
  return ()=>clearInterval(timer);
}
