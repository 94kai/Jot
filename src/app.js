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
import {dayInfo,holidaySpan,holidayName,lunarDate} from './calendar-info.js';
import {eventOccurrences,nextEventOccurrence,advanceRepeatDate,nextRepeatDate,lunarToSolar,lunarLabel,repeatSummary,reminderSummary,solarLunar,parseDate,eventTime,eventReminders,eventRemindTimes,eventReminderTime,EVENT_DEFAULT_TIME,addDays} from '../shared/recurrence.js';

const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function brief(body){const lines=(body||'').split('\n').map(s=>s.trim()).filter(Boolean);for(const line of lines){const text=line.replace(/!\[[^\]]*\]\([^)]*\)/g,'').trim();if(text)return text}return lines.length?'图片':'暂无正文'}
const groups={todo:[...defaultGroups],note:[...defaultGroups]},pr=['高','中','低'],items=[];let id=0;
function add(o){const now=new Date().toISOString();items.push(Object.assign({id:served?newID():++id,t:'TODO',title:'',g:'',p:'',body:'',date:'',time:'',done:false,doneAt:'',next:false,no:0,createdAt:now,updatedAt:now,repeat:null},o));return items.at(-1)}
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
let view='所有',filter='全部',query='',sel=hero.id,kind='TODO',editing=false,fold=new Set(),listCursor=0;
let calendarOpen=false,calendarKind='TODO',calendarFromSearch=false,calendarDraft='';
let calMonth=(()=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),1)})();
let calSelected=localDay(),calToday=calSelected;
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
// 侧栏一级分类展开的二级分类；也收进只在条目里出现、还没登记进分组目录的路径。
const noteSubPaths=top=>{
  const list=[...noteSubGroups(top)];
  for(const x of items)if(x.t==='笔记'&&x.g&&x.g.startsWith(top+notePathSep)&&!list.includes(x.g))list.push(x.g);
  return list;
};
let noteNavOpen=new Set();
try{const saved=JSON.parse(localStorage.getItem('jot.ui.noteNavOpen.v1')||'[]');if(Array.isArray(saved))for(const g of saved)if(typeof g==='string')noteNavOpen.add(g)}catch{}
const saveNoteNavOpen=()=>{try{localStorage.setItem('jot.ui.noteNavOpen.v1',JSON.stringify([...noteNavOpen]))}catch{}};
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
const isNoteView=v=>v==='所有笔记'||v==='收件箱'||groups.note.includes(v);
const scopeOf=v=>isNoteView(v)?'笔记':isTodoView(v)?'TODO':'';
let trash=[],trashSel=0,trashState='idle',trashLoading=false,trashBusy=false;
const linkedParam=Number(new URLSearchParams(location.search).get('item'));
let linkedPending=Number.isSafeInteger(linkedParam)&&linkedParam>0?linkedParam:0;
const nextCount=()=>items.filter(x=>x.next&&!x.done).length;
const effectivePriority=x=>x.t==='TODO'?(x.next&&!x.done?'接下来':x.p||''):'';
const match=(x,v)=>{
  if(v==='最近')return x.t!=='日程'||recentEventsShown();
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
const recentEventsToggle=$('#show-recent-events');
try{recentEventsToggle.dataset.on=localStorage.getItem('jot.ui.showRecentEvents')!=='false'?'1':'0'}catch{}
const recentEventsShown=()=>recentEventsToggle.dataset.on==='1';
recentEventsToggle.onclick=()=>{recentEventsToggle.dataset.on=recentEventsShown()?'0':'1';try{localStorage.setItem('jot.ui.showRecentEvents',String(recentEventsShown()))}catch{}render()};
const byType=(x,v=view)=>{
  if(query)return (x.t==='TODO'||x.t==='笔记')&&(filter==='全部'||x.t===filter)&&(x.t!=='TODO'||completedShown());
  return x.t!=='TODO'||!isTodoView(v)||v==='已完成'||completedShown()||!x.done;
};
const modifiedAt=x=>Date.parse(x.updatedAt)||0;
const recentAt=x=>Date.parse(x.updatedAt)||Date.parse(x.createdAt)||0;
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
  if(view==='最近'&&!query)return a.sort((m,n)=>recentAt(n)-recentAt(m)||n.id-m.id);
  if(view==='已完成'&&!query)return a.sort((m,n)=>completedSort(n)-completedSort(m));
  if(query?filter==='笔记':isNoteView(view))return a.sort((m,n)=>modifiedAt(n)-modifiedAt(m));
  if(query?filter==='TODO':isTodoView(view))return a.sort(todoOrder);
  return a;
};
const chosen=()=>items.find(x=>x.id===sel);
const wideNav=matchMedia('(width > 820px)');
const navOpen=()=>$('.app').dataset.navOpen==='true';
function updateNavToggle(){
  const expanded=wideNav.matches?$('.app').dataset.navCollapsed!=='true':navOpen();
  for(const b of document.querySelectorAll('.nav-toggle')){
    b.setAttribute('aria-expanded',String(expanded));
    b.title=b.ariaLabel=expanded?'收起侧边栏':'展开侧边栏';
  }
}
function setNavOpen(open){
  const app=$('.app'),was=navOpen();if(open===was)return;
  app.dataset.navOpen=String(open);
  if(open)requestAnimationFrame(()=>{if(!navOpen())return;($('.side .nav.active')||$('.side .nav'))?.focus()});
  else if($('.side').contains(document.activeElement))requestAnimationFrame(()=>($('.app[data-calendar=true] .nav-toggle')||$('.nav-toggle'))?.focus());
  updateNavToggle();
}
const page=p=>{if(p!=='side')setNavOpen(false);$('.app').dataset.page=p;updateNavToggle()};
try{$('.app').dataset.navCollapsed=String(localStorage.getItem('jot.ui.navCollapsed')==='true')}catch{}
$('.nav-scrim').onclick=()=>setNavOpen(false);
updateNavToggle();
let timer;function toast(s){$('.toast').textContent=s;clearTimeout(timer);timer=setTimeout(()=>$('.toast').textContent='',2200)}
const canvas=document.createElement('canvas');canvas.width=900;canvas.height=230;const c=canvas.getContext('2d');c.fillStyle='#e2e7bd';c.fillRect(0,0,900,230);c.fillStyle='#294f3c';c.save();c.translate(762,138);c.rotate(.44);c.beginPath();c.ellipse(0,0,152,222,0,0,Math.PI*2);c.clip();for(let i=-170;i<170;i+=16)c.fillRect(i,-240,9,480);c.restore();c.fillStyle='#294f3c';c.font='bold 20px ui-monospace,monospace';c.fillText('PAPER WALK   /   VOL. 04',38,56);c.font='bold 58px Songti SC,serif';c.fillText('纸上漫游',34,132);c.font='21px sans-serif';c.fillText('独立出版物展　·　周末特别场',38,184);const pic=canvas.toDataURL('image/png');
const icons={all:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',done:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>',trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>',recent:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.7V12l3 1.9"/></svg>',calendar:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3.4V7M16 3.4V7"/><path d="M7.8 14h2M14 14h2M7.8 17.4h2" stroke-width="1.6"/></svg>'};
const noteIcons={
  all:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3.4 8.2 4.3-8.2 4.3L3.8 7.7z"/><path d="m4.6 12.4 7.4 3.9 7.4-3.9"/><path d="m4.6 16.4 7.4 3.9 7.4-3.9"/></svg>',
  group:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.9h10a1.3 1.3 0 0 1 1.3 1.3v15.1L12 16.6l-6.3 3.7V5.2A1.3 1.3 0 0 1 7 3.9z"/></svg>',
  none:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.4 3.6h7.3l4.5 4.5v12.3H6.4z"/><path d="M13.7 3.8v4.3h4.3"/><path d="M9.3 12.5h6M9.3 15.6h4"/></svg>'
};
const countFor=v=>items.filter(x=>match(x,v)&&(v==='已完成'||!isTodoView(v)||completedShown()||x.t!=='TODO'||!x.done)).length;
function nav(v,ic){return `<button class="nav ${view===v&&!query?'active':''}" data-view="${esc(v)}">${ic?`<span class="ic">${ic}</span>`:''}<span class="nav-label">${esc(v)}</span><span class="num">${countFor(v)}</span></button>`}
// 笔记侧栏：一级分类可展开出二级分类，点二级分类直接进入该子分类。
const navChevron='<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
function noteSideNav(){
  const off=`<button type="button" class="nav-expand is-off" disabled tabindex="-1" aria-hidden="true">${navChevron}</button>`;
  let html=`<div class="nav-row">${nav('所有笔记',noteIcons.all)}${off}</div>`;
  if(countFor('收件箱'))html+=`<div class="nav-row">${nav('收件箱',noteIcons.none)}${off}</div>`;
  for(const top of noteTopGroups()){
    const subs=noteSubPaths(top),open=subs.length>0&&noteNavOpen.has(top);
    const toggle=subs.length
      ?`<button type="button" class="nav-expand" data-nav-expand="${esc(top)}" aria-expanded="${open}" aria-label="${open?'收起':'展开'}「${esc(top)}」的二级分类" title="${open?'收起':'展开'}二级分类">${navChevron}</button>`
      :off;
    html+=`<div class="nav-row">${nav(top,noteIcons.group)}${toggle}</div>`;
    if(open)html+=`<div class="nav-children">${subs.map(path=>`<button class="nav ${view===path&&!query?'active':''}" data-view="${esc(path)}"><span class="nav-label">${esc(noteSubName(path))}</span><span class="num">${countFor(path)}</span></button>`).join('')}</div>`;
  }
  return html;
}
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
function recentDayLabel(ms){
  const d=new Date(ms);if(!Number.isFinite(d.getTime()))return '时间未知';
  const key=dayKey(d),today=localDay(),y=new Date();y.setDate(y.getDate()-1);
  if(key===today)return '今天';
  if(key===dayKey(y))return '昨天';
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
const repeatIcon=()=>icon('<path d="M17 2l4 4-4 4" stroke-linecap="round"/><path d="M3 11V9a4 4 0 0 1 4-4h14" stroke-linecap="round"/><path d="M7 22l-4-4 4-4" stroke-linecap="round"/><path d="M21 13v2a4 4 0 0 1-4 4H3" stroke-linecap="round"/>');
const remindIcon=icon('<path d="M6 9a6 6 0 0 1 12 0c0 4.5 1.6 6 2 6H4c.4 0 2-1.5 2-6z" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 19a2.2 2.2 0 0 0 4 0" stroke-linecap="round"/>');
function row(x){const prio=effectivePriority(x);let lead=x.t==='TODO'?`<input aria-label="切换任务完成状态${prio?'，'+prio+'优先级':''}" title="${prio?prio+'优先级':'切换完成状态'}" type="checkbox" data-check="${x.id}" ${x.done?'checked':''} ${prio?`data-prio="${esc(prio)}"`:''}>`:x.t==='日程'?`<span class="noteicon event">${star(true)}</span>`:`<span class="noteicon">${typeIcon(false)}</span>`;const hideGroup=!query&&((view==='所有'&&todoLayout==='grouped')||view==='所有笔记'||view==='收件箱'||(isNoteView(view)&&view===x.g)||(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&noteHasSubgroups(view)));const doneView=view==='已完成'&&!query;const doneMeta=doneView&&x.done?`<span class="row-done" title="完成于 ${esc(completedAt(x)?deletedLabel(completedAt(x)):'时间未知')}">${doneClock(completedAt(x))?doneIcon+esc(doneClock(completedAt(x))):'时间未知'}</span>`:'';const modMeta=view==='最近'&&!query?`<span class="row-time" title="最后修改 ${esc(docTime(x.updatedAt,x.updated))}">${doneIcon}${esc(doneClock(x.updatedAt||x.createdAt))}</span>`:'';const meta=[
  doneMeta,
  x.g&&!hideGroup?`<span class="tagpill">${esc(x.g)}</span>`:'',
  modMeta
].filter(Boolean).join('');const due=dueBadge(x);const repeatBadge=x.t==='TODO'&&x.repeat?`<span class="row-repeat" role="img" aria-label="${esc('重复：'+repeatSummary(x.repeat))}" title="${esc(repeatSummary(x.repeat))}">${repeatIcon()}</span>`:'';const dueHTML=due?(x.t==='TODO'?`<button type="button" class="row-due-wrap" data-repeat="${x.id}" aria-label="设置时间和重复" title="${x.repeat?esc(repeatSummary(x.repeat)):'设置时间和重复'}">${due}${repeatBadge}</button>`:`<span class="row-due-wrap">${due}</span>`):'';return `<div class="item ${x.id===sel?'chosen':''} ${x.done?'done':''}">${lead}<button class="entry" data-item="${x.id}"><b>${esc(x.title||'无标题')}</b><span>${esc(brief(x.body))}</span><small>${meta||(!x.g&&!hideGroup&&x.t!=='日程'?'收件箱':'')}</small></button>${dueHTML}</div>`}
function visibleListItems(){return view==='日历'||view==='回收站'||query?[]:[...document.querySelectorAll('.rows .item')].filter(el=>el.getClientRects().length)}
function listItemId(el){return Number(el.querySelector('.entry[data-item]')?.dataset.item)||0}
function paintListCursor(scroll=false){
  document.querySelectorAll('.rows .item.cursor').forEach(el=>el.classList.remove('cursor'));
  const rows=visibleListItems();if(!rows.length)return;
  let item=rows.find(el=>listItemId(el)===listCursor);
  if(!item){item=rows.find(el=>listItemId(el)===sel)||rows[0];listCursor=listItemId(item)}
  if(!item)return;
  item.classList.add('cursor');
  if(scroll)item.scrollIntoView({block:'nearest'});
}
function moveListCursor(delta){
  const rows=visibleListItems();if(!rows.length)return false;
  let index=rows.findIndex(el=>listItemId(el)===listCursor);
  if(index<0)index=rows.findIndex(el=>listItemId(el)===sel);
  if(index<0)index=delta>0?-1:0;
  const next=Math.max(0,Math.min(rows.length-1,index+delta));
  listCursor=listItemId(rows[next]);paintListCursor(true);return true;
}
function listCursorEnd(last=false){
  const rows=visibleListItems();if(!rows.length)return false;
  listCursor=listItemId(rows[last?rows.length-1:0]);paintListCursor(true);return true;
}
function currentListId(){
  const rows=visibleListItems();if(!rows.length)return 0;
  if(!rows.some(el=>listItemId(el)===listCursor))listCursor=listItemId(rows.find(el=>listItemId(el)===sel)||rows[0]);
  return listCursor;
}
function openListEntry(){
  const id=currentListId();if(!id)return false;
  if(items.find(x=>x.id===id)?.t==='日程'){openEventsDialog(id);return true}
  if(sel===id&&$('.app').dataset.page==='detail')return true;
  sel=id;editing=false;page('detail');render();
  return true;
}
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

// 日历视图：只有带计划日期的待办和笔记会出现在月历上。
const calWeekdays=['一','二','三','四','五','六','日'];
const navToggleIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
const cal2=n=>String(n).padStart(2,'0');
const calOf=d=>`${d.getFullYear()}-${cal2(d.getMonth()+1)}-${cal2(d.getDate())}`;
const calParse=value=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));if(!m)return null;const y=+m[1],mo=+m[2],day=+m[3],d=new Date(y,mo-1,day);return d.getFullYear()===y&&d.getMonth()===mo-1&&d.getDate()===day?d:null};
const calTime=x=>x.t==='日程'?eventTime(x):(x.time||'09:00');
const calMD=key=>{const p=key.split('-');return `${+p[1]}/${+p[2]}`};
function calAnno(key){
  const info=dayInfo(key);if(!info)return null;
  const span=info.rest?holidaySpan(key):null;
  return {info,name:holidayName(info),span,start:Boolean(span&&span.start===key),term:info.term||''};
}
const calendarNav=()=>`<button class="nav ${view==='日历'&&!query?'active':''}" data-view="日历"><span class="ic">${icons.calendar}</span><span class="nav-label">日历</span></button>`;
const recentNav=()=>`<button class="nav ${view==='最近'&&!query?'active':''}" data-view="最近"><span class="ic">${icons.recent}</span><span class="nav-label">最近</span></button>`;
function calSetMonth(date,day){
  calMonth=new Date(date.getFullYear(),date.getMonth(),1);
  const max=new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
  calSelected=calOf(new Date(date.getFullYear(),date.getMonth(),Math.min(Math.max(1,Number(day)||1),max)));
}
function calFollowDate(key){
  const d=calParse(key);if(!d)return;
  calSelected=calOf(d);
  if(d.getFullYear()!==calMonth.getFullYear()||d.getMonth()!==calMonth.getMonth())calMonth=new Date(d.getFullYear(),d.getMonth(),1);
}
function calOpenItem(id){
  const x=items.find(y=>y.id===id);if(!x)return;
  if(calendarOpen){writer?.flush();commitTitle()}
  const previous=calSelected;
  if(x.date)calFollowDate(x.date);
  calendarOpen=true;sel=x.id;
  $('.app').dataset.calendarDetail='true';
  page('detail');
  if(previous!==calSelected)renderCalendar();
  void detail();
  requestAnimationFrame(()=>{if(calendarOpen&&sel===x.id)document.querySelector('.app[data-calendar-detail=true] .detail-back')?.focus({preventScroll:true})});
}
function closeCalendarDetail(navigate=true){
  if(!calendarOpen)return;
  if(chosen()){writer?.flush();commitTitle()}
  epoch++;writer?.destroy();writer=null;
  calendarOpen=false;shown=null;sel=0;
  $('.app').dataset.calendarDetail='false';
  const host=$('.detail');if(host)host.innerHTML='';
  if(navigate)page('calendar');
  renderCalendar();
  if(navigate)requestAnimationFrame(()=>document.querySelector(`[data-cal-day="${calSelected}"] .cal-num`)?.focus({preventScroll:true}));
}
function calShift(delta){
  const day=Number(calSelected.slice(8,10))||1;
  calSetMonth(new Date(calMonth.getFullYear(),calMonth.getMonth()+delta,1),day);
  if(calendarOpen)closeCalendarDetail();else renderCalendar();
}
function calTodayView(){
  const now=new Date();
  calMonth=new Date(now.getFullYear(),now.getMonth(),1);
  calSelected=calToday=localDay();
  if(calendarOpen)closeCalendarDetail();else renderCalendar();
}
function calSelectDay(key,reveal=false){
  const d=calParse(key);if(!d)return;
  if(document.activeElement?.matches?.('[data-cal-input]'))document.activeElement.blur();
  calFollowDate(key);
  if(calendarOpen)closeCalendarDetail();else renderCalendar();
  if(reveal||matchMedia('(width < 1080px)').matches){
    requestAnimationFrame(()=>$('.cal-day')?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
  }
}
function calInputLabel(){const d=calParse(calSelected);return d?`添加到 ${d.getMonth()+1}月${d.getDate()}日…`:'添加条目…'}
function calPaintKind(){
  const b=document.querySelector('[data-cal-kind]'),todo=calendarKind==='TODO';
  if(b){b.innerHTML=typeIcon(todo);b.title=b.ariaLabel=todo?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办'}
  const input=document.querySelector('[data-cal-input]');
  if(input){input.dataset.placeholder=calInputLabel();input.placeholder=canEdit()?input.dataset.placeholder:'同步后可添加…'}
}
function calToggleKind(){
  calendarKind=calendarKind==='TODO'?'笔记':'TODO';
  calPaintKind();
  document.querySelector('[data-cal-input]')?.focus({preventScroll:true});
}
function calFocusInput(){const input=document.querySelector('[data-cal-input]');if(input&&!input.disabled)input.focus({preventScroll:true})}
function calAdd(form){
  if(!canEdit()){toast(lockedHint);return}
  const input=form.querySelector('[data-cal-input]');
  const title=input?.value.trim();if(!title)return;
  const date=calSelected,note=calendarKind==='笔记';
  const x=add({t:note?'笔记':'TODO',title,date,time:'09:00'});
  persist(x);
  calendarDraft='';
  render();
  calFocusInput();
  const d=calParse(date);
  toast(`${note?'笔记':'待办'}已添加到 ${d?`${d.getMonth()+1}月${d.getDate()}日`:'这天'}`);
}
function toggleEventAck(id){
  if(!canEdit()){toast(lockedHint);return}
  const x=items.find(y=>y.id===id&&y.t==='日程');if(!x)return;
  const today=localDay(),acked=x.ackDate===today;
  x.ackDate=acked?'':today;
  changed(x);
  render();
  toast(acked?'已取消知道了':'已标记为知道了');
}
function renderCalendar(){
  const host=$('.calendar-page');if(!host)return;
  if(view!=='日历'){host.innerHTML='';return}
  const y=calMonth.getFullYear(),m=calMonth.getMonth()+1,today=localDay();
  const narrow=matchMedia('(width < 560px)').matches;
  const prefix=`${y}-${cal2(m)}-`;
  const first=new Date(y,m-1,1);
  const offset=(first.getDay()+6)%7;
  const days=new Date(y,m,0).getDate();
  const cells=Math.ceil((offset+days)/7)*7;
  const start=new Date(y,m-1,1-offset);
  const gridStart=calOf(start),gridEnd=calOf(new Date(start.getFullYear(),start.getMonth(),start.getDate()+cells-1));
  const byDate=new Map();
  const push=(key,x)=>{if(!byDate.has(key))byDate.set(key,[]);byDate.get(key).push(x)};
  for(const x of items){
    if(x.t==='日程')continue;
    const d=calParse(x.date);if(!d)continue;
    push(calOf(d),x);
  }
  for(const x of items){
    if(x.t!=='日程')continue;
    for(const key of eventOccurrences(x,gridStart,gridEnd))push(key,x);
  }
  for(const r of eventReminderEntries(gridStart,gridEnd))push(r.date,r);
  for(const list of byDate.values())list.sort((a,b)=>{
    const ta=calTime(a),tb=calTime(b);
    if(ta!==tb)return ta<tb?-1:1;
    const ad=Boolean(a.done),bd=Boolean(b.done);
    if(ad!==bd)return ad?1:-1;
    if((a.t==='提醒')!==(b.t==='提醒'))return a.t==='提醒'?1:-1;
    return (Date.parse(b.updatedAt||0)||0)-(Date.parse(a.updatedAt||0)||0);
  });
  let monthTotal=0,monthOpen=0;
  for(const [key,list] of byDate){
    if(!key.startsWith(prefix))continue;
    monthTotal+=list.length;
    for(const x of list)if(x.t==='TODO'&&!x.done)monthOpen++;
  }
  const chip=(x,key)=>{
    const title=x.title||'无标题';
    const isRemind=x.t==='提醒';
    const isEvent=x.t==='日程';
    const acked=isEvent&&x.ackDate===key;
    const mark=isRemind
      ? `<span class="cal-remind-mark" aria-hidden="true">${remindIcon}</span>`
      : isEvent
      ? `<span class="cal-event-mark" aria-hidden="true">✦</span>`
      : x.t==='TODO'
      ? `<span class="cal-prio${x.done?' is-done':''}" data-prio="${esc(effectivePriority(x))}" aria-hidden="true">${x.done?'✓':''}</span>`
      : `<span class="cal-note-mark" aria-hidden="true">${typeIcon(false)}</span>`;
    const cls=isRemind?'is-remind':isEvent?'is-event':x.t==='TODO'?'is-todo':'is-note';
    const attr=isRemind||isEvent?`data-event-open="${x.id}"`:`data-cal-open="${x.id}"`;
    const tip=isRemind?`${title} · 提前 ${x.lead} 天提醒`:`${title}${x.repeat?` · ${repeatSummary(x.repeat)}`:''}`;
    const rel=isRemind?`<span class="cal-rel">${esc(relativeEventLead(x.lead))}</span>`:'';
    return `<button type="button" class="cal-chip ${cls}${x.done||acked?' is-done':''}" ${attr} data-cal-day="${key}" title="${esc(tip)}">${mark}${rel}<span class="cal-chip-title">${esc(title)}</span></button>`;
  };
  const cell=d=>{
    const key=calOf(d),inMonth=d.getMonth()===m-1;
    const list=byDate.get(key)||[];
    const anno=calAnno(key);
    const lunar=lunarDate(key);
    const term=anno?anno.term&&!(anno.info.rest&&anno.name===anno.term)?anno.term:'':'';
    const parts=[];
    if(anno){
      if(anno.info.rest&&anno.start)parts.push(`<span class="cal-ann-holiday">${esc(anno.name)}</span>`);
      if(anno.info.work)parts.push('<span class="cal-ann-work">调休</span>');
      if(term)parts.push(`<span class="cal-ann-term">${esc(term)}</span>`);
    }
    if(!parts.length&&lunar)parts.push(`<span class="cal-ann-lunar">${esc(lunar.short)}</span>`);
    const shown=list.slice(0,3),more=list.length-shown.length;
    const footnote=[parts.join('<span class="cal-ann-sep">·</span>'),more?`<span class="cal-ann-more">+${more}</span>`:''].filter(Boolean).join('<span class="cal-ann-sep">·</span>');
    const showAnn=Boolean(footnote&&!narrow);
    const overdue=key<today&&list.some(x=>x.t==='TODO'&&!x.done);
    const label=`${d.getMonth()+1}月${d.getDate()}日${list.length?`，${list.length} 项安排`:''}`;
    const cls=['cal-cell',inMonth?'':'is-outside',key===today?'is-today':'',key===calSelected?'is-selected':'',anno?.info.rest?'is-holiday':'',anno?.info.work?'is-workday':''].filter(Boolean).join(' ');
    const badge=anno?(anno.info.rest?'<span class="cal-badge is-rest" title="放假">休</span>':anno.info.work?'<span class="cal-badge is-work" title="调休上班">班</span>':''):'';
    return `<div class="${cls}" data-cal-day="${key}" role="gridcell" aria-selected="${key===calSelected}"><div class="cal-cell-top"><button type="button" class="cal-num" data-cal-day="${key}" aria-label="${esc(label)}">${d.getDate()}</button>${overdue?'<span class="cal-overdue-dot" title="有逾期未完成的待办"></span>':''}${badge}</div><div class="cal-chips">${shown.map(x=>chip(x,key)).join('')}</div>${showAnn?`<div class="cal-ann">${footnote}</div>`:''}<button type="button" class="cal-add-day" data-cal-add-day="${key}" aria-label="在 ${d.getMonth()+1}月${d.getDate()}日 添加条目" title="在这天添加条目">+</button></div>`;
  };
  let grid='';
  for(let i=0;i<cells;i++)grid+=cell(new Date(start.getFullYear(),start.getMonth(),start.getDate()+i));
  const selDate=calParse(calSelected)||new Date(y,m-1,1);
  const dayItems=byDate.get(calSelected)||[];
  const isToday=calSelected===today;
  const dayLabel=`${selDate.getMonth()+1}月${selDate.getDate()}日`;
  const dayAnno=calAnno(calSelected);
  let annLine='';
  if(dayAnno){
    const bits=[];
    if(dayAnno.info.rest){
      const span=dayAnno.span,range=span?(span.start===span.end?calMD(span.start):`${calMD(span.start)}–${calMD(span.end)}`):'';
      bits.push(`<span class="cal-ann-holiday">${esc(dayAnno.name)}</span>`);
      if(span)bits.push(`<span class="cal-ann-range">放假 ${span.days} 天（${range}）</span>`);
    }
    if(dayAnno.info.work)bits.push(`<span class="cal-ann-work">${esc(dayAnno.name)}调休上班</span>`);
    const term=dayAnno.term&&!(dayAnno.info.rest&&dayAnno.name===dayAnno.term)?dayAnno.term:'';
    if(term)bits.push(`<span class="cal-ann-term">${esc(term)}</span>`);
    if(bits.length)annLine=`<div class="cal-ann-line">${bits.join('<span class="cal-ann-sep">·</span>')}</div>`;
  }
  const dayLunar=lunarDate(calSelected);
  const editable=canEdit();
  const placeholder=editable?`添加到 ${dayLabel}…`:'同步后可添加…';
  const row=x=>{
    if(x.t==='提醒'){
      const title=x.title||'无标题';
      return `<div class="cal-row is-remind"><span class="cal-row-time">${esc(x.time)}</span><span class="cal-row-event" aria-hidden="true">${remindIcon}</span><button type="button" class="cal-row-entry" data-event-open="${x.id}" title="${esc(title)} · 提前 ${x.lead} 天提醒 · ${esc(calMD(x.occurrence))}"><b><span class="cal-rel">${esc(relativeEventLead(x.lead))}</span>${esc(title)}</b></button></div>`;
    }
    if(x.t==='日程'){
      const bits=[x.lunar?lunarLabel(x.lunar):'',x.repeat?repeatSummary(x.repeat):''].filter(Boolean).join(' · ');
      const acked=x.ackDate===calSelected;
      const ackBtn=isToday?`<button type="button" class="cal-ack" data-event-ack="${x.id}" aria-pressed="${acked}" aria-label="${acked?'取消知道了':'标记为知道了'}" title="${acked?'已知道，点击取消':'知道了'}" ${editable?'':'disabled'}>${acked?'已知道':'知道了'}</button>`:'';
      return `<div class="cal-row is-event${acked?' is-ack':''}"><span class="cal-row-time">${esc(calTime(x))}</span><span class="cal-row-event" aria-hidden="true">✦</span><button type="button" class="cal-row-entry" data-event-open="${x.id}"><b>${esc(x.title||'无标题')}</b>${bits?`<small>${esc(bits)}</small>`:''}</button>${ackBtn}</div>`;
    }
    const prio=effectivePriority(x);
    const box=x.t==='TODO'
      ? `<input type="checkbox" data-check="${x.id}" aria-label="${x.done?'重新打开':'完成'}待办${prio?'，'+prio+'优先级':''}" title="${prio?esc(prio)+'优先级':'切换完成状态'}" ${x.done?'checked':''}${prio?` data-prio="${esc(prio)}"`:''}>`
      : `<span class="cal-row-note" aria-hidden="true">${typeIcon(false)}</span>`;
    const repeatBadge=x.t==='TODO'&&x.repeat?`<span class="row-repeat" role="img" aria-label="${esc('重复：'+repeatSummary(x.repeat))}" title="${esc(repeatSummary(x.repeat))}">${repeatIcon()}</span>`:'';const meta=[x.g?`<span class="tagpill">${esc(x.g)}</span>`:'',dueBadge(x),repeatBadge].filter(Boolean).join('');const timeMark=x.t==='TODO'?`<button type="button" class="cal-row-time" data-repeat="${x.id}" aria-label="设置时间和重复" title="${x.repeat?esc(repeatSummary(x.repeat)):'设置时间和重复'}">${esc(calTime(x))}</button>`:`<span class="cal-row-time">${esc(calTime(x))}</span>`;return `<div class="cal-row${x.done?' is-done':''}">${timeMark}${box}<button type="button" class="cal-row-entry" data-cal-open="${x.id}"><b>${esc(x.title||'无标题')}</b>${meta?`<small>${meta}</small>`:''}</button></div>`;
  };
  const meta=monthTotal?`${monthTotal} 项安排${monthOpen?` · ${monthOpen} 项待办未完成`:''}`:'本月还没有安排';
  host.innerHTML=`<div class="cal-main"><header class="cal-head"><div class="cal-head-main"><button type="button" class="nav-toggle" data-navtoggle aria-controls="navigation-pane" aria-expanded="true" aria-label="展开侧边栏" title="展开侧边栏">${navToggleIcon}</button><div class="cal-head-text"><h1 class="cal-title">${y}年${m}月</h1><p class="cal-meta">${meta}</p></div></div><div class="cal-head-tools"><button type="button" class="cal-events-btn" data-cal-events aria-label="日程列表" title="日程列表">日程</button><div class="cal-nav"><button type="button" data-cal-shift="-1" aria-label="上个月" title="上个月">‹</button><button type="button" data-cal-today>今天</button><button type="button" data-cal-shift="1" aria-label="下个月" title="下个月">›</button></div></div></header><div class="cal-sheet"><div class="cal-weekdays" aria-hidden="true">${calWeekdays.map(d=>`<span>${d}</span>`).join('')}</div><div class="cal-grid" role="grid" aria-label="${y}年${m}月">${grid}</div></div></div><aside class="cal-day" aria-label="${esc(dayLabel)}的安排"><div class="cal-day-head"><h2>${dayLabel}</h2><p class="cal-day-meta"><span>${weekCN[selDate.getDay()]}</span>${isToday?'<span class="cal-today-tag">今天</span>':''}${dayLunar?`<span class="cal-lunar">${esc(dayLunar.full)}</span>`:''}<span class="cal-day-count">${dayItems.length} 项</span></p></div>${annLine}<form class="cal-add" data-cal-form><button type="button" class="cal-kind" data-cal-kind aria-label="${calendarKind==='TODO'?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办'}" title="${calendarKind==='TODO'?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办'}">${typeIcon(calendarKind==='TODO')}</button><input data-cal-input data-placeholder="${esc(placeholder)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" value="${esc(calendarDraft)}" autocomplete="off" ${editable?'':'disabled'}><button type="submit" class="cal-send" data-cal-send aria-label="添加条目" title="添加条目" ${editable?'':'disabled'}>↑</button></form><div class="cal-day-list">${dayItems.length?dayItems.map(row).join(''):`<div class="cal-empty"><strong>这天还没有安排</strong><span>在上面添加待办或笔记，日期会设为 ${esc(dayLabel)}；日程从右上角「日程」添加。</span></div>`}</div></aside>`;
  if(!editable)for(const el of host.querySelectorAll('[data-cal-kind]'))el.disabled=true;
  updateNavToggle();
  savePlace();
}

// 日程：生日、纪念日和重复安排统一成一种记录，不进入待办/笔记列表。
let eventsDialog=null,eventDraft=null,eventEditingId=0,eventsHidePast=false;
try{eventsHidePast=localStorage.getItem('jot.ui.eventsHidePast')==='true'}catch{}
const evMD=key=>{const p=String(key||'').split('-');return p.length===3?`${+p[1]}月${+p[2]}日`:'—'};
const evNext=x=>nextEventOccurrence(x,localDay());
function evRule(x){
  return [
    x.calendar==='lunar'&&x.lunar?lunarLabel(x.lunar):'公历',
    x.repeat?repeatSummary(x.repeat):'不重复',
    reminderSummary(eventReminders(x),eventRemindTimes(x))
  ].join(' · ');
}
function eventDraftFrom(x){
  return {id:x.id,t:'日程',title:x.title,body:x.body,date:x.date,time:eventTime(x),calendar:x.calendar==='lunar'?'lunar':'solar',lunar:x.lunar?{...x.lunar}:null,repeat:x.repeat?{...x.repeat}:null,remind:eventReminders(x),remindTimes:eventRemindTimes(x)};
}
function newEventDraft(){
  return {id:0,t:'日程',title:'',body:'',date:calParse(calSelected)?calSelected:localDay(),time:EVENT_DEFAULT_TIME,calendar:'solar',lunar:null,repeat:null,remind:[0],remindTimes:{}};
}
// 全局「今天 / 明天」日程条：桌面直接平铺，窄屏收起，点开下拉面板。
let eventBarOpen=false;
const EVENT_BAR_DISMISS_KEY='jot.ui.eventBarDismissed.v1';
let eventBarDismissed='';
let eventBarSignature='';
try{eventBarDismissed=localStorage.getItem(EVENT_BAR_DISMISS_KEY)||''}catch{}
const eventBarMinutes=hm=>{const [h,m]=String(hm).split(':').map(Number);return (h||0)*60+(m||0)};
const relativeEventLead=lead=>lead<=0?'今天':lead===1?'明天':`${lead}天后`;
function eventBarStateSignature(today,tomorrow,todayRows,tomorrowRows){
  const rows=list=>list.map(r=>[r.id,r.title,r.time,r.kind,r.lead||0,r.occurrence||'']);
  return JSON.stringify([today,tomorrow,rows(todayRows),rows(tomorrowRows)]);
}
function eventReminderEntries(startKey,endKey){
  const out=[];
  for(const x of items){
    if(x.t!=='日程')continue;
    const leads=eventReminders(x).filter(n=>n>0);
    if(!leads.length)continue;
    const maxLead=Math.max(...leads);
    for(const occurrence of eventOccurrences(x,startKey,addDays(endKey,maxLead))){
      for(const lead of leads){
        const day=addDays(occurrence,-lead);
        if(day<startKey||day>endKey)continue;
        out.push({t:'提醒',id:x.id,title:x.title||'无标题',date:day,time:eventReminderTime(x,lead),lead,occurrence});
      }
    }
  }
  return out;
}
function eventBarData(){
  const today=localDay(),tomorrow=addDays(today,1);
  const todayRows=[],tomorrowRows=[];
  const add=(row,key)=>{if(key===today)todayRows.push(row);else if(key===tomorrow)tomorrowRows.push(row)};
  const reminderKeys=new Set(eventReminderEntries(today,tomorrow).map(r=>`${r.id}@${r.occurrence}`));
  for(const x of items){
    if(x.t!=='日程')continue;
    for(const key of eventOccurrences(x,today,tomorrow)){
      // 同一发生日的提前提醒已经在这两天窗口里时，只显示提醒，避免和正式日程重复。
      if(reminderKeys.has(`${x.id}@${key}`))continue;
      add({id:x.id,title:x.title||'无标题',time:eventTime(x),kind:'event'},key);
    }
  }
  for(const r of eventReminderEntries(today,tomorrow))add({id:r.id,title:r.title,time:r.time,kind:'remind',lead:r.lead,occurrence:r.occurrence},r.date);
  const order=(a,b)=>a.time.localeCompare(b.time)||(a.kind===b.kind?0:a.kind==='event'?-1:1)||a.title.localeCompare(b.title,'zh');
  todayRows.sort(order);tomorrowRows.sort(order);
  return {today,tomorrow,todayRows,tomorrowRows};
}
const eventBarPast=(dayKey,time,nowDay,nowMinutes)=>dayKey===nowDay&&eventBarMinutes(time)<nowMinutes;
function eventBarChip(row,dayKey,nowDay,nowMinutes){
  const past=eventBarPast(dayKey,row.time,nowDay,nowMinutes);
  const remind=row.kind==='remind';
  const mark=remind?`<span class="event-bar-remind-mark" aria-hidden="true">${remindIcon}</span>`:'';
  const rel=remind?`<span class="event-bar-rel">${esc(relativeEventLead(row.lead))}</span>`:'';
  return `<button type="button" class="event-bar-chip${past?' past':''}${remind?' remind':''}" data-event-open="${row.id}" data-event-day="${esc(dayKey)}" data-event-time="${esc(row.time)}" title="${esc(row.title)} · ${remind?`提前 ${row.lead} 天提醒 · `:''}${esc(row.time)}">${mark}<span class="t">${esc(row.time)}</span>${rel}<span class="title">${esc(row.title)}</span></button>`;
}
function eventBarPanelRow(row,dayKey,nowDay,nowMinutes){
  const past=eventBarPast(dayKey,row.time,nowDay,nowMinutes);
  const remind=row.kind==='remind';
  const mark=remind?`<span class="event-bar-remind-mark" aria-hidden="true">${remindIcon}</span>`:'';
  const rel=remind?`<span class="event-bar-rel">${esc(relativeEventLead(row.lead))}</span>`:'';
  return `<button type="button" class="event-bar-panel-row${past?' past':''}${remind?' remind':''}" data-event-open="${row.id}" data-event-day="${esc(dayKey)}" data-event-time="${esc(row.time)}" title="${esc(row.title)} · ${remind?`提前 ${row.lead} 天提醒 · `:''}${esc(row.time)}">${mark}<span class="t">${esc(row.time)}</span>${rel}<span class="title">${esc(row.title)}</span></button>`;
}
function eventBarGroup(label,dayKey,rows,nowDay,nowMinutes){
  if(!rows.length)return '';
  const chips=rows.slice(0,2).map(row=>eventBarChip(row,dayKey,nowDay,nowMinutes)).join('');
  const more=rows.length>2?`<button type="button" class="event-bar-chip more" data-event-all title="查看全部日程">+${rows.length-2}</button>`:'';
  return `<div class="event-bar-group"><span class="event-bar-day${dayKey===nowDay?'':' tomorrow'}">${esc(label)}<span class="n">${rows.length}</span></span>${chips}${more}</div>`;
}
function eventBarPanelDay(label,dayKey,rows,nowDay,nowMinutes){
  if(!rows.length)return '';
  return `<div class="event-bar-panel-day"><div class="day-head"><span class="pill${dayKey===nowDay?'':' tomorrow'}">${esc(label)}</span><span class="n">${rows.length} 项</span></div>${rows.map(row=>eventBarPanelRow(row,dayKey,nowDay,nowMinutes)).join('')}</div>`;
}
function updateEventBarPast(){
  const now=new Date(),nowDay=localDay(),nowMinutes=now.getHours()*60+now.getMinutes();
  let hasUpcomingToday=false;
  for(const el of document.querySelectorAll('#event-bar [data-event-open][data-event-day]')){
    const past=eventBarPast(el.dataset.eventDay,el.dataset.eventTime,nowDay,nowMinutes);
    el.classList.toggle('past',past);
    if(el.dataset.eventDay===nowDay&&!past)hasUpcomingToday=true;
  }
  const bar=document.getElementById('event-bar');
  if(bar)bar.classList.toggle('has-today',hasUpcomingToday);
}
function renderEventBar(){
  const bar=document.getElementById('event-bar');if(!bar)return;
  const {today,tomorrow,todayRows,tomorrowRows}=eventBarData();
  if(!todayRows.length&&!tomorrowRows.length){bar.hidden=true;bar.classList.remove('has-today');eventBarOpen=false;return}
  const signature=eventBarStateSignature(today,tomorrow,todayRows,tomorrowRows);
  eventBarSignature=signature;
  if(eventBarDismissed){
    if(eventBarDismissed===signature){bar.hidden=true;bar.classList.remove('has-today');eventBarOpen=false;return}
    eventBarDismissed='';
    try{localStorage.removeItem(EVENT_BAR_DISMISS_KEY)}catch{}
  }
  const now=new Date(),nowMinutes=now.getHours()*60+now.getMinutes();
  const labelToday='今天',labelTomorrow='明天';
  bar.hidden=false;
  bar.classList.toggle('has-today',todayRows.some(row=>!eventBarPast(today,row.time,today,nowMinutes)));
  const groups=[eventBarGroup(labelToday,today,todayRows,today,nowMinutes),eventBarGroup(labelTomorrow,tomorrow,tomorrowRows,today,nowMinutes)].filter(Boolean).join('<span class="event-bar-sep"></span>');
  const groupsEl=document.getElementById('event-bar-groups');if(groupsEl)groupsEl.innerHTML=groups;
  const counts=document.getElementById('event-bar-counts');
  if(counts)counts.innerHTML=`<span class="event-bar-count">今天 <b>${todayRows.length}</b></span><span class="event-bar-count tomorrow">明天 <b>${tomorrowRows.length}</b></span>`;
  const panel=document.getElementById('event-bar-panel');
  if(panel){
    panel.innerHTML=[eventBarPanelDay(labelToday,today,todayRows,today,nowMinutes),eventBarPanelDay(labelTomorrow,tomorrow,tomorrowRows,today,nowMinutes)].filter(Boolean).join('')+`<div class="event-bar-panel-foot"><button type="button" data-event-all>全部日程 ›</button></div>`;
    panel.hidden=!eventBarOpen;
  }
  const toggle=document.getElementById('event-bar-toggle');
  if(toggle)toggle.setAttribute('aria-expanded',String(eventBarOpen));
  bar.classList.toggle('open',eventBarOpen);
}
const eventBarEl=document.getElementById('event-bar');
eventBarEl?.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='event-bar-close'){
    if(eventBarSignature){
      eventBarDismissed=eventBarSignature;
      try{localStorage.setItem(EVENT_BAR_DISMISS_KEY,eventBarSignature)}catch{}
    }
    eventBarOpen=false;
    renderEventBar();
    return;
  }
  if(b.id==='event-bar-toggle'){eventBarOpen=!eventBarOpen;renderEventBar();return}
  if('eventAll' in b.dataset){eventBarOpen=false;renderEventBar();openEventsDialog();return}
  if(b.dataset.eventOpen){const id=Number(b.dataset.eventOpen);if(!id)return;eventBarOpen=false;renderEventBar();openEventsDialog(id)}
});
document.addEventListener('pointerdown',e=>{
  if(!eventBarOpen||e.target.closest?.('#event-bar'))return;
  eventBarOpen=false;renderEventBar();
},true);
function ensureEventsDialog(){
  if(eventsDialog)return eventsDialog;
  const dlg=document.createElement('dialog');
  dlg.className='events-dialog';
  dlg.innerHTML='<div class="ev-head"><div class="ev-head-main"><p class="ev-eyebrow">日程</p><h2 data-ev-title>日程</h2><p class="ev-sub" data-ev-sub></p></div><button type="button" class="ev-close" data-ev-close aria-label="关闭日程">×</button></div><div class="ev-toolbar" data-ev-toolbar hidden></div><div class="ev-body" data-ev-body></div>';
  document.body.append(dlg);
  dlg.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if('evClose' in b.dataset){dlg.close();return}
    if('evBack' in b.dataset){renderEventsList();return}
    if('evNew' in b.dataset){showEventForm(null);return}
    if('evPast' in b.dataset){eventsHidePast=!eventsHidePast;try{localStorage.setItem('jot.ui.eventsHidePast',String(eventsHidePast))}catch{}renderEventsList();dlg.querySelector('[data-ev-past]')?.focus();return}
    if('evEdit' in b.dataset){const x=items.find(v=>v.id===Number(b.dataset.evEdit)&&v.t==='日程');if(x)showEventForm(x);return}
    if('evDelete' in b.dataset){void deleteEvent(Number(b.dataset.evDelete));return}
  });
  dlg.addEventListener('change',e=>{
    const field=e.target;
    if(field.matches('[data-ev-field="calendar"]')){
      readEventForm();
      if(eventDraft.calendar==='lunar'){
        if(!eventDraft.lunar){const l=solarLunar(eventDraft.date);if(l)eventDraft.lunar={month:l.month,day:l.day,leap:l.leap,year:l.year}}
        if(eventDraft.repeat&&eventDraft.repeat.freq!=='YEARLY')eventDraft.repeat={...eventDraft.repeat,freq:'YEARLY'};
      }
      renderEventForm(false);
    }else if(field.matches('[data-ev-field="time"]')){
      const old=eventDraft?.time,next=field.value||EVENT_DEFAULT_TIME;
      for(const input of dlg.querySelectorAll('[data-ev-lead-time]'))if(input.value===old)input.value=next;
      readEventForm();
    }else if(field.matches('[data-ev-lead]')){
      const time=dlg.querySelector(`[data-ev-lead-time="${field.dataset.evLead}"]`);
      if(time)time.disabled=!field.checked||!canEdit();
      readEventForm();
    }
  });
  dlg.addEventListener('submit',e=>{
    if(!e.target.matches('[data-ev-form]'))return;
    e.preventDefault();saveEvent();
  });
  dlg.onclose=()=>{eventsDialog=null;eventDraft=null;eventEditingId=0;dlg.remove()};
  eventsDialog=dlg;
  return dlg;
}
function openEventsDialog(id=0){
  const dlg=ensureEventsDialog();
  if(!dlg.open)dlg.showModal();
  if(id){const x=items.find(v=>v.id===id&&v.t==='日程');if(x){showEventForm(x);return}}
  renderEventsList();
}
function renderEventsList(){
  const dlg=ensureEventsDialog(),body=dlg.querySelector('[data-ev-body]'),toolbar=dlg.querySelector('[data-ev-toolbar]');
  dlg.querySelector('[data-ev-title]').textContent='所有日程';
  dlg.querySelector('[data-ev-sub]').textContent='生日、纪念日和重复安排都放在这里';
  const today=localDay();
  const all=items.filter(x=>x.t==='日程').sort((a,b)=>{
    const na=evNext(a)||a.date||'9999-99-99',nb=evNext(b)||b.date||'9999-99-99';
    return na.localeCompare(nb)||String(a.title||'').localeCompare(String(b.title||''),'zh');
  });
  const rows=eventsHidePast?all.filter(x=>(evNext(x)||x.date||'')>=today):all;
  toolbar.hidden=false;
  toolbar.innerHTML=`<button type="button" class="ev-primary" data-ev-new ${canEdit()?'':'disabled'}>＋ 新建日程</button><button type="button" class="ev-past-toggle" data-ev-past aria-pressed="${eventsHidePast}">${eventsHidePast?'显示历史日程':'隐藏历史日程'}</button><button type="button" data-ev-close>关闭</button>`;
  body.innerHTML=rows.length?`<div class="ev-list">${rows.map(x=>{
    const next=evNext(x),when=next||x.date||'',past=Boolean(when)&&when<today;
    return `<button type="button" class="ev-row${past?' is-past':''}" data-ev-edit="${x.id}"><span class="ev-when"><b>${next?evMD(next):evMD(x.date)}</b><small>${next?`下次${next.slice(0,4)!==today.slice(0,4)?` ${next.slice(0,4)}`:''}`:'日期'}</small></span><span class="ev-main"><b>${esc(x.title||'无标题')}</b><small>${esc(evRule(x))}</small><small class="ev-when-sub">${esc(eventTime(x))}${x.calendar==='lunar'&&x.lunar?` · ${esc(lunarLabel(x.lunar))}`:''}</small></span><span class="ev-chev" aria-hidden="true">›</span></button>`;
  }).join('')}</div>`:`<div class="ev-empty"><strong>${all.length?'没有需要显示的日程':'还没有日程'}</strong><span>${all.length?'今天之前的日程已隐藏，点击「显示历史日程」查看。':'生日、纪念日和重复安排都可以记在这里。'}</span></div>`;
}
function renderEventForm(focusTitle=true){
  const dlg=ensureEventsDialog(),body=dlg.querySelector('[data-ev-body]');
  dlg.querySelector('[data-ev-toolbar]').hidden=true;
  const editing=Boolean(eventEditingId),d=eventDraft;
  dlg.querySelector('[data-ev-title]').textContent=editing?'编辑日程':'新建日程';
  dlg.querySelector('[data-ev-sub]').textContent='日期、农历、重复和提醒';
  const l=d.calendar==='lunar'?(d.lunar||{month:1,day:1,leap:false}):null;
  const monthOptions=Array.from({length:12},(_,i)=>i+1).map(m=>`<option value="${m}" ${l&&l.month===m?'selected':''}>${['正','二','三','四','五','六','七','八','九','十','冬','腊'][m-1]}月</option>`).join('');
  const dayOptions=Array.from({length:30},(_,i)=>i+1).map(n=>`<option value="${n}" ${l&&l.day===n?'selected':''}>${n}</option>`).join('');
  const lunar=d.calendar==='lunar';
  const disabled=canEdit()?'':' disabled';
  const leadBoxes=[1,3,7].map(n=>{
    const on=d.remind.includes(n);
    return `<div class="ev-remind-row"><label class="ev-check"><input type="checkbox" data-ev-lead="${n}" ${on?'checked':''} ${disabled}>提前 ${n} 天</label><input type="time" data-ev-lead-time="${n}" aria-label="提前 ${n} 天提醒时间" value="${esc(eventReminderTime(d,n))}" ${on&&canEdit()?'':'disabled'}></div>`;
  }).join('');
  body.innerHTML=`<form class="ev-form" data-ev-form><div class="ev-field"><label for="ev-title">标题</label><input id="ev-title" data-ev-field="title" placeholder="例如：妈妈生日、结婚纪念日" value="${esc(d.title||'')}" autocomplete="off" ${disabled}></div><div class="ev-grid"><label class="ev-field"><span>日历</span><select data-ev-field="calendar" ${disabled}><option value="solar" ${lunar?'':'selected'}>公历</option><option value="lunar" ${lunar?'selected':''}>农历</option></select></label><div class="ev-field"><span>日期</span>${lunar?`<span class="ev-lunar-date"><select data-ev-field="lunarMonth" aria-label="农历月" ${disabled}>${monthOptions}</select><select data-ev-field="lunarDay" aria-label="农历日" ${disabled}>${dayOptions}</select><label class="ev-check ev-leap"><input type="checkbox" data-ev-field="lunarLeap" ${l&&l.leap?'checked':''} ${disabled}>闰月</label></span>`:`<input type="date" data-ev-field="date" aria-label="日期" value="${esc(d.date||'')}" ${disabled}>`}</div></div><div class="ev-grid"><div class="ev-field"><span>时间</span><input type="time" data-ev-field="time" aria-label="时间" value="${esc(d.time||EVENT_DEFAULT_TIME)}" ${disabled}></div><div class="ev-field"><span>提醒</span><div class="ev-reminds"><span class="ev-check ev-check-fixed" title="当天一定会提醒"><input type="checkbox" checked disabled aria-label="当天提醒（必选）">当天</span>${leadBoxes}</div></div></div><div class="ev-grid"><label class="ev-field"><span>重复</span><select data-ev-field="repeatFreq" ${disabled}><option value="" ${d.repeat?'':'selected'}>不重复</option><option value="DAILY" ${d.repeat?.freq==='DAILY'?'selected':''} ${lunar?'disabled':''}>每天</option><option value="WEEKLY" ${d.repeat?.freq==='WEEKLY'?'selected':''} ${lunar?'disabled':''}>每周</option><option value="MONTHLY" ${d.repeat?.freq==='MONTHLY'?'selected':''} ${lunar?'disabled':''}>每月</option><option value="YEARLY" ${d.repeat?.freq==='YEARLY'?'selected':''}>每年</option></select></label><label class="ev-field"><span>间隔</span><input type="number" min="1" max="365" data-ev-field="repeatInterval" value="${d.repeat?.interval||1}" ${disabled}></label><label class="ev-field"><span>结束</span><input type="date" data-ev-field="repeatUntil" value="${esc(d.repeat?.until||'')}" ${disabled}></label></div>${lunar?'<p class="ev-hint">农历日程按农历日期每年重复，闰月按所选闰月，没有闰月的年份按普通月。</p>':''}<div class="ev-field"><label for="ev-body">备注</label><textarea id="ev-body" data-ev-field="body" placeholder="补充说明、礼物想法…" spellcheck="false" ${disabled}>${esc(d.body||'')}</textarea></div><footer class="ev-form-foot"><button type="button" data-ev-back>返回列表</button>${editing?`<button type="button" class="ev-danger" data-ev-delete="${d.id}" ${canEdit()?'':'disabled'}>删除</button>`:''}<span></span><button type="button" data-ev-close>取消</button><button type="submit" class="ev-primary" ${canEdit()?'':'disabled'}>保存</button></footer></form>`;
  if(focusTitle){const title=body.querySelector('[data-ev-field="title"]');if(title)title.focus()}
}
function readEventForm(){
  const f=eventsDialog?.querySelector('[data-ev-form]');if(!f||!eventDraft)return;
  const value=name=>f.querySelector(`[data-ev-field="${name}"]`)?.value||'';
  eventDraft.title=value('title');eventDraft.body=value('body');
  eventDraft.calendar=value('calendar')==='lunar'?'lunar':'solar';
  eventDraft.time=value('time')||EVENT_DEFAULT_TIME;
  if(eventDraft.calendar==='solar')eventDraft.date=value('date')||eventDraft.date;
  else if(f.querySelector('[data-ev-field="lunarMonth"]')){const month=Number(value('lunarMonth'))||1,day=Number(value('lunarDay'))||1;eventDraft.lunar={month,day,leap:Boolean(f.querySelector('[data-ev-field="lunarLeap"]')?.checked),year:eventDraft.lunar?.year}}
  const freq=value('repeatFreq');
  eventDraft.repeat=freq?{freq,interval:Math.max(1,Math.min(365,Number(value('repeatInterval'))||1)),until:value('repeatUntil')}:null;
  const remind=[0],remindTimes={};
  for(const el of f.querySelectorAll('[data-ev-lead]')){
    if(!el.checked)continue;
    const lead=Number(el.dataset.evLead);remind.push(lead);
    const t=f.querySelector(`[data-ev-lead-time="${lead}"]`)?.value||'';
    if(t&&t!==eventDraft.time)remindTimes[lead]=t;
  }
  eventDraft.remind=eventReminders({remind});
  eventDraft.remindTimes=eventRemindTimes({remind:eventDraft.remind,remindTimes});
}
function showEventForm(x){
  eventEditingId=x?.id||0;eventDraft=x?eventDraftFrom(x):newEventDraft();
  if(eventDraft.calendar==='lunar'&&!eventDraft.lunar){const l=solarLunar(eventDraft.date);if(l)eventDraft.lunar={month:l.month,day:l.day,leap:l.leap,year:l.year}}
  renderEventForm();
}
function nextLunarDate(lunar){
  const today=localDay(),anchor=solarLunar(today);if(!anchor||!lunar)return null;
  let fallback='';
  for(let year=anchor.year;year<=anchor.year+4;year++){
    const key=lunarToSolar(year,lunar.month,lunar.day,lunar.leap);
    if(!key)continue;
    if(!fallback)fallback=key;
    if(key>=today)return {key,year};
  }
  return fallback?{key:fallback,year:solarLunar(fallback)?.year||anchor.year}:null;
}
function saveEvent(){
  readEventForm();const d=eventDraft;
  const title=(d.title||'').trim();if(!title){toast('请填写标题');return}
  let date=d.date,lunar=null,calendar='solar';
  if(d.calendar==='lunar'){
    const l=d.lunar;if(!l){toast('请选择农历日期');return}
    const hit=nextLunarDate(l);if(!hit){toast('这个农历日期无效');return}
    date=hit.key;lunar={...l,year:hit.year};calendar='lunar';
  }else if(!parseDate(date)){toast('请选择日期');return}
  if(d.repeat&&d.repeat.until&&d.repeat.until<date){toast('结束日期早于开始日期');return}
  const repeat=d.repeat?{freq:calendar==='lunar'?'YEARLY':d.repeat.freq,interval:Math.max(1,Math.min(365,d.repeat.interval||1)),until:d.repeat.until||''}:null;
  const time=d.time;
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)){toast('请选择时间');return}
  const remind=eventReminders({remind:d.remind});
  const remindTimes=eventRemindTimes({remind,remindTimes:d.remindTimes});
  if(eventEditingId){
    const x=items.find(v=>v.id===eventEditingId);
    if(!x){toast('日程已不存在');eventsDialog?.close();return}
    Object.assign(x,{title,body:d.body,date,time,calendar,lunar,repeat,remind,remindTimes});
    delete x.allDay;
    changed(x);toast('日程已保存');
  }else{
    const x=add({t:'日程',title,body:d.body||'',date,time,calendar,lunar,repeat,remind,remindTimes,g:'',p:'',done:false,doneAt:'',next:false,no:0});
    persist(x);toast('日程已创建');
  }
  eventsDialog?.close();render();
}
async function deleteEvent(id){
  const x=items.find(v=>v.id===id);if(!x)return;
  if(!confirm(`删除日程「${x.title||'无标题'}」？\n${served?'将在回收站保留 30 天。':'将从当前浏览器移除。'}`))return;
  try{
    if(served){
      await api.removeItem(x.id);
      if(trashState==='ready'&&!trash.some(t=>t.id===x.id)){trash.unshift({...x,deletedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+30*864e5).toISOString()});updateTrashBadge()}
    }else{
      items.splice(items.indexOf(x),1);persist([]);
    }
    eventsDialog?.close();render();toast('已删除日程');
  }catch(error){toast(error.message||'删除失败，请重试')}
}

