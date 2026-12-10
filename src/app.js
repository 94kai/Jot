import {defaultGroups,validGroup,validNoteGroup,notePathSep,moveGroup} from '../shared/groups.js';
import {groupDialog} from './groups.js';
import {served,asset} from './storage.js';
import {deviceHeaders,setupDeviceSettings} from './device.js';
import {connect,newID} from './sync.js';
import {mountEditor} from './writer.js';
import {editMarkdown} from './source-dialog.js';
import {openHistory} from './history.js';
import {pruneUndo} from './undo.js';
import {mountAi,openAi} from './ai/index.jsx';

const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function brief(body){const lines=(body||'').split('\n').map(s=>s.trim()).filter(Boolean);for(const line of lines){const text=line.replace(/!\[[^\]]*\]\([^)]*\)/g,'').trim();if(text)return text}return lines.length?'图片':'暂无正文'}
const groups={todo:[...defaultGroups],note:[...defaultGroups]},pr=['高','中','低'],items=[];let id=0;
function add(o){const now=new Date().toISOString();items.push(Object.assign({id:served?newID():++id,t:'TODO',title:'',g:'',p:'',body:'',date:'',time:'',done:false,doneAt:'',next:false,no:0,createdAt:now,updatedAt:now},o));return items.at(-1)}
const hero=add({t:'笔记',title:'周末逛书店',g:groups.note[0],body:'周六留半天给书店。不赶场，先去街角翻翻新到的摄影集。\n\n![书展海报](paper-walk.png)\n\n## 行程草案\n| 时间 | 地点 | 想看 |\n| --- | --- | --- |\n| 10:00 | 街角书店 | 摄影集 |\n| 14:00 | 独立书展 | 手工装帧 |'});
add({t:'TODO',title:'确认书展开放时间',g:groups.todo[0],p:'高',date:'2026-12-05',time:'09:00',body:'出发前看一下周末场次，再把地址发给朋友。',next:true,no:1});
add({t:'笔记',title:'十二月的阅读清单',g:groups.note[0],body:'把最近想读的散文和摄影书放在一起。'});
add({t:'TODO',title:'整理本周的评审结论',g:'工作',p:'中',body:'把已确认的改动补到设计说明。',next:true,no:2});
add({t:'笔记',title:'Jot 的交互约定',g:'工作',body:'任务和笔记共用同一份 Markdown 正文。'});
add({t:'笔记',title:'喜欢的装帧配色',g:'灵感',body:'浅纸色配墨绿，重点留给文字。'});
add({t:'TODO',title:'找一下上次的收据'});
add({t:'笔记',title:'路上想到的一句话',body:'先记下来，之后再整理。'});
if(!served)try{const saved=JSON.parse(localStorage.getItem('jot.writer.v1'));if(Array.isArray(saved)){items.splice(0,items.length,...saved);id=Math.max(0,...items.map(x=>x.id))}}catch{}
if(!served)try{const g=JSON.parse(localStorage.getItem('jot.preview.groups.v2'));if(g&&Array.isArray(g.todo)&&Array.isArray(g.note)&&g.todo.every(validGroup)&&g.note.every(validNoteGroup)){groups.todo.splice(0,groups.todo.length,...g.todo);groups.note.splice(0,groups.note.length,...g.note)}}catch{}
let view='所有',filter='全部',query='',sel=hero.id,kind='TODO',editing=false,fold=new Set();
try{const saved=JSON.parse(localStorage.getItem('jot.ui.noteFold.v1'));if(Array.isArray(saved))for(const k of saved)if(typeof k==='string'&&k.startsWith('note:'))fold.add(k)}catch{}
let focusMode=false;
const focusShape=on=>on?'<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>':'<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>';
function applyFocus(){
  $('.app').dataset.focus=String(focusMode);
  for(const b of document.querySelectorAll('.focus-toggle')){
    b.setAttribute('aria-pressed',String(focusMode));
    b.title=b.ariaLabel=focusMode?'退出全屏':'全屏查看';
    b.innerHTML=icon(focusShape(focusMode));
  }
}
let todoLayout='grouped';try{todoLayout=localStorage.getItem('jot.ui.todoLayout')==='flat'?'flat':'grouped'}catch{}
const todoViews=['已完成','所有'];
const isTodoView=v=>todoViews.includes(v);
const noteTopGroups=()=>groups.note.filter(g=>!g.includes(notePathSep));
const noteSubGroups=top=>groups.note.filter(g=>g.startsWith(top+notePathSep));
const noteSubName=g=>g.slice(g.indexOf(notePathSep)+notePathSep.length);
const noteParentOf=g=>String(g||'').split(notePathSep)[0];
const noteHasSubgroups=top=>noteSubGroups(top).length>0||items.some(x=>x.t==='笔记'&&x.g&&x.g.startsWith(top+notePathSep));
function noteGroupOptions(value){
  const tops=noteTopGroups(),known=new Set(['']);
  let html=`<option value="" ${value?'':'selected'}>收件箱</option>`;
  for(const top of tops){
    known.add(top);
    html+=`<optgroup label="${esc(top)}"><option value="${esc(top)}" ${value===top?'selected':''}>${esc(top)}（直属）</option>`;
    for(const path of noteSubGroups(top)){known.add(path);html+=`<option value="${esc(path)}" ${value===path?'selected':''}>${esc(noteSubName(path))}</option>`}
    html+='</optgroup>';
  }
  if(value&&!known.has(value))html+=`<option value="${esc(value)}" selected>${esc(value)}</option>`;
  return html;
}
const isNoteView=v=>v==='所有笔记'||v==='收件箱'||noteTopGroups().includes(v);
const scopeOf=v=>isNoteView(v)?'笔记':isTodoView(v)?'TODO':'';
let trash=[],trashSel=0,trashState='idle',trashLoading=false,trashBusy=false;
const linkedParam=Number(new URLSearchParams(location.search).get('item'));
let linkedPending=Number.isSafeInteger(linkedParam)&&linkedParam>0?linkedParam:0;
const nextCount=()=>items.filter(x=>x.next&&!x.done).length;
const effectivePriority=x=>x.t==='TODO'?(x.next&&!x.done?'接下来':x.p||''):'';
const match=(x,v)=>{
  if(v==='所有')return x.t==='TODO';
  if(v==='已完成')return x.t==='TODO'&&x.done;
  if(v==='所有笔记')return x.t==='笔记';
  if(v==='收件箱')return x.t==='笔记'&&!x.g;
  if(noteTopGroups().includes(v))return x.t==='笔记'&&(x.g===v||(x.g||'').startsWith(v+notePathSep));
  return x.t==='笔记'&&x.g===v;
};
const completedToggle=$('#show-completed');
try{completedToggle.dataset.on=localStorage.getItem('jot.ui.showCompleted')!=='false'?'1':'0'}catch{}
const completedShown=()=>completedToggle.dataset.on==='1';
completedToggle.onclick=()=>{completedToggle.dataset.on=completedShown()?'0':'1';try{localStorage.setItem('jot.ui.showCompleted',String(completedShown()))}catch{}render()};
const byType=(x,v=view)=>{
  if(query)return (filter==='全部'||x.t===filter)&&(x.t!=='TODO'||completedShown());
  return x.t!=='TODO'||!isTodoView(v)||v==='已完成'||completedShown()||!x.done;
};
const modifiedAt=x=>Date.parse(x.updatedAt)||0;
const completedAt=x=>x.doneAt||x.updatedAt||'';
const completedSort=x=>Date.parse(completedAt(x))||0;
const priorityRank=x=>{if(x.t==='TODO'&&x.next&&!x.done)return -1;const i=pr.indexOf(x.p);return i<0?pr.length:i};
const plannedAt=x=>{if(!x.date)return Infinity;const t=Date.parse(`${x.date}T${x.time||'09:00'}`);return Number.isFinite(t)?t:Infinity};
const todoOrder=(m,n)=>{
  const p=priorityRank(m)-priorityRank(n);if(p)return p;
  if(m.t==='TODO'&&n.t==='TODO'&&m.next&&n.next){const d=(m.no||0)-(n.no||0);if(d)return d}
  const a=plannedAt(m),b=plannedAt(n);if(a!==b)return a<b?-1:1;
  return modifiedAt(n)-modifiedAt(m);
};
const visible=()=>{
  const a=items.filter(x=>byType(x)&&(query?(x.title+' '+x.body).toLowerCase().includes(query.toLowerCase()):match(x,view)));
  if(view==='已完成'&&!query)return a.sort((m,n)=>completedSort(n)-completedSort(m));
  if(query?filter==='笔记':isNoteView(view))return a.sort((m,n)=>modifiedAt(n)-modifiedAt(m));
  if(query?filter==='TODO':isTodoView(view))return a.sort(todoOrder);
  return a;
};
const chosen=()=>items.find(x=>x.id===sel);
const wideNav=matchMedia('(width > 820px)');
const navOpen=()=>$('.app').dataset.navOpen==='true';
function updateNavToggle(){
  const b=$('.nav-toggle');if(!b)return;
  const expanded=wideNav.matches?$('.app').dataset.navCollapsed!=='true':navOpen();
  b.setAttribute('aria-expanded',String(expanded));
  b.title=b.ariaLabel=expanded?'收起侧边栏':'展开侧边栏';
}
function setNavOpen(open){
  const app=$('.app'),was=navOpen();if(open===was)return;
  app.dataset.navOpen=String(open);
  if(open)requestAnimationFrame(()=>{if(!navOpen())return;($('.side .nav.active')||$('.side .nav'))?.focus()});
  else if($('.side').contains(document.activeElement))$('.nav-toggle')?.focus();
  updateNavToggle();
}
const page=p=>{if(p!=='side')setNavOpen(false);$('.app').dataset.page=p;updateNavToggle()};
try{$('.app').dataset.navCollapsed=String(localStorage.getItem('jot.ui.navCollapsed')==='true')}catch{}
$('.nav-scrim').onclick=()=>setNavOpen(false);
updateNavToggle();
let timer;function toast(s){$('.toast').textContent=s;clearTimeout(timer);timer=setTimeout(()=>$('.toast').textContent='',2200)}
const canvas=document.createElement('canvas');canvas.width=900;canvas.height=230;const c=canvas.getContext('2d');c.fillStyle='#e2e7bd';c.fillRect(0,0,900,230);c.fillStyle='#294f3c';c.save();c.translate(762,138);c.rotate(.44);c.beginPath();c.ellipse(0,0,152,222,0,0,Math.PI*2);c.clip();for(let i=-170;i<170;i+=16)c.fillRect(i,-240,9,480);c.restore();c.fillStyle='#294f3c';c.font='bold 20px ui-monospace,monospace';c.fillText('PAPER WALK   /   VOL. 04',38,56);c.font='bold 58px Songti SC,serif';c.fillText('纸上漫游',34,132);c.font='21px sans-serif';c.fillText('独立出版物展　·　周末特别场',38,184);const pic=canvas.toDataURL('image/png');
const icons={all:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',done:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>',trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>'};
const noteIcons={
  all:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3.4 8.2 4.3-8.2 4.3L3.8 7.7z"/><path d="m4.6 12.4 7.4 3.9 7.4-3.9"/><path d="m4.6 16.4 7.4 3.9 7.4-3.9"/></svg>',
  group:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.9h10a1.3 1.3 0 0 1 1.3 1.3v15.1L12 16.6l-6.3 3.7V5.2A1.3 1.3 0 0 1 7 3.9z"/></svg>',
  none:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.4 3.6h7.3l4.5 4.5v12.3H6.4z"/><path d="M13.7 3.8v4.3h4.3"/><path d="M9.3 12.5h6M9.3 15.6h4"/></svg>'
};
const countFor=v=>items.filter(x=>match(x,v)&&(v==='已完成'||!isTodoView(v)||completedShown()||x.t!=='TODO'||!x.done)).length;
function nav(v,ic){return `<button class="nav ${view===v&&!query?'active':''}" data-view="${esc(v)}">${ic?`<span class="ic">${ic}</span>`:''}<span class="nav-label">${esc(v)}</span><span class="num">${countFor(v)}</span></button>`}
const sideAdd=(type,label)=>`<button type="button" class="side-add" data-groups data-group-type="${type}" aria-label="管理${label}分组" title="管理${label}分组"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg></button>`;
const icon=(shape,fill='none')=>`<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="${fill}">${shape}</svg>`;
const flag=p=>`<span class="flag" data-level="${p}">${icon('<path d="M5 21V3m0 1h14l-3 5 3 5H5z"/>',p?'currentColor':'none')}</span>`;
const star=active=>icon('<path d="m12 3 2.8 5.7 6.3.9-4.55 4.45 1.08 6.28L12 17.36l-5.63 2.97 1.08-6.28L2.9 9.6l6.3-.9z"/>',active?'currentColor':'none');
const tocIcon='<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10" stroke-linecap="round"/><path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" stroke-linecap="round" stroke-width="2.2"/>';
const typeIcon=todo=>`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${todo?'<rect x="2" y="2" width="16" height="16" rx="3.5"/>':'<rect x="3" y="2" width="14" height="16" rx="2"/><path d="M6 7h8M6 10h8M6 13h5"/>'}</svg>`;
function localDay(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function dateText(value){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);if(!m)return value==='12月4日'?dateText('2026-12-04'):value||'';const today=localDay();return (value===today?'今天，':'')+(m[1]===today.slice(0,4)?'':m[1]+'年')+Number(m[2])+'月'+Number(m[3])+'日'}
const clockIcon=icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6V12l3.2 1.9" stroke-linecap="round"/>');
const dayIndex=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
function dueStatus(at){
  const now=Date.now(),diff=at-now,abs=Math.abs(diff);
  if(abs<3600000)return {text:'现在',kind:'now'};
  const days=dayIndex(new Date(at))-dayIndex(new Date(now));
  if(days)return {text:`${days>0?'剩余':'过期'}${Math.abs(days)}天`,kind:days>0?'left':'overdue'};
  return {text:`${diff<0?'过期':'剩余'}${Math.floor(abs/3600000)}小时`,kind:diff<0?'overdue':'left'};
}
function dueBadge(x){
  if(!x.date||x.done)return '';
  const at=plannedAt(x);if(!Number.isFinite(at))return '';
  const s=dueStatus(at);
  return `<span class="row-due is-${s.kind}" data-due="${at}">${clockIcon}<span class="row-due-text">${esc(s.text)}</span></span>`;
}
function refreshDueBadges(){
  for(const el of document.querySelectorAll('.row-due[data-due]')){
    const at=Number(el.dataset.due);if(!Number.isFinite(at))continue;
    const s=dueStatus(at);el.className=`row-due is-${s.kind}`;
    const text=el.querySelector('.row-due-text');if(text&&text.textContent!==s.text)text.textContent=s.text;
  }
}
function timeLabel(stamp,legacy){
  if(stamp&&Number.isFinite(Date.parse(stamp)))return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(stamp));
  return legacy?legacy+'（仅记录日期）':'未记录';
}
function docTime(stamp,legacy){
  const at=stamp?Date.parse(stamp):NaN;
  if(Number.isFinite(at)){const d=new Date(at);return `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日 ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}
  return legacy?legacy+'（仅记录日期）':'未记录';
}
function modifiedText(x){
  const at=x.updatedAt?Date.parse(x.updatedAt):NaN;
  if(Number.isFinite(at)&&Date.now()-at<3600000)return '一小时内';
  return docTime(x.updatedAt,x.updated);
}
const createdIcon=icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.6V12l3.1 1.9"/>');
const editedIcon=icon('<path d="M4 20h4.2L20 8.2a2.2 2.2 0 0 0-3.1-3.1L5 17v3z"/><path d="m13.8 6.5 3.7 3.7"/>');
const completedIcon=icon('<circle cx="12" cy="12" r="8.5"/><path d="m8 12.1 2.6 2.5 5.3-5.2"/>');
const doneIcon=icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.4V12l3.2 2" stroke-linecap="round"/>');
function docTimesHTML(x){return `<span class="doc-time" title="创建时间">${createdIcon}<span class="vh">创建于</span>${esc(docTime(x.createdAt))}</span><span class="doc-time" title="最后修改">${editedIcon}<span class="vh">最后修改</span>${esc(modifiedText(x))}</span>`+(x.done&&completedAt(x)?`<span class="doc-time" title="完成时间">${completedIcon}<span class="vh">完成于</span>${esc(docTime(completedAt(x)))}</span>`:'')}
function updateDocTimes(){const el=document.querySelector('.doc-times');if(!el||!shown)return;const html=docTimesHTML(shown);if(el.innerHTML!==html)el.innerHTML=html}
const dayKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function deletedLabel(iso){
  const d=new Date(iso);if(!Number.isFinite(d.getTime()))return '时间未知';
  const hm=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  if(dayKey(d)===localDay())return `今天 ${hm}`;
  const y=new Date();y.setDate(y.getDate()-1);
  if(dayKey(d)===dayKey(y))return `昨天 ${hm}`;
  return `${d.getFullYear()===new Date().getFullYear()?'':d.getFullYear()+'年'}${d.getMonth()+1}月${d.getDate()}日 ${hm}`;
}
const weekCN=['周日','周一','周二','周三','周四','周五','周六'];
function doneClock(iso){const d=new Date(iso);if(!Number.isFinite(d.getTime()))return '';return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}
function doneDayLabel(iso){
  const d=new Date(iso);if(!Number.isFinite(d.getTime()))return '时间未知';
  const key=dayKey(d),today=localDay(),y=new Date();y.setDate(y.getDate()-1);
  if(key===today)return '今天，'+weekCN[d.getDay()];
  if(key===dayKey(y))return '昨天，'+weekCN[d.getDay()];
  return `${d.getFullYear()===new Date().getFullYear()?'':d.getFullYear()+'年'}${d.getMonth()+1}月${d.getDate()}日，${weekCN[d.getDay()]}`;
}
function expiryLabel(iso){
  const at=Date.parse(iso);if(!Number.isFinite(at))return '即将清除';
  const days=Math.ceil((at-Date.now())/86400000);
  return days<=0?'即将清除':`${days} 天后清除`;
}
const visitMoment=iso=>{const d=new Date(iso);return Number.isFinite(d.getTime())?d.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—'};
function visitDevice(ua){
  const s=String(ua||''),os=/iPhone/.test(s)?'iPhone':/iPad/.test(s)?'iPad':/Android/.test(s)?'Android':/Macintosh|Mac OS X/.test(s)?'Mac':/Windows/.test(s)?'Windows':/Linux/.test(s)?'Linux':'';
  const app=/MicroMessenger/.test(s)?'微信':/Weibo/.test(s)?'微博':'';
  const browser=/Edg\//.test(s)?'Edge':/OPR\//.test(s)?'Opera':/Firefox\//.test(s)?'Firefox':/Chrome\//.test(s)?'Chrome':/Safari\//.test(s)?'Safari':'';
  return app?[app,os].filter(Boolean).join(' · '):[os||'未知设备',browser].filter(Boolean).join(' · ');
}
async function shareDialog(x){
  if(!x||!served)return;
  let info;
  try{
    const r=await fetch('/api/items/'+x.id+'/share');
    if(!r.ok)throw Error();
    const data=await r.json();
    info=data.shared?data:null;
  }catch{toast('无法读取分享状态');return}
  const dlg=document.createElement('dialog');
  dlg.className='share-dialog';
  dlg.setAttribute('aria-label','分享链接');
  dlg.innerHTML=`<h3>分享链接</h3><p class="share-hint"></p><div class="share-body"></div><footer></footer>`;
  document.body.append(dlg);
  const hint=dlg.querySelector('.share-hint'),body=dlg.querySelector('.share-body'),footer=dlg.querySelector('footer');
  function paint(data){
    info=data;
    hint.textContent=data?'拿到链接的人都能只读查看这条笔记，内容始终是最新的。':'开启后任何拿到链接的人都能只读查看这条笔记的当前内容，可以随时停止。';
    if(!data){
      body.innerHTML='<p class="share-empty">这条笔记目前没有分享链接。</p>';
      footer.innerHTML='<button type="button" data-open>开启分享</button><button type="button" data-close>关闭</button>';
      footer.querySelector('[data-open]').focus();
      return;
    }
    const url=location.origin+data.path;
    const visits=Array.isArray(data.visits)?data.visits:[];
    const rows=visits.slice().reverse().map(v=>`<li><time>${esc(visitMoment(v.at))}</time><span class="share-ip" title="${esc(v.ip||'')}">${esc(v.ip||'—')}</span><span class="share-dev">${esc(visitDevice(v.ua))}</span></li>`).join('');
    body.innerHTML=`<div class="share-row"><input class="share-url" readonly aria-label="分享链接" spellcheck="false" value="${esc(url)}"><button type="button" data-copy>复制</button></div><section class="share-visits"><h4>打开记录 <span class="share-count">${visits.length}</span></h4>${rows?`<ul>${rows}</ul>`:'<p class="share-empty">还没有人打开过</p>'}</section>`;
    footer.innerHTML='<button type="button" data-revoke>停止分享</button><button type="button" data-close>关闭</button>';
    body.querySelector('.share-url').select();
  }
  dlg.addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b)return;const d=b.dataset;
    if('close' in d){dlg.close();return}
    if('open' in d){
      try{
        const r=await fetch('/api/items/'+x.id+'/share',{method:'POST'});
        if(!r.ok)throw Error((await r.json().catch(()=>null))?.message||'无法开启分享');
        paint(await r.json());toast('分享已开启');
      }catch(err){toast(err.message||'无法开启分享')}
      return;
    }
    if('copy' in d){
      try{await navigator.clipboard.writeText(location.origin+info.path);toast('链接已复制')}
      catch{body.querySelector('.share-url')?.select();toast('请手动复制链接')}
      return;
    }
    if('revoke' in d){
      try{const r=await fetch('/api/items/'+x.id+'/share',{method:'DELETE'});if(!r.ok)throw Error();paint(null);toast('已停止分享')}
      catch{toast('停止分享失败')}
      return;
    }
  });
  dlg.onclose=()=>dlg.remove();
  dlg.showModal();
  paint(info);
}
function showInfo(x){const dlg=document.createElement('dialog');dlg.className='item-info';dlg.setAttribute('aria-label','条目详情');dlg.innerHTML=`<h3>详情</h3><dl><dt>计划时间</dt><dd>${x.date?esc(dateText(x.date)+' '+(x.time||'09:00')):'未设置'}</dd>${x.done?`<dt>完成时间</dt><dd>${esc(timeLabel(completedAt(x)))}</dd>`:''}<dt>创建时间</dt><dd>${esc(timeLabel(x.createdAt))}</dd><dt>最后编辑时间</dt><dd>${esc(timeLabel(x.updatedAt,x.updated))}</dd></dl><button autofocus>关闭</button>`;document.body.append(dlg);dlg.querySelector('button').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();dlg.showModal()}
function row(x){const prio=effectivePriority(x);let lead=x.t==='TODO'?`<input aria-label="切换任务完成状态${prio?'，'+prio+'优先级':''}" title="${prio?prio+'优先级':'切换完成状态'}" type="checkbox" data-check="${x.id}" ${x.done?'checked':''} ${prio?`data-prio="${esc(prio)}"`:''}>`:`<span class="noteicon">${typeIcon(false)}</span>`;const hideGroup=!query&&((view==='所有'&&todoLayout==='grouped')||view==='所有笔记'||view==='收件箱'||(isNoteView(view)&&view===x.g)||(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&noteHasSubgroups(view)));const doneView=view==='已完成'&&!query;const doneMeta=doneView&&x.done?`<span class="row-done" title="完成于 ${esc(completedAt(x)?deletedLabel(completedAt(x)):'时间未知')}">${doneClock(completedAt(x))?doneIcon+esc(doneClock(completedAt(x))):'时间未知'}</span>`:'';const meta=[
  doneMeta,
  x.g&&!hideGroup?`<span class="tagpill">${esc(x.g)}</span>`:''
].filter(Boolean).join('');return `<div class="item ${x.id===sel?'chosen':''} ${x.done?'done':''}">${lead}<button class="entry" data-item="${x.id}"><b>${esc(x.title||'无标题')}</b><span>${esc(brief(x.body))}</span><small>${meta||(!x.g&&!hideGroup?'收件箱':'')}</small></button>${dueBadge(x)}</div>`}
function groupHead(g,count,key,addLabel,addGroup=g){
  return `<div class="group-row"><button class="group" data-fold="${esc(key)}"><span class="chev">${fold.has(key)?'▶':'▼'}</span><span class="gname">${esc(g)}</span><small class="gcount">${count}</small></button><button type="button" class="gadd" data-add-item="${esc(addGroup)}" aria-label="${esc(addLabel)}" title="${esc(addLabel)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg></button></div>`;
}
function noteAllSections(rows){
  const map=new Map();for(const x of rows){const g=x.g||'';if(!map.has(g))map.set(g,[]);map.get(g).push(x)}
  const seen=new Set(),out=[];
  const inbox=map.get('');
  if(inbox?.length){const key='note:收件箱';out.push(groupHead('收件箱',inbox.length,key,'在「收件箱」下添加笔记','收件箱')+(fold.has(key)?'':inbox.map(row).join('')))}
  const block=(label,path)=>{const r=map.get(path);if(!r?.length)return;seen.add(path);const key='note:'+path;out.push(groupHead(label,r.length,key,`在「${path}」下添加笔记`,path)+(fold.has(key)?'':r.map(row).join('')))};
  for(const top of noteTopGroups()){block(top,top);for(const path of noteSubGroups(top))block(path,path)}
  for(const [g,r] of map)if(g&&!seen.has(g)){seen.add(g);const key='note:'+g;out.push(groupHead(g,r.length,key,`在「${g}」下添加笔记`,g)+(fold.has(key)?'':r.map(row).join('')))}
  return out.join('');
}
function noteLevelSections(rows,top){
  const knownSubs=noteSubGroups(top),paths=[...knownSubs];
  for(const x of rows)if(x.g&&x.g.startsWith(top+notePathSep)&&!paths.includes(x.g))paths.push(x.g);
  if(!paths.length)return rows.map(row).join('');
  const out=[],direct=rows.filter(x=>x.g===top);
  if(direct.length){const key='note:'+top;out.push(groupHead('直属笔记',direct.length,key,`在「${top}」下添加直属笔记`,top)+(fold.has(key)?'':direct.map(row).join('')))}
  for(const path of paths){
    const r=rows.filter(x=>x.g===path);
    if(!r.length&&!knownSubs.includes(path))continue;
    const key='note:'+path;
    out.push(groupHead(noteSubName(path),r.length,key,`在「${path}」下添加笔记`,path)+(fold.has(key)?'':r.map(row).join('')));
  }
  return out.join('');
}
function doneDayHead(key,label,count){
  return `<div class="group-row day-row"><button class="group" data-fold="${esc(key)}"><span class="chev">${fold.has(key)?'▶':'▼'}</span><span class="gname">${esc(label)}</span><small class="gcount">${count}</small></button></div>`;
}
const todoShortcut=/Mac|iPhone|iPad|iPod/i.test(navigator.platform)?'⌘K':'Ctrl+K';
function updateComposer(){
  const todo=kind==='TODO',b=$('#kind'),input=$('#newtitle');
  b.innerHTML=typeIcon(todo);
  b.title=b.ariaLabel=todo?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办';
  const locked=!canEdit()&&!input.value.length;
  input.readOnly=locked;b.disabled=locked;$('.compose .send').disabled=locked;
  const noteGroup=!todo&&!query&&noteTopGroups().includes(view)?view:'';input.placeholder=locked?'同步后可添加…':todo?`添加待办…　${todoShortcut}`:noteGroup?`在「${noteGroup}」下新建直属笔记…`:'添加笔记…';$('.compose .send').hidden=!input.value.trim();
}
$('#newtitle').addEventListener('input',updateComposer);
function trashNav(){return `<button class="nav ${view==='回收站'&&!query?'active':''}" data-view="回收站"><span class="ic">${icons.trash}</span><span class="nav-label">回收站</span><span class="num" data-trash-count>${trashState==='ready'?trash.length:''}</span></button>`}
function updateTrashBadge(){const n=document.querySelector('[data-trash-count]');if(n)n.textContent=trashState==='ready'?trash.length:''}
function trashRows(){
  if(trashState==='loading')return '<div class="blank">正在读取回收站…</div>';
  if(trashState==='error'&&!trash.length)return `<div class="blank trash-empty"><strong>无法读取回收站</strong><small>${navigator.onLine?'服务端暂时没有响应，请稍后重试。':'回收站需要连接 Jot 服务。'}</small><button class="trash-retry" data-trash-reload>重新读取</button></div>`;
  if(!trash.length)return '<div class="blank trash-empty"><strong>回收站是空的</strong><small>删除的待办和笔记会在这里保留 30 天，到期自动彻底删除。</small></div>';
  return trash.map(t=>`<div class="item trash-item ${t.id===trashSel?'chosen':''}"><span class="noteicon">${t.t==='TODO'?typeIcon(true):typeIcon(false)}</span><button class="entry" data-trash-item="${t.id}"><b>${esc(t.title||'无标题')}</b><span>${esc(brief(t.body))}</span><small><span class="row-date">删除于 ${esc(deletedLabel(t.deletedAt))}</span><span class="trash-expiry">${esc(expiryLabel(t.expiresAt))}</span>${t.g?`<span class="tagpill">${esc(t.g)}</span>`:''}</small></button></div>`).join('');
}
async function loadTrash(){
  if(trashLoading)return;trashLoading=true;
  try{const r=await fetch('/api/trash',{cache:'no-store'});if(r.ok){trash=await r.json();trashState='ready'}else{trashState='error';if(r.status===401)toast('请重新连接 Jot')}}catch{trashState='error'}
  trashLoading=false;
  if(!trash.some(t=>t.id===trashSel))trashSel=trash[0]?.id;
  if(view==='回收站')render();else updateTrashBadge();
}
async function restoreTrash(id){
  if(trashBusy)return;trashBusy=true;
  try{
    const r=await fetch('/api/trash/'+id+'/restore',{method:'POST',headers:deviceHeaders()});
    if(r.status===401){toast('请重新连接后再还原');return}
    if(r.status===409)throw Error('已有同编号条目，无法还原');
    if(!r.ok&&r.status!==404)throw Error('还原失败，请重试');
    const note=r.status===404?null:await r.json();
    trash=trash.filter(t=>t.id!==id);
    if(!trash.some(t=>t.id===trashSel))trashSel=trash[0]?.id;
    if(note)await api.adopt(note);
    toast(r.status===404?'条目已不存在':'已还原');
    if(view==='回收站')render();else updateTrashBadge();
  }catch(e){toast(e.message||'还原失败，请重试')}finally{trashBusy=false}
}
async function purgeTrashItem(id){
  const item=trash.find(t=>t.id===id);if(!item)return;
  if(!confirm(`彻底删除「${item.title||'无标题'}」？\n此操作不可恢复。`))return;
  if(trashBusy)return;trashBusy=true;
  try{
    const r=await fetch('/api/trash/'+id,{method:'DELETE',headers:deviceHeaders()});
    if(r.status===401){toast('请重新连接后再删除');return}
    if(!r.ok&&r.status!==404)throw Error('彻底删除失败，请重试');
    trash=trash.filter(t=>t.id!==id);
    if(!trash.some(t=>t.id===trashSel))trashSel=trash[0]?.id;
    toast(r.status===404?'条目已不存在':'已彻底删除');
    if(view==='回收站')render();else updateTrashBadge();
  }catch(e){toast(e.message||'彻底删除失败，请重试')}finally{trashBusy=false}
}
async function trashDetail(n){
  const back=`<button type="button" class="mobile detail-back" data-page="list" aria-label="返回回收站" title="返回回收站">${icon('<path d="m14.5 5-7 7 7 7" stroke-linecap="round"/>')}</button>`;
  const t=trash.find(x=>x.id===trashSel);
  if(!t){$('.detail').innerHTML=back+`<div class="trash-blank">${icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')}<p>${trashState==='loading'?'正在读取回收站…':trashState==='error'?'回收站未能打开':'回收站是空的'}</p><small>删除的待办和笔记会在这里保留 30 天，到期自动彻底删除。</small></div>`;return}
  const expires=new Date(t.expiresAt),expiryText=Number.isFinite(expires.getTime())?`${expires.getFullYear()}年${expires.getMonth()+1}月${expires.getDate()}日`:'';
  $('.detail').innerHTML=`<header data-kind="回收站">${back}<div class="meta"><span class="crumb trash-crumb">${icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')}<span>删除于 ${esc(deletedLabel(t.deletedAt))}</span></span></div><div class="detail-actions"><button type="button" class="trash-btn" data-trash-restore="${t.id}">${icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-2"/>')}还原</button><button type="button" class="trash-btn danger" data-trash-purge="${t.id}">${icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')}彻底删除</button></div></header><article class="trash-article"><h1>${esc(t.title||'无标题')}</h1><div class="trash-notice">${icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5m0 3.5v.01" stroke-linecap="round"/>')}<span>${t.t==='TODO'?'待办':'笔记'}已移入回收站，${esc(expiryLabel(t.expiresAt))}${expiryText?`（${esc(expiryText)}）`:''}。</span></div><div id="trash-writer"></div></article>`;
  const host=$('#trash-writer');
  try{const w=await mountEditor(host,t.body,pic,()=>{},toast,{readOnly:true});if(n!==epoch){w.destroy();return}writer=w}catch(err){console.error(err);if(n===epoch)host.textContent='正文未能显示：'+err.message}
}
function render(changedIds){
  if(!changedIds&&shown){writer?.flush();commitTitle()}
  openLinked();
  if(![...noteTopGroups(),'所有','已完成','所有笔记','收件箱','回收站'].includes(view))view='所有';
  if(view==='收件箱'&&!countFor('收件箱'))view='所有笔记';
  const trashView=view==='回收站';let a=[];
  if(trashView){
    if(trashState==='idle'){trashState='loading';void loadTrash()}
    if(!trash.some(t=>t.id===trashSel))trashSel=trash[0]?.id;
  }else{a=visible();if(!a.some(x=>x.id===sel)){sel=a[0]?.id;editing=false}}
  $('nav').innerHTML=
    '<div class="nav-fixed"><div class="sub side-head"><span>待办</span>'+sideAdd('todo','待办')+'</div>'+
    nav('所有',icons.all)+nav('已完成',icons.done)+
    '<div class="sub side-head"><span>笔记</span>'+sideAdd('note','笔记')+'</div></div>'+
    '<div class="note-scroll">'+nav('所有笔记',noteIcons.all)+(countFor('收件箱')?nav('收件箱',noteIcons.none):'')+noteTopGroups().map(v=>nav(v,noteIcons.group)).join('')+'</div>'+
    (served?'<div class="nav-divider"></div>'+trashNav():'');
  $('#heading').textContent=trashView?'回收站':query?'搜索结果':view;
  $('.segments').innerHTML=trashView?'<span class="trash-caption">保留 30 天，到期自动彻底删除</span>':query?['全部','TODO','笔记'].map(v=>`<button aria-pressed="${filter===v}" data-filter="${v}" class="${filter===v?'sel':''}">${v==='TODO'?'待办':v}</button>`).join(''):'';
  const layoutToggle=$('#layout-toggle');
  layoutToggle.hidden=trashView||Boolean(query)||view!=='所有';
  for(const b of layoutToggle.querySelectorAll('[data-layout]')){const on=b.dataset.layout===todoLayout;b.setAttribute('aria-pressed',String(on));b.classList.toggle('sel',on)}
  completedToggle.setAttribute('aria-pressed',String(completedShown()));
  completedToggle.hidden=trashView||(!query&&view!=='所有')||(Boolean(query)&&filter==='笔记');
  $('.compose').hidden=trashView;
  if(trashView)$('.rows').innerHTML=trashRows();
  else if(!a.length&&!(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&!query&&noteSubGroups(view).length))$('.rows').innerHTML='<div class="blank">没有符合条件的条目</div>';
  else if(view==='所有'&&!query&&todoLayout==='grouped'){const buckets=[['收件箱',''],...groups.todo.map(g=>[g,g])];for(const x of a)if(x.g&&!buckets.some(([,g])=>g===x.g))buckets.push([x.g,x.g]);$('.rows').innerHTML=buckets.map(([label,g])=>{const r=a.filter(x=>(x.g||'')===g);if(!r.length)return'';const key=g||'收件箱';return groupHead(label,r.length,key,`在「${label}」下添加待办`,g||'收件箱')+(fold.has(key)?'':r.map(row).join(''))}).join('')}
  else if(view==='已完成'&&!query){const buckets=new Map();for(const x of a){const at=completedAt(x),d=new Date(at),key=Number.isFinite(d.getTime())?'done:'+dayKey(d):'done:?';if(!buckets.has(key))buckets.set(key,{label:doneDayLabel(at),rows:[]});buckets.get(key).rows.push(x)}$('.rows').innerHTML=[...buckets].map(([key,b])=>doneDayHead(key,b.label,b.rows.length)+(fold.has(key)?'':b.rows.map(row).join(''))).join('')}
  else if(view==='所有笔记'&&!query)$('.rows').innerHTML=noteAllSections(a);
  else if(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&!query)$('.rows').innerHTML=noteLevelSections(a,view);
  else $('.rows').innerHTML=a.map(row).join('');
  if(!changedIds||trashView||!shown||shown!==chosen()||changedIds.has(shown.id))void detail();
  else if($('#grp')){
    // A group-only change should update the picker, not replace a live editor.
    const picker=$('#grp');if(shown.t==='TODO')picker.replaceChildren(...['',...groups.todo].map(g=>new Option(g||'收件箱',g,false,g===shown.g)));else picker.innerHTML=noteGroupOptions(shown.g);const label=$('.group-picker>span');if(label)label.textContent=shown.g||'收件箱';
  }
  const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;
  updateNavToggle();
  applyAccess();
}

function openLinked(){
  if(!linkedPending)return;
  const x=items.find(y=>y.id===linkedPending);
  if(!x)return;
  linkedPending=0;
  const note=x.t==='笔记';
  view=note?(x.g?(noteTopGroups().includes(noteParentOf(x.g))?noteParentOf(x.g):'所有笔记'):'收件箱'):'所有';filter='全部';query='';$('#q').value='';
  if(x.t==='TODO'&&x.done)completedToggle.dataset.on='1';
  if(!note)fold.delete(x.g||'收件箱');
  else fold.delete('note:'+(x.g||'收件箱'));saveNoteFold();
  kind=note?'笔记':'TODO';
  sel=x.id;editing=false;page('detail');awaitingForeground=false;
  try{history.replaceState(null,'',location.pathname)}catch{}
}

let api,writer=null,epoch=0,shown=null,writing='',composition=null;
const canEdit=()=>!served||Boolean(api?.canEdit?.());
const canWrite=field=>canEdit()||writing===field;
const lockedHint='暂为只读，请先连接并完成同步';
function persist(records,mode='now'){
  if(served){api.mark(records,mode);return}
  try{localStorage.setItem('jot.writer.v1',JSON.stringify(items))}catch{toast('本机存储不可用，请复制 Markdown 保留更改')}
}
function saveNoteFold(){try{localStorage.setItem('jot.ui.noteFold.v1',JSON.stringify([...fold].filter(k=>k.startsWith('note:'))))}catch{}}
function changed(records,mode='now'){
  const now=new Date().toISOString();for(const x of Array.isArray(records)?records:[records]){if(x.done&&!x.doneAt)x.doneAt=x.updatedAt||now;x.updatedAt=now}
  updateDocTimes();
  persist(records,mode);
}
const writeControls='[data-check],[data-groups],[data-add-item],[data-priority],[data-convert],[data-delete-item],[data-trash-restore],[data-trash-purge],#when,#grp,#prio,#type';
function applyAccess(){
  const locked=!canEdit();for(const el of document.querySelectorAll(writeControls+',.manage-groups input,.manage-groups button:not(.close)'))el.disabled=locked;
  const title=$('.titlefield');if(title)title.readOnly=!canWrite('title');
  writer?.refreshAccess();updateComposer();
  document.querySelector('.source-dialog')?.dispatchEvent(new Event('accesschange'));
}
function commitTitle(){
  const el=$('.titlefield'),x=shown;if(!x||!el||el.value===x.title||!canWrite('title'))return;
  const title=el.value.trim()||'无标题';el.value=title;if(x.title===title)return;
  x.title=title;changed(x);const rowTitle=document.querySelector(`[data-item="${x.id}"] b`);if(rowTitle)rowTitle.textContent=title;
}
function editingField(el){return el?.closest?.('#writer,.writing-area .tools,.format-bubble')?'body':el?.matches?.('.titlefield')?'title':''}
document.addEventListener('beforeinput',e=>{const field=editingField(e.target);if(field&&canWrite(field))writing=field},true);
document.addEventListener('focusin',e=>{
  if(writing&&editingField(e.target)!==writing){if(writing==='title')commitTitle();writing='';if(!canEdit())applyAccess()}
});
// A remote update must not detach an editor with uncommitted IME text.
document.addEventListener('compositionstart',e=>{
  const field=editingField(e.target);if(!field||!canWrite(field))return;writing=field;
  endComposition();let finish;const done=new Promise(r=>{finish=r});composition={done,finish};
},true);
function endComposition(){const c=composition;if(c)setTimeout(()=>{if(composition===c)composition=null;c.finish()},0)}
document.addEventListener('compositionend',e=>{if(editingField(e.target))endComposition()},true);
async function settleInput(ids){
  if(!shown||!ids.has(shown.id))return;
  while(composition)await composition.done;
  if(shown&&ids.has(shown.id)){writer?.flush();commitTitle()}
}
// The outline lives in the sticky detail header so it stays reachable in long
// notes. Headings come from the live ProseMirror DOM.
let tocOpen=false,tocFrame=0,tocFlash=0,tocFlashed=null;
const tocRoot=()=>$('.toc-control');
function tocEntries(){
  const host=$('#writer');if(!host)return[];
  return [...host.querySelectorAll('.ProseMirror :is(h1,h2,h3,h4,h5,h6)')]
    .map(el=>({el,level:+el.tagName.slice(1),text:el.textContent.trim()}))
    .filter(h=>h.text);
}
function selectToc(index){
  const root=tocRoot();if(!root)return;
  root.querySelectorAll('.toc-menu button').forEach((button,i)=>{
    const active=i===index;
    button.classList.toggle('is-active',active);
    if(active)button.setAttribute('aria-current','location');else button.removeAttribute('aria-current');
  });
}
function markTocActive(reveal=false){
  const root=tocRoot();if(!root||!tocOpen)return;
  const entries=tocEntries(),buttons=[...root.querySelectorAll('.toc-menu button')];
  if(buttons.length!==entries.length)return;
  const box=$('.detail'),header=box?.querySelector('header');
  const line=(box?.getBoundingClientRect().top||0)+(header?.offsetHeight||0)+40;
  let active=0;
  for(let i=0;i<entries.length;i++){
    if(entries[i].el.getBoundingClientRect().top>line)break;
    active=i;
  }
  selectToc(active);
  if(!reveal)return;
  const menu=root.querySelector('.toc-menu'),current=buttons[active];
  if(current&&menu.clientHeight)menu.scrollTop=Math.max(0,current.offsetTop-menu.clientHeight/2+current.offsetHeight/2);
}
function setTocOpen(open){
  const root=tocRoot();if(!root||(open&&root.hidden))return;
  tocOpen=open;
  root.querySelector('.toc-toggle').setAttribute('aria-expanded',String(open));
  root.querySelector('.toc-menu').hidden=!open;
  if(open)markTocActive(true);
}
function buildToc(){
  const root=tocRoot();if(!root)return;
  const entries=tocEntries(),menu=root.querySelector('.toc-menu');
  if(!entries.length){setTocOpen(false);root.hidden=true;return}
  const base=Math.min(...entries.map(entry=>entry.level));
  const html=entries.map((entry,i)=>`<button type="button" data-toc="${i}" data-depth="${Math.min(3,entry.level-base)}" title="${esc(entry.text)}">${esc(entry.text)}</button>`).join('');
  if(menu.innerHTML!==html)menu.innerHTML=html;
  root.hidden=false;
  if(tocOpen)requestAnimationFrame(()=>markTocActive());
}
function jumpToc(index){
  const entry=tocEntries()[index];if(!entry)return;
  setTocOpen(false);
  entry.el.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
  tocFlashed?.classList.remove('toc-target');
  entry.el.classList.add('toc-target');tocFlashed=entry.el;
  clearTimeout(tocFlash);tocFlash=setTimeout(()=>{tocFlashed?.classList.remove('toc-target');tocFlashed=null},1500);
}
async function detail(){const n=++epoch;endComposition();writing='';tocOpen=false;shown=view==='回收站'?null:chosen();
if(focusMode&&(!shown)){focusMode=false;applyFocus()}writer?.destroy();writer=null;if(view==='回收站')return trashDetail(n);let x=shown,back=`<button type="button" class="mobile detail-back" data-page="list" aria-label="返回条目列表" title="返回条目列表">${icon('<path d="m14.5 5-7 7 7 7" stroke-linecap="round"/>')}</button>`;if(!x){$('.detail').innerHTML=back+'<p class="blank">选择或添加一个条目</p>';return}
let opts=(list,v,none)=>['',...list].map(s=>`<option value="${esc(s)}" ${s===v?'selected':''}>${esc(s||none)}</option>`).join('');
const effPriority=effectivePriority(x);
const check=x.t==='TODO'?`<input type="checkbox" aria-label="完成任务${effPriority?'，'+effPriority+'优先级':''}" title="${effPriority?effPriority+'优先级':'完成任务'}" data-check="${x.id}" ${x.done?'checked':''} ${effPriority?`data-prio="${esc(effPriority)}"`:''}><span class="task-divider" aria-hidden="true"></span>`:'';
const isToday=x.date===localDay(),when=x.date?`${x.date}T${x.time||'09:00'}`:'',dateLabel=x.date?`${dateText(x.date)} ${x.time||'09:00'}`:'设置日期';
const calendar=icon('<rect x="3" y="4" width="18" height="17" rx="4"/><path d="M3 9h18M7 13h2m2 0h2m2 0h2"/>');
const focusBtn=`<button type="button" class="iconbtn focus-toggle" data-focus aria-pressed="${focusMode}" aria-label="${focusMode?'退出全屏':'全屏查看'}" title="${focusMode?'退出全屏':'全屏查看'}">${icon(focusShape(focusMode))}</button>`;
const aiBtn=`<button type="button" class="ai-fab detail-fab" data-ai-item aria-label="和 AI 聊这条" title="和 AI 聊这条">${icon('<path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 10.9 10.1 9z"/>')}</button>`;
const priorityGlyph=p=>p==='接下来'?`<span class="prio-next">${star(true)}</span>`:flag(p);
const priorityOptions=(()=>{
  const full=nextCount()>=3&&!x.next;
  const rows=[];
  if(!x.done)rows.push({v:'接下来',label:'接下来',glyph:priorityGlyph('接下来'),meta:nextCount()+'/3',disabled:full});
  for(const p of pr)rows.push({v:p,label:p+'优先级',glyph:flag(p)});
  rows.push({v:'',label:'无优先级',glyph:flag('')});
  return rows.map(item=>`<button type="button" data-priority="${esc(item.v)}" aria-pressed="${item.v===effPriority}" ${item.disabled?'disabled title="「接下来」最多放 3 件，先移出一件"':''}>${item.glyph}<span class="prio-label">${esc(item.label)}</span><span class="prio-meta">${item.meta?`<span>${item.meta}</span>`:''}${item.v===effPriority?'<span>✓</span>':''}</span></button>`).join('');
})();
const priorityMenu=x.t==='TODO'?`<details class="priority-control"><summary class="iconbtn" aria-label="${effPriority||'无'}优先级，选择优先级" title="${effPriority||'无'}优先级">${priorityGlyph(effPriority)}</summary><div class="action-menu">${priorityOptions}</div></details>`:'';
const menuTools=x.t==='TODO'?`<div class="menu-tools"><div class="menu-tools-label">优先级</div>${priorityOptions}</div>`:'';
const tocHTML=`<div class="toc-control" hidden><button type="button" class="iconbtn toc-toggle" data-toc-toggle aria-expanded="false" aria-controls="toc-menu" aria-label="目录" title="目录">${icon(tocIcon)}</button><nav class="toc-menu" id="toc-menu" aria-label="正文目录" hidden></nav></div>`;
$('.detail').innerHTML=`<header data-kind="${x.t==='TODO'?'待办':'笔记'}">${back}<div class="meta"><span class="crumb">${check}<label class="group-picker"><span aria-hidden="true">${esc(x.g||'收件箱')}</span><select id="grp" aria-label="所属分组" title="更改分组">${x.t==='TODO'?opts(groups.todo,x.g,'收件箱'):noteGroupOptions(x.g)}</select></label></span><label class="date-control ${isToday?'is-today':''}" title="设置日期和时间，到点会推送到手机">${calendar}<span class="date-text">${esc(dateLabel)}</span><input id="when" type="datetime-local" step="60" aria-label="设置日期和时间" value="${esc(when)}"></label></div><div class="detail-actions">${priorityMenu}${tocHTML}${focusBtn}<details><summary class="iconbtn" aria-label="更多条目操作" title="更多操作">${icon('<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>')}</summary><div class="action-menu">${menuTools}<button data-info>详情</button><button data-history>历史版本</button><button data-source>显示 Markdown</button>${served?'<button data-share>分享链接…</button>':''}<button data-convert>转为${x.t==='TODO'?'笔记':'待办'}</button><button data-delete-item>删除${x.t==='TODO'?'待办':'笔记'}…</button></div></details></div></header>
<article><h1 class="${x.t==='TODO'?'task-title':''}"><input class="titlefield" aria-label="标题" value="${esc(x.title)}"></h1>
<div class="doc-times" aria-label="创建和修改时间">${docTimesHTML(x)}</div>
<div class="writing-area"><div id="writer"></div></div></article>${aiBtn}`;const host=$('#writer');try{const w=await mountEditor(host,x.body,pic,body=>{
  if(n!==epoch||body===x.body)return;writing='body';x.body=body;changed(x,'body');
  const preview=document.querySelector(`[data-item="${x.id}"] span`);if(preview)preview.textContent=brief(body);
  buildToc();
},toast,{canWrite:()=>n===epoch&&canWrite('body'),undoId:x.id});if(n!==epoch){w.destroy();return}writer=w;writer.refreshAccess();buildToc()}catch(err){console.error(err);if(n===epoch)host.textContent='编辑器未能启动：'+err.message}}
document.addEventListener('click',async e=>{if(tocOpen&&!e.target.closest('.toc-control'))setTocOpen(false);const menu=e.target.closest('details');document.querySelectorAll('.detail-actions details[open]').forEach(m=>{if(m!==menu)m.open=false});let b=e.target.closest('button');if(!b)return;const d=b.dataset;if(menu)menu.open=false;
if('aiItem' in d){const x=chosen();if(x)openAi({kind:'item',id:x.id,title:x.title,type:x.t});return}
if(b.matches(writeControls)&&!canEdit()){toast(lockedHint);return}
if('trashItem' in d){trashSel=+d.trashItem;page('detail');render();return}
if('trashRestore' in d){void restoreTrash(+d.trashRestore);return}
if('trashPurge' in d){void purgeTrashItem(+d.trashPurge);return}
if('trashReload' in d){trashState='loading';render();void loadTrash();return}
if('focus' in d){focusMode=!focusMode;if(focusMode)setNavOpen(false);applyFocus();return}
if('tocToggle' in d){setTocOpen(!tocOpen);return}
if('toc' in d){jumpToc(+d.toc);return}
if('groups' in d){groupDialog(groups,b.dataset.groupType==='todo'?'todo':'note',async(type,op,name,dir)=>{
  if(!canEdit())throw Error(lockedHint);
  const isNote=type==='note';
  if(isNote){
    if(!validNoteGroup(name))throw Error('请输入 1–32 个字符的名称，且不能包含斜杠');
    if(name.includes(notePathSep)&&!groups.note.includes(name.split(notePathSep)[0]))throw Error('一级分类不存在');
  }else if(!validGroup(name))throw Error('请输入 1–32 个字符的名称，且不能与系统入口重名');
  if(op==='add'&&groups[type].includes(name))throw Error('分组已存在');
  if(served){let r;try{r=await fetch('/api/groups',{method:'POST',headers:deviceHeaders(),body:JSON.stringify({op,type,name,dir})})}catch{throw Error('分组管理需要联网')}
    if(!r.ok)throw Error((await r.json()).message);await api.refreshGroups();
  }else{
    if(op==='move'){if(moveGroup(groups[type],type,name,dir)){localStorage.setItem('jot.preview.groups.v2',JSON.stringify(groups));render()}return}
    if(op==='add')groups[type].push(name);
    else if(isNote&&name.includes(notePathSep)){
      const parent=name.split(notePathSep)[0];
      groups.note.splice(groups.note.indexOf(name),1);
      const affected=items.filter(x=>x.t==='笔记'&&x.g===name);for(const x of affected)x.g=parent;if(affected.length)changed(affected);
    }else if(isNote){
      groups.note=groups.note.filter(g=>g!==name&&!g.startsWith(name+notePathSep));
      const affected=items.filter(x=>x.t==='笔记'&&(x.g===name||x.g?.startsWith(name+notePathSep)));for(const x of affected)x.g='';if(affected.length)changed(affected);
    }else{
      groups[type].splice(groups[type].indexOf(name),1);
      const affected=items.filter(x=>x.t==='TODO'&&x.g===name);for(const x of affected)x.g='';if(affected.length)changed(affected);
    }
    localStorage.setItem('jot.preview.groups.v2',JSON.stringify(groups));
  }
  if(op==='delete'){
    if(type==='todo')fold.delete(name);
    else if(name.includes(notePathSep))fold.delete('note:'+name);
    else for(const k of [...fold])if(k==='note:'+name||k.startsWith('note:'+name+notePathSep))fold.delete(k);
    saveNoteFold();
    if(type==='note'&&view===name)view='所有笔记';
    if(type==='todo'&&view===name)view='所有';
  }
  if(!served)render()
});return}
if('addItem' in d){
  if(!canEdit()){toast(lockedHint);return}
  const note=isNoteView(view),g=d.addItem==='收件箱'?'':d.addItem;
  const x=add({t:note?'笔记':'TODO',title:'',g});
  persist(x);sel=x.id;editing=false;
  fold.delete(note?'note:'+(g||'收件箱'):(g||'收件箱'));saveNoteFold();
  render();page('detail');
  const field=$('.titlefield');if(field){field.focus();field.select()}
  toast(note?'已在分组下添加笔记':'已在分组下添加待办');
  return;
}
if('info' in d){showInfo(chosen());return}
if('deleteItem' in d){const x=chosen();if(!x)return;const label=x.t==='TODO'?'待办':'笔记';
  if(!confirm(`删除${label}「${x.title||'无标题'}」？\n${served?'将移到回收站，保留 30 天后自动彻底删除。':'此操作将从当前浏览器移除这条记录。'}`))return;
  try{if(served){await api.removeItem(x.id);if(trashState==='ready'&&!trash.some(t=>t.id===x.id)){trash.unshift({...x,deletedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+30*864e5).toISOString()});if(view==='回收站')render();else updateTrashBadge()}}else{items.splice(items.indexOf(x),1);persist([]);render()}if(!chosen()||matchMedia('(width < 600px)').matches)page('list');toast(`已删除${label}`)}catch(err){toast(err.message||'删除失败，请重试')}return}
if('priority' in d){const x=chosen();if(!x||x.t!=='TODO'||d.priority===effectivePriority(x))return;
  if(d.priority==='接下来'){
    if(x.done){toast('已完成待办不能加入「接下来」');return}
    if(!x.next&&nextCount()>=3){toast('「接下来」最多放 3 件，先移出一件');return}
    x.next=true;x.p='';x.no=Math.max(0,...items.filter(y=>y.next&&y!==x).map(y=>y.no))+1;
    changed(x);render();toast('已加入「接下来」');
    return;
  }
  x.next=false;x.no=0;x.p=d.priority;changed(x);render();toast(d.priority?`优先级：${d.priority}`:'已清除优先级');return}
if('navtoggle' in d){if(wideNav.matches){const collapse=$('.app').dataset.navCollapsed!=='true';$('.app').dataset.navCollapsed=String(collapse);try{localStorage.setItem('jot.ui.navCollapsed',String(collapse))}catch{}}else setNavOpen(true);updateNavToggle();return}
if(d.page){page(d.page);return}
if(b.id==='kind'){kind=kind==='TODO'?'笔记':'TODO';updateComposer();$('#newtitle').focus();return}
if('convert' in d){let x=chosen();x.t=x.t==='TODO'?'笔记':'TODO';if(x.g&&!(x.t==='TODO'?groups.todo:groups.note).includes(x.g))x.g='';x.done=false;x.doneAt='';x.next=false;x.no=0;changed(x);render();return}
if('history' in d){const x=chosen();if(served)openHistory(x,()=>api.syncPending(x.id));else toast('历史版本仅在连接 Jot 服务时可用');return}
if('share' in d){shareDialog(shown);return}
if('source' in d){const id=chosen().id;editMarkdown(chosen(),(original,body)=>{const x=items.find(it=>it.id===id);if(!x||x.body!==original)return false;x.body=body;changed(x);render();return true},canEdit);return}
if(d.layout){todoLayout=d.layout==='flat'?'flat':'grouped';try{localStorage.setItem('jot.ui.todoLayout',todoLayout)}catch{}render();return}
if(d.view||d.filter||d.item||d.fold){if(d.view){view=d.view;query='';$('#q').value='';editing=false;const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;if(view==='回收站'&&trashState==='ready'){trashState='loading';void loadTrash()}page('list')}if(d.filter){filter=d.filter;editing=false}if(d.item){sel=+d.item;editing=false;page('detail')}if(d.fold){fold.has(d.fold)?fold.delete(d.fold):fold.add(d.fold);saveNoteFold()}render()}});
document.addEventListener('change',e=>{const el=e.target;if(el.matches('.titlefield')){commitTitle();return}if(!el.matches(writeControls)||!canEdit())return;
  const x=el.dataset.check?items.find(it=>it.id===+el.dataset.check):chosen();if(!x)return;
  if(el.dataset.check){x.done=el.checked;if(x.done){x.doneAt=new Date().toISOString();x.next=false;x.no=0}else x.doneAt=''}
  else if(el.id==='when'){const v=el.value;if(!v){x.date='';x.time=''}else{const [d,t]=v.split('T');x.date=d;x.time=(t||'09:00').slice(0,5)}if(x.t!=='TODO'){x.next=false;x.done=false;x.doneAt=''}else if(x.done&&x.date)toast('待办已完成，不会发送提醒')}
  else if(['type','grp','prio'].includes(el.id)){x[{type:'t',grp:'g',prio:'p'}[el.id]]=el.value;if(x.t!=='TODO'){x.next=false;x.done=false;x.doneAt=''}}
  else return;
  changed(x);render();
});
$('#q').oninput=e=>{const start=!query&&Boolean(e.target.value.trim());query=e.target.value.trim();if(start)filter='全部';editing=false;if(query&&view==='回收站')view='所有';render()};$('#q').onkeydown=e=>{if(e.key==='Enter')page('list')};
function quickTodo(){if(focusMode){focusMode=false;applyFocus()}kind='TODO';if(view==='回收站'||isNoteView(view)||query){view='所有';query='';$('#q').value='';filter='全部';render()}page('list');updateComposer();$('#newtitle').focus()}
function focusCompose(){
  if(view==='回收站'){view='所有';query='';$('#q').value='';render()}
  page('list');const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;
  updateComposer();$('#newtitle').focus();
}
// Window activation and tab visibility can both fire for the same return.
let awaitingForeground=true;
function focusOnReturn(){
  if(!awaitingForeground||document.hidden||!document.hasFocus()||$('.app').inert||!canEdit())return;
  awaitingForeground=false;
  if(view==='回收站'||linkedPending||writing||document.activeElement?.matches('#q,.titlefield,[contenteditable=true]'))return;
  if(document.querySelector('dialog[open]'))return;
  // Keep a partially written note draft in its original mode.
  focusCompose();
}
window.addEventListener('blur',()=>{awaitingForeground=true});
document.addEventListener('pointerdown',()=>{awaitingForeground=false},true);
window.addEventListener('focus',()=>requestAnimationFrame(focusOnReturn));
document.addEventListener('visibilitychange',()=>{if(document.hidden)awaitingForeground=true;else requestAnimationFrame(focusOnReturn)});
wideNav.addEventListener('change',()=>{if(wideNav.matches)$('.app').dataset.navOpen='false';updateNavToggle()});
setInterval(()=>{updateDocTimes();refreshDueBadges()},60000);
$('.detail').addEventListener('scroll',()=>{if(!tocOpen)return;cancelAnimationFrame(tocFrame);tocFrame=requestAnimationFrame(()=>markTocActive())},{passive:true});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||$('.app').inert||document.querySelector('dialog[open]'))return;
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'){
    e.preventDefault();e.stopPropagation();if(!e.repeat){if(canEdit())quickTodo();else toast(lockedHint)}return;
  }
  if(e.key==='Escape'){const m=document.querySelector('.detail-actions details[open]');if(m){m.open=false;m.querySelector('summary').focus();return}if(tocOpen){setTocOpen(false);$('.toc-toggle')?.focus();return}if(focusMode){focusMode=false;applyFocus();return}if(navOpen())setNavOpen(false)}
},true);
function quickAdd(title,body=''){
  const scope=scopeOf(view);
  const x=add({t:kind,title,g:!query&&kind==='笔记'&&noteTopGroups().includes(view)?view:'',body});
  persist(x);sel=x.id;editing=false;fold.delete(x.t==='TODO'?(x.g||'收件箱'):'note:'+(x.g||'收件箱'));saveNoteFold();
  if(scope)kind=scope;render();page('list');toast(visible().includes(x)?'已添加':'已添加，当前筛选未展示');
  return x;
}
const composeInput=$('#newtitle');
$('.compose').onsubmit=e=>{e.preventDefault();const v=composeInput.value.trim();if(!v||composeInput.readOnly)return;quickAdd(v);composeInput.value='';updateComposer()};
$('.compose').addEventListener('paste',e=>{
  if(!canEdit()||composeInput.readOnly)return;
  const files=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));
  if(files.length){e.preventDefault();void pasteImages(files);return}
  const text=(e.clipboardData.getData('text/plain')||'').trim();
  if(!text||composeInput.value.trim())return;
  e.preventDefault();
  quickAdd([...text.replace(/\s+/g,' ').trim()].slice(0,10).join('').trim(),text);
  composeInput.value='';updateComposer();
});
async function pasteImages(files){
  const keys=[];
  try{
    for(const file of files){
      const ext=(file.type.split('/')[1]||'png').replace(/[^a-z0-9]/gi,'')||'png';
      const key='assets/'+crypto.randomUUID()+'.'+ext;
      await asset(key,file);keys.push(key);
    }
  }catch(err){toast('图片未能保存：'+(err.message||'请检查浏览器存储空间'));return}
  quickAdd(composeInput.value.trim(),keys.map(k=>`![](${k})`).join('\n\n'));
  composeInput.value='';updateComposer();
}
$('#ai-open')?.addEventListener('click',()=>openAi({kind:'global'}));
mountAi({
  async flushItem(id){
    const item=items.find(candidate=>candidate.id===id);
    if(!item)throw Error('条目不存在');
    if(shown?.id===id){writer?.flush();commitTitle();}
    if(served&&api)await api.syncPending(id);
  }
});
if(served){setupDeviceSettings(toast);items.length=0;$('.app').inert=true;connect(items,ids=>{$('.app').inert=false;render(ids);focusOnReturn()},groups,settleInput).then(service=>{
  api=service;api.onAccessChange?.(()=>{applyAccess();focusOnReturn()});applyAccess();focusOnReturn();
})}else{render();focusOnReturn()}
void pruneUndo();