// 重复待办：一条记录维护下一次日期，完成后推进；不生成未来的多条记录。
let repeatDialog=null,repeatTarget=0;
function ensureRepeatDialog(){
  if(repeatDialog)return repeatDialog;
  const dlg=document.createElement('dialog');
  dlg.className='repeat-dialog';
  dlg.innerHTML='<form data-rp-form><div class="rp-head"><h2>重复与时间</h2><button type="button" class="ev-close" data-rp-close aria-label="关闭">×</button></div><div class="rp-body"><div class="rp-grid"><label class="ev-field"><span>日期</span><input type="date" data-rp-date></label><label class="ev-field"><span>时间</span><input type="time" data-rp-time></label></div><label class="ev-field"><span>重复</span><select data-rp-freq><option value="">不重复</option><option value="DAILY">每天</option><option value="WEEKLY">每周</option><option value="MONTHLY">每月</option><option value="YEARLY">每年</option></select></label><label class="ev-field"><span>间隔</span><input type="number" min="1" max="365" data-rp-interval value="1"></label><label class="ev-field"><span>结束日期（可空）</span><input type="date" data-rp-until></label><p class="ev-hint">完成后会推进到下一次，超过结束日期后自动停止；日期和时间也可以在这里一起改。</p></div><div class="rp-foot"><button type="button" data-rp-remove>清除重复</button><button type="button" data-rp-clear-time title="清除日期、时间和重复">清除时间</button><span></span><button type="button" data-rp-close>取消</button><button type="submit" class="ev-primary">保存</button></div></form>';
  document.body.append(dlg);
  dlg.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if('rpClose' in b.dataset){dlg.close();return}
    if('rpRemove' in b.dataset){removeRepeat();return}
    if('rpClearTime' in b.dataset){removeWhen();return}
  });
  dlg.addEventListener('submit',e=>{if(!e.target.matches('[data-rp-form]'))return;e.preventDefault();saveRepeat()});
  dlg.onclose=()=>{repeatDialog=null;repeatTarget=0;dlg.remove()};
  repeatDialog=dlg;
  return dlg;
}
function openRepeatDialog(x){
  if(!x)return;
  repeatTarget=x.id;
  const dlg=ensureRepeatDialog(),r=x.repeat||{freq:'',interval:1,until:''};
  dlg.querySelector('[data-rp-date]').value=x.date||'';
  dlg.querySelector('[data-rp-time]').value=x.time||'09:00';
  dlg.querySelector('[data-rp-freq]').value=r.freq||'';
  dlg.querySelector('[data-rp-interval]').value=r.interval||1;
  dlg.querySelector('[data-rp-until]').value=r.until||'';
  if(!dlg.open)dlg.showModal();
}
function saveRepeat(){
  const x=items.find(v=>v.id===repeatTarget);if(!x||!repeatDialog)return;
  const freq=repeatDialog.querySelector('[data-rp-freq]').value;
  const interval=Math.max(1,Math.min(365,Number(repeatDialog.querySelector('[data-rp-interval]').value)||1));
  const until=repeatDialog.querySelector('[data-rp-until]').value||'';
  const date=repeatDialog.querySelector('[data-rp-date]').value||'';
  const time=repeatDialog.querySelector('[data-rp-time]').value||'09:00';
  if(!date){toast('请选择日期');return}
  if(freq&&until&&until<date){toast('结束日期早于计划日期');return}
  let next=null;
  if(freq){next={freq,interval,until};const d=calParse(date);if(d&&(freq==='MONTHLY'||freq==='YEARLY')){next.day=d.getDate();if(freq==='YEARLY')next.month=d.getMonth()+1}}
  x.date=date;x.time=time;x.repeat=next;
  if(freq&&x.done){x.done=false;x.doneAt=''}
  changed(x);render();repeatDialog.close();toast(freq?`重复：${repeatSummary(x.repeat)}`:'已保存日期和时间');
}
function removeRepeat(){
  const x=items.find(v=>v.id===repeatTarget);if(!x||!repeatDialog)return;
  const date=repeatDialog.querySelector('[data-rp-date]').value||'';
  if(date){x.date=date;x.time=repeatDialog.querySelector('[data-rp-time]').value||'09:00'}
  x.repeat=null;changed(x);render();repeatDialog.close();toast('已清除重复');
}
function removeWhen(){
  const x=items.find(v=>v.id===repeatTarget);if(!x||!repeatDialog)return;
  const hadRepeat=Boolean(x.repeat);
  x.date='';x.time='';x.repeat=null;
  changed(x);render();repeatDialog.close();toast(hadRepeat?'已清除时间和重复':'已清除时间');
}

function updateComposer(){
  const todo=kind==='TODO',b=$('#kind'),input=$('#newtitle');
  b.innerHTML=typeIcon(todo);
  b.title=b.ariaLabel=todo?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办';
  const locked=!canEdit()&&!input.value.length;
  input.readOnly=locked;b.disabled=locked;$('.compose .send').disabled=locked;
  const noteGroup=!todo&&!query&&groups.note.includes(view)?view:'';const noteGroupName=noteGroup.includes(notePathSep)?noteSubName(noteGroup):noteGroup;input.placeholder=locked?'同步后可添加…':todo?'添加待办…':noteGroup?`在「${noteGroupName}」下直接新建笔记…`:'添加笔记…';$('.compose .send').hidden=!input.value.trim();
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
// 打开 Jot 时回到上次的位置：左侧选中的视图 + 中栏选中的条目；日历还记住月份和日期。
// 只留在当前浏览器；带 ?item= 的链接优先。
const PLACE_KEY='jot.ui.place.v1';
let placeRestored=false,placeSaved='',placeScroll=false;
function restorePlace(){
  if(placeRestored)return;
  placeRestored=true;
  if(linkedParam>0)return;
  let p=null;try{p=JSON.parse(localStorage.getItem(PLACE_KEY)||'null')}catch{}
  if(!p||typeof p!=='object')return;
  if(typeof p.view==='string'&&p.view)view=p.view;
  if(view.includes(notePathSep)){
    const top=noteParentOf(view);
    if(!noteNavOpen.has(top)){noteNavOpen.add(top);saveNoteNavOpen()}
  }
  if(view==='日历'){
    const m=/^(\d{4})-(\d{2})$/.exec(String(p.month||''));
    if(m)calMonth=new Date(Number(m[1]),Number(m[2])-1,1);
    const d=calParse(p.day);if(d)calSelected=calOf(d);
    page('calendar');
  }
  const id=Number(p.sel);
  if(Number.isSafeInteger(id)&&id>0){sel=id;listCursor=id;placeScroll=true}
}
function savePlace(){
  if(!placeRestored)return;
  if(!items.length&&view!=='日历')return;
  const place={view,sel:view==='日历'?0:Number(sel)||0};
  if(view==='日历'){place.month=`${calMonth.getFullYear()}-${cal2(calMonth.getMonth()+1)}`;place.day=calSelected}
  const data=JSON.stringify(place);
  if(data===placeSaved)return;
  placeSaved=data;
  try{localStorage.setItem(PLACE_KEY,data)}catch{}
}
function render(changedIds){
  if(!changedIds&&shown){writer?.flush();commitTitle()}
  openLinked();
  restorePlace();
  if(![...groups.note,'所有','已完成','所有笔记','收件箱','回收站','日历','最近'].includes(view))view='所有';
  if(view==='收件箱'&&!countFor('收件箱'))view='所有笔记';
  if(view!=='日历'&&calendarOpen)closeCalendarDetail(false);
  const calendarView=view==='日历';
  if(calendarView&&focusMode){focusMode=false;applyFocus()}
  $('.app').dataset.calendar=String(calendarView);
  const trashView=view==='回收站';let a=[];
  if(trashView){
    if(trashState==='idle'){trashState='loading';void loadTrash()}
    if(!trash.some(t=>t.id===trashSel))trashSel=trash[0]?.id;
  }else if(calendarView){
    if(!calendarOpen){sel=0;shown=null;editing=false}
    if(calendarOpen&&!chosen())closeCalendarDetail();
  }else{a=visible();if(!a.some(x=>x.id===sel)){const fallback=a.find(x=>x.t!=='日程');sel=fallback?fallback.id:0;editing=false}}
  // 重建侧栏时保留笔记列表的滚动位置，展开靠下的分类不会跳回顶部。
  const noteScrollTop=$('.note-scroll')?.scrollTop||0;
  $('nav').innerHTML=
    '<div class="nav-fixed">'+calendarNav()+recentNav()+'<div class="sub side-head"><span>待办</span>'+sideAdd('todo','待办')+'</div>'+
    nav('所有',icons.all)+nav('已完成',icons.done)+
    '<div class="sub side-head"><span>笔记</span>'+sideAdd('note','笔记')+'</div></div>'+
    '<div class="note-scroll">'+noteSideNav()+'</div>'+
    (served?'<div class="nav-divider"></div>'+trashNav():'');
  const noteScroll=$('.note-scroll');if(noteScroll)noteScroll.scrollTop=noteScrollTop;
  $('#heading').textContent=calendarView?'日历':trashView?'回收站':query?'搜索结果':view;
  $('.segments').innerHTML=calendarView?'':trashView?'<span class="trash-caption">保留 30 天，到期自动彻底删除</span>':query?['全部','TODO','笔记'].map(v=>`<button aria-pressed="${filter===v}" data-filter="${v}" class="${filter===v?'sel':''}">${v==='TODO'?'待办':v}</button>`).join(''):'';
  const layoutToggle=$('#layout-toggle');
  layoutToggle.hidden=calendarView||trashView||Boolean(query)||view!=='所有';
  for(const b of layoutToggle.querySelectorAll('[data-layout]')){const on=b.dataset.layout===todoLayout;b.setAttribute('aria-pressed',String(on));b.classList.toggle('sel',on)}
  completedToggle.setAttribute('aria-pressed',String(completedShown()));
  completedToggle.hidden=calendarView||trashView||(!query&&view!=='所有')||(Boolean(query)&&filter==='笔记');
  recentEventsToggle.setAttribute('aria-pressed',String(recentEventsShown()));
  recentEventsToggle.hidden=calendarView||trashView||Boolean(query)||view!=='最近';
  $('.compose').hidden=calendarView||trashView;
  if(calendarView)$('.rows').innerHTML='';
  else if(trashView)$('.rows').innerHTML=trashRows();
  else if(!a.length&&!(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&!query&&noteSubGroups(view).length))$('.rows').innerHTML='<div class="blank">没有符合条件的条目</div>';
  else if(view==='所有'&&!query&&todoLayout==='grouped'){const buckets=[['收件箱',''],...groups.todo.map(g=>[g,g])];for(const x of a)if(x.g&&!buckets.some(([,g])=>g===x.g))buckets.push([x.g,x.g]);$('.rows').innerHTML=buckets.map(([label,g])=>{const r=a.filter(x=>(x.g||'')===g);if(!r.length)return'';const key=g||'收件箱';return groupHead(label,r.length,key,`在「${label}」下添加待办`,g||'收件箱')+(fold.has(key)?'':r.map(row).join(''))}).join('')}
  else if(view==='最近'&&!query){const buckets=new Map();for(const x of a){const at=recentAt(x)||NaN,d=new Date(at),key=Number.isFinite(d.getTime())?'recent:'+dayKey(d):'recent:?';if(!buckets.has(key))buckets.set(key,{label:recentDayLabel(at),rows:[]});buckets.get(key).rows.push(x)}$('.rows').innerHTML=[...buckets].map(([key,b])=>doneDayHead(key,b.label,b.rows.length)+(fold.has(key)?'':b.rows.map(row).join(''))).join('')}
  else if(view==='已完成'&&!query){const buckets=new Map();for(const x of a){const at=completedAt(x),d=new Date(at),key=Number.isFinite(d.getTime())?'done:'+dayKey(d):'done:?';if(!buckets.has(key))buckets.set(key,{label:doneDayLabel(at),rows:[]});buckets.get(key).rows.push(x)}$('.rows').innerHTML=[...buckets].map(([key,b])=>doneDayHead(key,b.label,b.rows.length)+(fold.has(key)?'':b.rows.map(row).join(''))).join('')}
  else if(view==='所有笔记'&&!query)$('.rows').innerHTML=noteAllSections(a);
  else if(isNoteView(view)&&view!=='所有笔记'&&view!=='收件箱'&&!query)$('.rows').innerHTML=noteLevelSections(a,view);
  else $('.rows').innerHTML=a.map(row).join('');
  const needsDetail=!changedIds||trashView||!shown||shown!==chosen()||changedIds.has(shown.id);
  if(!calendarView||(calendarOpen&&shown)){
    if(needsDetail)void detail();
    else if($('#grp')){
      // A group-only change should update the picker, not replace a live editor.
      const picker=$('#grp');if(shown.t==='TODO')picker.replaceChildren(...['',...groups.todo].map(g=>new Option(g||'收件箱',g,false,g===shown.g)));else picker.innerHTML=noteGroupOptions(shown.g);const label=$('.group-picker>span');if(label)label.textContent=shown.g||'收件箱';
    }
  }
  const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;
  if(calendarView)renderCalendar();
  updateNavToggle();
  applyAccess();
  paintListCursor();
  if(placeScroll){placeScroll=false;requestAnimationFrame(()=>document.querySelector('.rows .item.chosen')?.scrollIntoView({block:'center'}))}
  renderEventBar();
  savePlace();
}

function openLinked(){
  if(!linkedPending)return;
  const x=items.find(y=>y.id===linkedPending);
  if(!x)return;
  linkedPending=0;
  if(x.t==='日程'){view='日历';filter='全部';query='';$('#q').value='';calendarFromSearch=false;page('calendar');setTimeout(()=>openEventsDialog(x.id),0);try{history.replaceState(null,'',location.pathname)}catch{}return}
  const note=x.t==='笔记';
  view=note?(x.g?(noteTopGroups().includes(noteParentOf(x.g))?noteParentOf(x.g):'所有笔记'):'收件箱'):'所有';filter='全部';query='';$('#q').value='';
  if(x.t==='TODO'&&x.done)completedToggle.dataset.on='1';
  if(!note)fold.delete(x.g||'收件箱');
  else fold.delete('note:'+(x.g||'收件箱'));saveNoteFold();
  kind=note?'笔记':'TODO';
  sel=x.id;editing=false;page('detail');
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
const writeControls='[data-check],[data-groups],[data-add-item],[data-priority],[data-convert],[data-delete-item],[data-trash-restore],[data-trash-purge],[data-event-ack],#when,#grp,#prio,#type,[data-cal-input],[data-cal-kind],[data-cal-send],[data-repeat]';
function applyAccess(){
  const locked=!canEdit();for(const el of document.querySelectorAll(writeControls+',.manage-groups input,.manage-groups button:not(.close)'))el.disabled=locked;
  const title=$('.titlefield');if(title)title.readOnly=!canWrite('title');
  writer?.refreshAccess();updateComposer();
  const calInput=$('[data-cal-input]');if(calInput)calInput.placeholder=canEdit()?calInput.dataset.placeholder:'同步后可添加…';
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
 if(focusMode&&(!shown)){focusMode=false;applyFocus()}writer?.destroy();writer=null;if(view==='回收站')return trashDetail(n);let x=shown,back=`<button type="button" class="mobile detail-back" data-page="${calendarOpen?'calendar':'list'}" aria-label="${calendarOpen?'返回日历':'返回条目列表'}" title="${calendarOpen?'返回日历':'返回条目列表'}">${icon('<path d="m14.5 5-7 7 7 7" stroke-linecap="round"/>')}</button>`;if(!x){$('.detail').innerHTML=back+'<p class="blank">选择或添加一个条目</p>';return}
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
$('.detail').innerHTML=`<header data-kind="${x.t==='TODO'?'待办':'笔记'}">${back}<div class="meta"><span class="crumb">${check}<label class="group-picker"><span aria-hidden="true">${esc(x.g||'收件箱')}</span><select id="grp" aria-label="所属分组" title="更改分组">${x.t==='TODO'?opts(groups.todo,x.g,'收件箱'):noteGroupOptions(x.g)}</select></label></span>${x.t==='TODO'?`<button type="button" class="date-control todo-when${isToday?' is-today':''}" data-repeat aria-label="设置时间和重复" title="${x.repeat?esc(repeatSummary(x.repeat)):'设置时间和重复'}">${calendar}<span class="date-text">${esc(dateLabel)}</span>${x.repeat?`<span class="repeat-inline" title="${esc(repeatSummary(x.repeat))}" aria-hidden="true">${repeatIcon()}</span>`:''}</button>`:`<label class="date-control ${isToday?'is-today':''}" title="设置日期和时间，到点会推送到手机">${calendar}<span class="date-text">${esc(dateLabel)}</span><input id="when" type="datetime-local" step="60" aria-label="设置日期和时间" value="${esc(when)}"></label>`}</div><div class="detail-actions">${priorityMenu}${tocHTML}${focusBtn}<details><summary class="iconbtn" aria-label="更多条目操作" title="更多操作">${icon('<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>')}</summary><div class="action-menu">${menuTools}<button data-info>详情</button><button data-history>历史版本</button><button data-source>显示 Markdown</button>${served?'<button data-share>分享链接…</button>':''}<button data-convert>转为${x.t==='TODO'?'笔记':'待办'}</button><button data-delete-item>删除${x.t==='TODO'?'待办':'笔记'}…</button></div></details></div></header>
<article><h1 class="${x.t==='TODO'?'task-title':''}"><input class="titlefield" aria-label="标题" value="${esc(x.title)}"></h1>
<div class="doc-times" aria-label="创建和修改时间">${docTimesHTML(x)}</div>
<div class="writing-area"><div id="writer"></div></div></article>${aiBtn}`;const host=$('#writer');try{const w=await mountEditor(host,x.body,pic,body=>{
  if(n!==epoch||body===x.body)return;writing='body';x.body=body;changed(x,'body');
  const preview=document.querySelector(`[data-item="${x.id}"] span`);if(preview)preview.textContent=brief(body);
  buildToc();
},toast,{canWrite:()=>n===epoch&&canWrite('body'),undoId:x.id});if(n!==epoch){w.destroy();return}writer=w;writer.refreshAccess();buildToc()}catch(err){console.error(err);if(n===epoch)host.textContent='编辑器未能启动：'+err.message}}
document.addEventListener('click',async e=>{
if(tocOpen&&!e.target.closest('.toc-control'))setTocOpen(false);
const menu=e.target.closest('details');document.querySelectorAll('.detail-actions details[open]').forEach(m=>{if(m!==menu)m.open=false});if(menu)menu.open=false;
if(view==='日历'&&e.target.closest('.calendar-page')){
  const shift=e.target.closest('[data-cal-shift]');if(shift){calShift(Number(shift.dataset.calShift));return}
  const today=e.target.closest('[data-cal-today]');if(today){calTodayView();return}
  const events=e.target.closest('[data-cal-events]');if(events){openEventsDialog();return}
  const toggle=e.target.closest('[data-cal-kind]');if(toggle){calToggleKind();return}
  const addDay=e.target.closest('[data-cal-add-day]');if(addDay){calSelectDay(addDay.dataset.calAddDay,true);requestAnimationFrame(calFocusInput);return}
  const ack=e.target.closest('[data-event-ack]');if(ack){toggleEventAck(Number(ack.dataset.eventAck));return}
  const eventOpen=e.target.closest('[data-event-open]');if(eventOpen){openEventsDialog(Number(eventOpen.dataset.eventOpen));return}
  const open=e.target.closest('[data-cal-open]');if(open){calOpenItem(Number(open.dataset.calOpen));return}
  const day=e.target.closest('[data-cal-day]');if(day){calSelectDay(day.dataset.calDay);return}
}
let b=e.target.closest('button');if(!b)return;const d=b.dataset;
if('help' in d){openHelp(false);return}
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
  try{if(served){await api.removeItem(x.id);if(trashState==='ready'&&!trash.some(t=>t.id===x.id)){trash.unshift({...x,deletedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+30*864e5).toISOString()});if(view==='回收站')render();else updateTrashBadge()}}else{items.splice(items.indexOf(x),1);persist([]);render()}if(view==='日历')page('calendar');else if(!chosen()||matchMedia('(width < 600px)').matches)page('list');toast(`已删除${label}`)}catch(err){toast(err.message||'删除失败，请重试')}return}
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
if(d.page){if(d.page==='calendar'){if(calendarOpen)closeCalendarDetail();else page('calendar');return}page(d.page);return}
if('repeat' in d){const id=Number(d.repeat);const x=id?items.find(v=>v.id===id):chosen();if(x&&x.t==='TODO')openRepeatDialog(x);return}
if(b.id==='kind'){kind=kind==='TODO'?'笔记':'TODO';updateComposer();$('#newtitle').focus();return}
if('convert' in d){let x=chosen();x.t=x.t==='TODO'?'笔记':'TODO';if(x.g&&!(x.t==='TODO'?groups.todo:groups.note).includes(x.g))x.g='';x.done=false;x.doneAt='';x.next=false;x.no=0;changed(x);render();return}
if('history' in d){const x=chosen();if(served)openHistory(x,()=>api.syncPending(x.id));else toast('历史版本仅在连接 Jot 服务时可用');return}
if('share' in d){shareDialog(shown);return}
if('source' in d){const id=chosen().id;editMarkdown(chosen(),(original,body)=>{const x=items.find(it=>it.id===id);if(!x||x.body!==original)return false;x.body=body;changed(x);render();return true},canEdit);return}
if(d.layout){todoLayout=d.layout==='flat'?'flat':'grouped';try{localStorage.setItem('jot.ui.todoLayout',todoLayout)}catch{}render();return}
if('navExpand' in d){const g=d.navExpand;noteNavOpen.has(g)?noteNavOpen.delete(g):noteNavOpen.add(g);saveNoteNavOpen();render();document.querySelector(`[data-nav-expand="${CSS.escape(g)}"]`)?.focus({preventScroll:true});return}
if(d.view||d.filter||d.item||d.fold){if(d.view){calendarFromSearch=false;if(calendarOpen)closeCalendarDetail(false);view=d.view;query='';$('#q').value='';editing=false;const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;if(view==='回收站'&&trashState==='ready'){trashState='loading';void loadTrash()}page(view==='日历'?'calendar':'list')}if(d.filter){filter=d.filter;editing=false}if(d.item){calendarFromSearch=false;const it=items.find(v=>v.id===+d.item);if(it&&it.t==='日程'){openEventsDialog(it.id);return}sel=+d.item;listCursor=+d.item;editing=false;page('detail')}if(d.fold){fold.has(d.fold)?fold.delete(d.fold):fold.add(d.fold);saveNoteFold()}render()}});
function animateTodoToggle(el,vanish){
  if(!el.animate){setTimeout(render,vanish?420:320);return}
  el.classList.add('is-toggling');
  el.style.pointerEvents='none';
  let finished=false;
  const finish=()=>{if(finished)return;finished=true;render()};
  if(!vanish){setTimeout(finish,400);return}
  const style=getComputedStyle(el),height=el.offsetHeight;
  el.style.overflow='hidden';
  const anim=el.animate([
    {opacity:1,transform:'translateX(0)',height:`${height}px`,marginBottom:style.marginBottom,paddingTop:style.paddingTop,paddingBottom:style.paddingBottom,borderTopWidth:style.borderTopWidth,borderBottomWidth:style.borderBottomWidth},
    {opacity:1,transform:'translateX(4px)',height:`${height}px`,marginBottom:style.marginBottom,paddingTop:style.paddingTop,paddingBottom:style.paddingBottom,borderTopWidth:style.borderTopWidth,borderBottomWidth:style.borderBottomWidth,offset:.3},
    {opacity:0,transform:'translateX(18px)',height:'0px',marginBottom:'0px',paddingTop:'0px',paddingBottom:'0px',borderTopWidth:'0px',borderBottomWidth:'0px'}
  ],{duration:620,easing:'cubic-bezier(.2,.7,.2,1)',fill:'forwards'});
  anim.onfinish=finish;
  setTimeout(finish,820);
}
document.addEventListener('change',e=>{const el=e.target;if(el.matches('.titlefield')){commitTitle();return}if(!el.matches(writeControls)||!canEdit())return;
  const x=el.dataset.check?items.find(it=>it.id===+el.dataset.check):chosen();if(!x)return;
  if(el.dataset.check){
    if(el.checked&&x.t==='TODO'&&x.repeat){
      const next=advanceRepeatDate(x.date,x.repeat,localDay());
      if(next){x.date=next;x.done=false;x.doneAt='';x.next=false;x.no=0;changed(x);render();toast(`已完成，下次 ${dateText(next)}`);return}
      x.repeat=null;toast('重复已结束');
    }
    if(el.checked){x.done=true;x.doneAt=new Date().toISOString();x.next=false;x.no=0}else{x.done=false;x.doneAt=''}
  }
  else if(el.id==='when'){const v=el.value;if(!v){x.date='';x.time=''}else{const [d,t]=v.split('T');x.date=d;x.time=(t||'09:00').slice(0,5)}if(x.t!=='TODO'){x.next=false;x.done=false;x.doneAt=''}else if(x.done&&x.date)toast('待办已完成，不会发送提醒');if(x.repeat&&(x.repeat.freq==='MONTHLY'||x.repeat.freq==='YEARLY')){const d=calParse(x.date);if(d)x.repeat={...x.repeat,day:d.getDate(),...(x.repeat.freq==='YEARLY'?{month:d.getMonth()+1}:{})}}if(view==='日历'&&calendarOpen&&x.date)calFollowDate(x.date)}
  else if(['type','grp','prio'].includes(el.id)){x[{type:'t',grp:'g',prio:'p'}[el.id]]=el.value;if(x.t!=='TODO'){x.next=false;x.done=false;x.doneAt=''}}
  else return;
  changed(x);
  const itemEl=el.closest?.('.item');
  if(el.dataset.check&&x.t==='TODO'&&el.checked===x.done&&itemEl){
    const vanish=el.checked
      ?(!completedShown()&&(view==='所有'||Boolean(query)))
      :(!query&&view==='已完成');
    animateTodoToggle(itemEl,vanish);
    return;
  }
  render();
});
$('#q').oninput=e=>{const start=!query&&Boolean(e.target.value.trim());query=e.target.value.trim();if(start)filter='全部';editing=false;if(query&&view==='回收站')view='所有';if(query&&view==='日历'){calendarFromSearch=true;if(calendarOpen)closeCalendarDetail(false);view='所有';page('list')}else if(!query&&calendarFromSearch){calendarFromSearch=false;view='日历';page('calendar')}render()};$('#q').onkeydown=e=>{if(e.key==='Enter')page('list')};
function focusCompose(){
  if(view==='回收站'){view='所有';query='';$('#q').value='';render()}
  page('list');const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;
  updateComposer();$('#newtitle').focus();
}

const SHORTCUTS=[
  {id:'go-all',key:'g a',gKey:'a',label:'所有',group:'前往',order:10},
  {id:'go-done',key:'g d',gKey:'d',label:'已完成',group:'前往',order:20},
  {id:'go-note-group',key:'g n',label:'笔记导航（a/s/d…，0=所有笔记）',group:'前往',order:30},
  {id:'go-calendar',key:'g c',gKey:'c',label:'日历',group:'前往',order:40},
  {id:'go-trash',key:'g r',gKey:'r',label:'回收站',group:'前往',order:60},
  {id:'search',key:'/',label:'聚焦搜索',group:'操作',order:100},
  {id:'add',key:'o',label:'新建',group:'操作',order:110},
  {id:'help',key:'?',label:'快捷键帮助',group:'操作',order:120},
  {id:'escape',key:'Esc',label:'逐层退出',group:'退出',order:140},
  {id:'list-move',key:'j / k',practiceKey:'j',label:'列表上下移动',group:'列表',order:200},
  {id:'list-top',key:'g g',label:'列表第一项',group:'列表',order:210},
  {id:'list-bottom',key:'G',label:'列表最后一项',group:'列表',order:220},
  {id:'list-open',key:'Enter',label:'打开当前条目',group:'列表',order:230},
];
const G_SHORTCUTS=Object.fromEntries(SHORTCUTS.filter(row=>row.gKey).map(row=>[row.gKey,row.id]));
const SHORTCUT_USAGE_KEY='jot.shortcuts.usage';
let shortcutUsage={};
try{const saved=JSON.parse(localStorage.getItem(SHORTCUT_USAGE_KEY)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))shortcutUsage=saved}catch{}
function saveShortcutUsage(){try{localStorage.setItem(SHORTCUT_USAGE_KEY,JSON.stringify(shortcutUsage))}catch{}}
function countShortcut(id){shortcutUsage[id]=(Number(shortcutUsage[id])||0)+1;saveShortcutUsage()}
function goView(name){
  calendarFromSearch=false;
  if(calendarOpen)closeCalendarDetail(false);
  view=name;query='';$('#q').value='';editing=false;
  const scope=scopeOf(view);if(scope&&!$('#newtitle').value)kind=scope;
  if(name==='回收站'&&trashState==='ready'){trashState='loading';void loadTrash()}
  page(name==='日历'?'calendar':'list');render();
}
function focusSearch(){
  if(wideNav.matches){
    if($('.app').dataset.navCollapsed==='true'){
      $('.app').dataset.navCollapsed='false';
      try{localStorage.setItem('jot.ui.navCollapsed','false')}catch{}
      updateNavToggle();
    }
  }else setNavOpen(true);
  requestAnimationFrame(()=>{const q=$('#q');if(!q)return;q.focus({preventScroll:true});q.select?.()});
}
function shortcutAdd(){
  if(!canEdit()){toast(lockedHint);return false}
  if(view==='日历'){
    if(calendarOpen)closeCalendarDetail();
    else page('calendar');
    requestAnimationFrame(calFocusInput);
    return true;
  }
  if(query){query='';$('#q').value='';filter='全部';calendarFromSearch=false}
  focusCompose();
  return true;
}
let helpDialog=null;
function helpHTML(){
  const rows=[...SHORTCUTS].sort((a,b)=>(Number(shortcutUsage[a.id])||0)-(Number(shortcutUsage[b.id])||0)||a.order-b.order);
  return `<div class="keys-head"><div><h2>键盘快捷键</h2><p>按使用次数从少到多，未用的排在最前；关闭本面板后快捷键生效，按 ? 或 Esc 关闭。</p></div><button type="button" class="keys-x" data-keys-close aria-label="关闭快捷键帮助">×</button></div><div class="keys-body"><div class="keys-practice"><div><b>生疏练习</b><span>挑最不熟的 3 个键，跟着提示按一遍</span></div><button type="button" data-keys-practice>开始练习</button></div><div class="keys-list">${rows.map(row=>{
    const count=Number(shortcutUsage[row.id])||0;
    return `<div class="keys-row${count?'':' is-zero'}"><kbd>${esc(row.key)}</kbd><span class="keys-label">${esc(row.label)}</span><span class="keys-group">${esc(row.group)}</span><span class="keys-count${count?'':' is-zero'}">${count?`${count} 次`:'未用'}</span></div>`;
  }).join('')}</div><div class="keys-note"><b>Esc</b> 按层级退出：关闭浮层 → 离开搜索/输入 → 关闭详情/侧栏；搜索框里按 Esc 清空并返回。<br>次数只记录键盘触发，保存在当前浏览器；越不熟悉越靠前。在搜索、新建或正文输入框里字母键用于输入，先按 Esc 再按快捷键。</div></div><div class="keys-foot"><button type="button" data-keys-reset>重置次数</button><span></span><button type="button" data-keys-close>关闭</button></div>`;
}
function openHelp(track=true){
  if(track)countShortcut('help');
  if(!helpDialog){
    helpDialog=document.createElement('dialog');
    helpDialog.className='keys-dialog';
    helpDialog.setAttribute('aria-label','键盘快捷键');
    helpDialog.addEventListener('click',e=>{
      const b=e.target.closest('button');if(!b)return;
      if('keysClose' in b.dataset){helpDialog.close();return}
      if('keysReset' in b.dataset){shortcutUsage={};saveShortcutUsage();helpDialog.innerHTML=helpHTML();helpDialog.querySelector('.keys-x')?.focus();toast('已重置快捷键次数')}
      if('keysPractice' in b.dataset){helpDialog.close();startPractice();return}
    });
    helpDialog.addEventListener('keydown',e=>{if(e.key==='Escape'||e.key==='?'||e.key==='？'||(e.code==='Slash'&&e.shiftKey)){e.preventDefault();helpDialog.close()}});
    helpDialog.onclose=()=>{helpDialog.remove();helpDialog=null};
    document.body.append(helpDialog);
  }
  helpDialog.innerHTML=helpHTML();
  if(!helpDialog.open)helpDialog.showModal();
  helpDialog.querySelector('.keys-x')?.focus();
}
let practiceActive=false,practiceQueue=[],practiceIndex=0,practiceTyped=[],practiceEl=null;
function practiceToken(e){
  if(e.key==='Enter')return 'Enter';
  if(e.key==='?'||e.key==='？'||(e.code==='Slash'&&e.shiftKey))return '?';
  return e.key.length===1?e.key:'';
}
function practiceDisplay(target){return target.practiceKey||target.key}
function showPracticeHint(){
  const target=practiceQueue[practiceIndex];
  if(!target){endPractice();return}
  if(!practiceEl){
    practiceEl=document.createElement('div');practiceEl.className='practice-hint';practiceEl.setAttribute('role','status');practiceEl.setAttribute('aria-live','polite');
    document.body.append(practiceEl);
  }
  practiceEl.innerHTML=`<b>练习 ${practiceIndex+1}/${practiceQueue.length}</b> 按 <kbd>${esc(practiceDisplay(target))}</kbd> ${esc(target.label)}<span class="practice-typed">${practiceTyped.length?esc(practiceTyped.join(' ')):''}</span><span class="g-cancel">Esc 退出</span>`;
  practiceEl.hidden=false;
}
function startPractice(){
  if(helpDialog?.open)helpDialog.close();
  clearGPrefix();clearNoteGroupPrefix();
  const rows=[...SHORTCUTS].filter(row=>row.id!=='escape'&&row.id!=='go-note-group'&&(row.practiceKey||!row.key.includes(' / ')))
    .sort((a,b)=>(Number(shortcutUsage[a.id])||0)-(Number(shortcutUsage[b.id])||0)||a.order-b.order);
  practiceQueue=rows.slice(0,3);
  if(!practiceQueue.length){toast('暂无可练习的快捷键');return}
  practiceActive=true;practiceIndex=0;practiceTyped=[];
  document.activeElement?.blur?.();
  showPracticeHint();
}
function endPractice(done=false){
  practiceActive=false;practiceQueue=[];practiceIndex=0;practiceTyped=[];
  if(practiceEl)practiceEl.hidden=true;
  if(done)toast('练习完成');
}
function handlePractice(e){
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();endPractice();return true}
  if(['Shift','Control','Alt','Meta','CapsLock','AltGraph','OS'].includes(e.key))return true;
  if(e.metaKey||e.ctrlKey||e.altKey)return true;
  const token=practiceToken(e);
  if(!token)return true;
  e.preventDefault();e.stopPropagation();
  const target=practiceQueue[practiceIndex];if(!target){endPractice();return true}
  const seq=String(practiceDisplay(target)).split(/\s+/);
  const next=[...practiceTyped,token];
  if(next.every((part,i)=>part===seq[i])){
    if(next.length===seq.length){
      countShortcut(target.id);toast(`✓ ${target.label}`);
      practiceIndex++;practiceTyped=[];
      if(practiceIndex>=practiceQueue.length)endPractice(true);else showPracticeHint();
    }else{practiceTyped=next;showPracticeHint()}
  }else{
    practiceTyped=[];showPracticeHint();toast(`不对，再试：${practiceDisplay(target)}`);
  }
  return true;
}
let gPending=false,gTimer=0,gHintEl=null;
function ensureGHint(){
  if(gHintEl)return gHintEl;
  gHintEl=document.createElement('div');gHintEl.className='g-hint';gHintEl.hidden=true;gHintEl.setAttribute('role','status');gHintEl.setAttribute('aria-live','polite');
  document.body.append(gHintEl);return gHintEl;
}
function sideHintsVisible(){if(focusMode)return false;return wideNav.matches?$('.app').dataset.navCollapsed!=='true':navOpen()}
function clearGKeys(){document.querySelectorAll('.g-key').forEach(el=>el.remove())}
function addGKey(el,key){
  if(!el)return;
  const badge=document.createElement('span');badge.className='g-key';badge.textContent=key;badge.setAttribute('aria-hidden','true');
  const label=el.querySelector('.nav-label')||el.querySelector(':scope > span');if(label)label.after(badge);else el.append(badge);
}
function paintGKeys(){
  clearGKeys();
  for(const row of SHORTCUTS.filter(item=>item.gKey))addGKey(document.querySelector(`.side .nav[data-view="${row.label}"]`),row.gKey);
  const noteHead=[...document.querySelectorAll('.side-head')].find(el=>el.querySelector('span')?.textContent==='笔记');
  addGKey(noteHead,'n');
}
function clearGPrefix(){gPending=false;clearTimeout(gTimer);if(gHintEl)gHintEl.hidden=true;clearGKeys()}
function startGPrefix(){
  gPending=true;
  if(sideHintsVisible()){paintGKeys();if(gHintEl)gHintEl.hidden=true;clearTimeout(gTimer);gTimer=setTimeout(clearGPrefix,4000);return}
  const el=ensureGHint();
  el.innerHTML='<b>g</b> <kbd>a</kbd> 所有 · <kbd>d</kbd> 已完成 · <kbd>n</kbd> 分组 · <kbd>c</kbd> 日历 · <kbd>r</kbd> 回收站 <span class="g-cancel">Esc 取消</span>';
  el.hidden=false;
  clearTimeout(gTimer);gTimer=setTimeout(clearGPrefix,4000);
}
function runGPrefix(key){
  const row=SHORTCUTS.find(item=>item.gKey===key);
  if(!row)return false;
  goView(row.label);return true;
}

const NOTE_GROUP_KEYS='asdfghjklqwertyuiopzxcvbnm';
let noteGroupPending=false,noteGroupTargets=[];
function clearNoteGroupKeys(){document.querySelectorAll('.note-scroll .nav-key').forEach(el=>el.remove())}
function paintNoteGroupKeys(){
  clearNoteGroupKeys();
  const buttons=[...document.querySelectorAll('.note-scroll .nav[data-view]')];
  noteGroupTargets.forEach((target,i)=>{
    const b=buttons.find(el=>el.dataset.view===target.view);if(!b)return;
    const badge=document.createElement('span');badge.className='nav-key';badge.textContent=NOTE_GROUP_KEYS[i]||'?';badge.setAttribute('aria-hidden','true');
    const label=b.querySelector('.nav-label');if(label)label.after(badge);else b.append(badge);
  });
}
function clearNoteGroupPrefix(){noteGroupPending=false;clearTimeout(gTimer);if(gHintEl)gHintEl.hidden=true;clearNoteGroupKeys()}
function startNoteGroupPrefix(){
  gPending=false;clearGKeys();noteGroupPending=true;
  noteGroupTargets=[{label:'所有笔记',view:'所有笔记'},...(countFor('收件箱')?[{label:'收件箱',view:'收件箱'}]:[]),...noteTopGroups().map(name=>({label:name,view:name}))];
  const bits=noteGroupTargets.map((target,i)=>`<kbd>${NOTE_GROUP_KEYS[i]||'?'}</kbd> ${esc(target.label)}`);
  const el=ensureGHint();
  el.innerHTML=`<b>g n</b> ${bits.join(' · ')} · <kbd>0</kbd> 所有笔记 <span class="g-cancel">Esc 取消</span>`;
  el.hidden=false;
  if(wideNav.matches){
    if($('.app').dataset.navCollapsed==='true'){
      $('.app').dataset.navCollapsed='false';
      try{localStorage.setItem('jot.ui.navCollapsed','false')}catch{}
      updateNavToggle();
    }
  }else if(!navOpen())setNavOpen(true);
  paintNoteGroupKeys();
  clearTimeout(gTimer);gTimer=setTimeout(clearNoteGroupPrefix,8000);
}
wideNav.addEventListener('change',()=>{if(wideNav.matches){$('.app').dataset.navOpen='false';eventBarOpen=false;renderEventBar()}updateNavToggle()});
setInterval(()=>{updateDocTimes();refreshDueBadges();updateEventBarPast();const today=localDay();if(today!==calToday){calToday=today;if(view==='日历')renderCalendar();renderEventBar()}},60000);
$('.detail').addEventListener('scroll',()=>{if(!tocOpen)return;cancelAnimationFrame(tocFrame);tocFrame=requestAnimationFrame(()=>markTocActive())},{passive:true});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||$('.app').inert||document.querySelector('dialog[open]'))return;
  if(practiceActive&&handlePractice(e))return;
  const target=e.target;
  const typing=Boolean(target.isContentEditable)||Boolean(target.closest?.('[contenteditable=true]'))||target.matches?.('textarea,select')||(target.matches?.('input')&&!['checkbox','radio','button','submit','range','color'].includes(target.type));
  if(typing){
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='Escape'){
      e.preventDefault();
      if(target.id==='q'){
        if(query){query='';target.value='';if(calendarFromSearch){calendarFromSearch=false;view='日历';page('calendar')}render()}
        target.blur();
        if(!wideNav.matches)setNavOpen(false);
      }else target.blur();
      countShortcut('escape');
      return;
    }
    return;
  }
  const key=e.key;
  const code=e.code||'';
  const codeLetter=/^Key[A-Z]$/.test(code)?code.slice(3).toLowerCase():'';
  const letter=/^[a-zA-Z]$/.test(key)?key.toLowerCase():'';
  if(noteGroupPending){
    if(['Shift','Control','Alt','Meta','CapsLock','AltGraph','OS'].includes(key)){e.preventDefault();return}
    e.preventDefault();clearNoteGroupPrefix();
    if(key==='Escape')return;
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey){
      const groupLetter=codeLetter||letter;
      const index=groupLetter?NOTE_GROUP_KEYS.indexOf(groupLetter):-1;
      if(index>=0&&noteGroupTargets[index]){goView(noteGroupTargets[index].view);countShortcut('go-note-group');return}
      if(key==='0'){goView('所有笔记');countShortcut('go-note-group');return}
    }
    // 不是分组键时继续按普通快捷键处理（例如 ?）。
  }
  if(gPending){
    if(['Shift','Control','Alt','Meta','CapsLock','AltGraph','OS'].includes(key)){e.preventDefault();return}
    e.preventDefault();clearGPrefix();
    if(key==='Escape')return;
    const gLetter=codeLetter||letter;
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&gLetter==='g'&&visibleListItems().length){listCursorEnd(false);countShortcut('list-top');return}
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&gLetter==='n'){startNoteGroupPrefix();return}
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&G_SHORTCUTS[gLetter]&&runGPrefix(gLetter)){countShortcut(G_SHORTCUTS[gLetter]);return}
    // 不是 g 组合键时不要吞掉；继续按普通快捷键处理，例如 g 后误按 ?。
  }
  const onList=visibleListItems().length>0;
  if(onList&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&(letter==='j'||letter==='k')){
    e.preventDefault();e.stopPropagation();moveListCursor(letter==='j'?1:-1);countShortcut('list-move');return;
  }
  if(onList&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&key==='G'){
    e.preventDefault();e.stopPropagation();listCursorEnd(true);countShortcut('list-bottom');return;
  }
  if(onList&&key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!target.closest?.('button,a,summary')){
    e.preventDefault();e.stopPropagation();if(openListEntry())countShortcut('list-open');return;
  }
  if((letter==='g'||codeLetter==='g')&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey){
    e.preventDefault();e.stopPropagation();startGPrefix();return;
  }
  if((key==='/'||key==='／'||(code==='Slash'&&!e.shiftKey))&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
    e.preventDefault();e.stopPropagation();focusSearch();countShortcut('search');return;
  }
  if((letter==='o'||codeLetter==='o')&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey){
    e.preventDefault();e.stopPropagation();if(shortcutAdd())countShortcut('add');return;
  }
  if((key==='?'||key==='？'||(code==='Slash'&&e.shiftKey))&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
    e.preventDefault();e.stopPropagation();openHelp(true);return;
  }
  if(e.key==='Escape'){
    const m=document.querySelector('.detail-actions details[open]');
    if(m){m.open=false;m.querySelector('summary').focus();countShortcut('escape');return}
    if(tocOpen){setTocOpen(false);$('.toc-toggle')?.focus();countShortcut('escape');return}
    if(focusMode){focusMode=false;applyFocus();countShortcut('escape');return}
    if(eventBarOpen){eventBarOpen=false;renderEventBar();countShortcut('escape');return}
    if(calendarOpen){closeCalendarDetail();countShortcut('escape');return}
    if(matchMedia('(width < 600px)').matches&&$('.app').dataset.page==='detail'){page('list');countShortcut('escape');return}
    if(navOpen()){setNavOpen(false);countShortcut('escape')}
    return;
  }
  if(view==='日历'&&!calendarOpen&&(e.key==='ArrowLeft'||e.key==='ArrowRight')&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.target.closest?.('input,textarea,select,[contenteditable=true]')){e.preventDefault();calShift(e.key==='ArrowLeft'?-1:1);return}
},true);
document.addEventListener('pointerdown',()=>{if(gPending)clearGPrefix();if(noteGroupPending)clearNoteGroupPrefix();if(practiceActive)endPractice()},true);
function quickAdd(title,body=''){
  const scope=scopeOf(view);
  const x=add({t:kind,title,g:!query&&kind==='笔记'&&groups.note.includes(view)?view:'',body});
  persist(x);sel=x.id;editing=false;fold.delete(x.t==='TODO'?(x.g||'收件箱'):'note:'+(x.g||'收件箱'));saveNoteFold();
  if(scope)kind=scope;render();page('list');toast(visible().includes(x)?'已添加':'已添加，当前筛选未展示');
  return x;
}
const composeInput=$('#newtitle');
$('.compose').onsubmit=e=>{e.preventDefault();const v=composeInput.value.trim();if(!v||composeInput.readOnly)return;quickAdd(v);composeInput.value='';updateComposer()};
document.addEventListener('submit',e=>{const form=e.target.closest?.('[data-cal-form]');if(!form)return;e.preventDefault();calAdd(form)});
document.addEventListener('input',e=>{if(e.target.matches?.('[data-cal-input]'))calendarDraft=e.target.value});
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
if(served){setupDeviceSettings(toast);items.length=0;$('.app').inert=true;connect(items,ids=>{$('.app').inert=false;render(ids)},groups,settleInput).then(service=>{
  api=service;api.onAccessChange?.(()=>applyAccess());applyAccess();
})}else{render()}
void pruneUndo();
