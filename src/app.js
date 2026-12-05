import {defaultGroups,validGroup} from '../shared/groups.js';
import {groupDialog} from './groups.js';
import {served} from './storage.js';
import {connect,newID} from './sync.js';
import {mountEditor} from './writer.js';
import {editMarkdown} from './source-dialog.js';
import {openHistory} from './history.js';

const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const groups=[...defaultGroups],pr=['高','中','低'],items=[];let id=0;
function add(o){const now=new Date().toISOString();items.push(Object.assign({id:served?newID():++id,t:'TODO',title:'',g:'',p:'',body:'',date:'',done:false,next:false,no:0,createdAt:now,updatedAt:now},o));return items.at(-1)}
const hero=add({t:'笔记',title:'周末逛书店',g:groups[0],body:'周六留半天给书店。不赶场，先去街角翻翻新到的摄影集。\n\n![书展海报](paper-walk.png)\n\n## 行程草案\n| 时间 | 地点 | 想看 |\n| --- | --- | --- |\n| 10:00 | 街角书店 | 摄影集 |\n| 14:00 | 独立书展 | 手工装帧 |'});
add({t:'TODO',title:'确认书展开放时间',g:groups[0],p:'高',date:'2026-12-05',body:'出发前看一下周末场次，再把地址发给朋友。',next:true,no:1});
add({t:'笔记',title:'十二月的阅读清单',g:groups[0],body:'把最近想读的散文和摄影书放在一起。'});
add({t:'TODO',title:'整理本周的评审结论',g:'工作',p:'中',body:'把已确认的改动补到设计说明。',next:true,no:2});
add({t:'笔记',title:'小记的交互约定',g:'工作',body:'任务和笔记共用同一份 Markdown 正文。'});
add({t:'笔记',title:'喜欢的装帧配色',g:'灵感',body:'浅纸色配墨绿，重点留给文字。'});
add({t:'TODO',title:'找一下上次的收据'});
add({t:'笔记',title:'路上想到的一句话',body:'先记下来，之后再整理。'});
if(!served)try{const saved=JSON.parse(localStorage.getItem('jot.writer.v1'));if(Array.isArray(saved)){items.splice(0,items.length,...saved);id=Math.max(0,...items.map(x=>x.id))}}catch{}
if(!served)try{const g=JSON.parse(localStorage.getItem('jot.preview.groups'));if(Array.isArray(g)&&g.every(validGroup))groups.splice(0,groups.length,...g)}catch{}
let view='所有',filter='全部',query='',sel=hero.id,kind='TODO',editing=false,fold=new Set();
const nextCount=()=>items.filter(x=>x.next&&!x.done).length;
const activePriority=x=>x.t==='TODO'?x.p:'';
const isInbox=x=>!x.g&&!activePriority(x)&&!x.date&&!x.next&&!x.done;
const match=(x,v)=>v==='所有'?!0:v==='已完成'?x.t==='TODO'&&x.done:v==='收集箱'?isInbox(x):v==='接下来'?(x.next&&!x.done):x.g===v||Boolean(activePriority(x)&&(x.p===v||x.p+'优先级'===v));
const completedToggle=$('#show-completed');
try{completedToggle.dataset.on=localStorage.getItem('jot.ui.showCompleted')!=='false'?'1':'0'}catch{}
const completedShown=()=>completedToggle.dataset.on==='1';
completedToggle.onclick=()=>{completedToggle.dataset.on=completedShown()?'0':'1';try{localStorage.setItem('jot.ui.showCompleted',String(completedShown()))}catch{}render()};
const byType=(x,v=view)=>(filter==='全部'||x.t===filter)&&(v==='已完成'||completedShown()||x.t!=='TODO'||!x.done);
const visible=()=>{let a=items.filter(x=>byType(x)&&(query?(x.title+' '+x.body).toLowerCase().includes(query.toLowerCase()):match(x,view)));return view==='接下来'&&!query?a.sort((m,n)=>m.no-n.no):a};
const chosen=()=>items.find(x=>x.id===sel),page=p=>$('.app').dataset.page=p;
try{$('.app').dataset.navCollapsed=String(localStorage.getItem('jot.ui.navCollapsed')==='true')}catch{}
let timer;function toast(s){$('.toast').textContent=s;clearTimeout(timer);timer=setTimeout(()=>$('.toast').textContent='',2200)}
const canvas=document.createElement('canvas');canvas.width=900;canvas.height=230;const c=canvas.getContext('2d');c.fillStyle='#e2e7bd';c.fillRect(0,0,900,230);c.fillStyle='#294f3c';c.save();c.translate(762,138);c.rotate(.44);c.beginPath();c.ellipse(0,0,152,222,0,0,Math.PI*2);c.clip();for(let i=-170;i<170;i+=16)c.fillRect(i,-240,9,480);c.restore();c.fillStyle='#294f3c';c.font='bold 20px ui-monospace,monospace';c.fillText('PAPER WALK   /   VOL. 04',38,56);c.font='bold 58px Songti SC,serif';c.fillText('纸上漫游',34,132);c.font='21px sans-serif';c.fillText('独立出版物展　·　周末特别场',38,184);const pic=canvas.toDataURL('image/png');
const icons={inbox:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5z"/></svg>',all:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',next:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',done:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>'};
function nav(v,ic){const n=items.filter(x=>byType(x,v)&&match(x,v)).length;return `<button class="nav ${view===v&&!query?'active':''}" data-view="${esc(v)}">${ic?`<span class="ic">${ic}</span>`:''}<span class="nav-label">${esc(v)}</span><span class="num">${n}</span></button>`}
const icon=(shape,fill='none')=>`<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="${fill}">${shape}</svg>`;
const flag=p=>`<span class="flag" data-level="${p}">${icon('<path d="M5 21V3m0 1h14l-3 5 3 5H5z"/>',p?'currentColor':'none')}</span>`;
const star=active=>icon('<path d="m12 3 2.8 5.7 6.3.9-4.55 4.45 1.08 6.28L12 17.36l-5.63 2.97 1.08-6.28L2.9 9.6l6.3-.9z"/>',active?'currentColor':'none');
const typeIcon=todo=>`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${todo?'<rect x="2" y="2" width="16" height="16" rx="3.5"/>':'<rect x="3" y="2" width="14" height="16" rx="2"/><path d="M6 7h8M6 10h8M6 13h5"/>'}</svg>`;
function localDay(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function dateText(value){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);if(!m)return value==='12月4日'?dateText('2026-12-04'):value||'';const today=localDay();return (value===today?'今天，':'')+(m[1]===today.slice(0,4)?'':m[1]+'年')+Number(m[2])+'月'+Number(m[3])+'日'}
function rowDate(x){if(!x.date)return '';const today=localDay(),overdue=x.date<today;return `<span class="row-date ${overdue?'is-overdue':x.date===today?'is-today':''}" title="${overdue?'已过计划日期':'计划日期'}">${esc(dateText(x.date))}</span>`}
function timeLabel(stamp,legacy){
  if(stamp&&Number.isFinite(Date.parse(stamp)))return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(stamp));
  return legacy?legacy+'（仅记录日期）':'未记录';
}
function showInfo(x){const dlg=document.createElement('dialog');dlg.className='item-info';dlg.setAttribute('aria-label','条目详情');dlg.innerHTML=`<h3>详情</h3><dl><dt>创建时间</dt><dd>${esc(timeLabel(x.createdAt))}</dd><dt>最后编辑时间</dt><dd>${esc(timeLabel(x.updatedAt,x.updated))}</dd></dl><button autofocus>关闭</button>`;document.body.append(dlg);dlg.querySelector('button').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();dlg.showModal()}
function row(x){let lead=x.t==='TODO'?`<input aria-label="切换任务完成状态" type="checkbox" data-check="${x.id}" ${x.done?'checked':''}>`:`<span class="noteicon">${typeIcon(false)}</span>`;if(view==='接下来'&&!query)lead=`<span class="rank">${x.no}</span>`+lead;const meta=[
  activePriority(x)?`<span class="row-marker" role="img" aria-label="${esc(x.p)}优先级" title="${esc(x.p)}优先级">${flag(x.p)}</span>`:'',
  x.t==='TODO'&&x.next&&!x.done?`<span class="row-marker row-next" role="img" aria-label="接下来" title="接下来">${star(true)}</span>`:'',
  rowDate(x),
  x.g?`<span class="tagpill">${esc(x.g)}</span>`:''
].filter(Boolean).join('');return `<div class="item ${x.id===sel?'chosen':''} ${x.done?'done':''}">${lead}<button class="entry" data-item="${x.id}"><b>${esc(x.title)}</b><span>${esc(x.body.split('\n')[0]||'暂无正文')}</span><small>${meta||(!x.g?'未分组':'')}</small></button>${view==='接下来'&&!query?`<span class="mini"><button data-move="${x.id}" d="-1" title="前移">↑</button><button data-move="${x.id}" d="1" title="后移">↓</button></span>`:''}</div>`}
const todoShortcut=/Mac|iPhone|iPad|iPod/i.test(navigator.platform)?'⌘K':'Ctrl+K';
function updateComposer(){
  const todo=kind==='TODO',b=$('#kind'),input=$('#newtitle');
  b.innerHTML=typeIcon(todo);
  b.title=b.ariaLabel=todo?'当前为待办，点击切换为笔记':'当前为笔记，点击切换为待办';
  input.placeholder=todo?`添加待办…　${todoShortcut}`:'添加笔记…';$('.compose .send').hidden=!input.value.trim();
}
$('#newtitle').addEventListener('input',()=>{$('.compose .send').hidden=!$('#newtitle').value.trim()});
function render(){if(![...groups,'所有','已完成','收集箱','接下来',...pr.map(p=>p+'优先级')].includes(view))view='所有';persist();let a=visible();if(!a.some(x=>x.id===sel)){sel=a[0]?.id;editing=false}
$('nav').innerHTML=nav('接下来',icons.next)+nav('收集箱',icons.inbox)+nav('已完成',icons.done)+nav('所有',icons.all)+ '<div class="sub group-head">分组<button data-groups aria-label="管理分组" title="添加或删除分组">＋</button></div>'+groups.map(v=>nav(v,'')).join('')+'<div class="sub">优先级</div>'+pr.map((v,i)=>nav(v+'优先级',`<span class="ic" style="color:${['#b25648','#b5742e','#7d99b4'][i]}">⚑</span>`)).join('');
$('#heading').textContent=query?'搜索结果':view;
$('.segments').innerHTML=['全部','TODO','笔记'].map(v=>`<button aria-pressed="${filter===v}" data-filter="${v}" class="${filter===v?'sel':''}">${v==='TODO'?'待办':v}</button>`).join('');
completedToggle.setAttribute('aria-pressed',String(completedShown()));completedToggle.hidden=view==='已完成';
updateComposer();
$('.rows').innerHTML=!a.length?'<div class="blank">没有符合条件的条目</div>':view==='所有'&&!query?[...groups,'未分组'].map(g=>{let r=a.filter(x=>(x.g||'未分组')===g);if(!r.length)return'';return `<button class="group" data-fold="${esc(g)}"><span class="chev">${fold.has(g)?'▶':'▼'}</span>${esc(g)}<span class="gline"></span><small>${r.length}</small></button>`+(fold.has(g)?'':r.map(row).join(''))}).join(''):a.map(row).join('');detail()}

function touch(x){x.updatedAt=new Date().toISOString()}
let writer=null,epoch=0;let markServer,refreshGroups;function persist(){if(served){markServer?.();return}try{localStorage.setItem('jot.writer.v1',JSON.stringify(items))}catch{toast('本机存储不可用，请复制 Markdown 保留更改')}}
async function detail(){const n=++epoch;writer?.destroy();writer=null;let x=chosen(),back=`<button type="button" class="mobile detail-back" data-page="list" aria-label="返回条目列表" title="返回条目列表">${icon('<path d="m14.5 5-7 7 7 7" stroke-linecap="round"/>')}</button>`;if(!x){$('.detail').innerHTML=back+'<p class="blank">选择或添加一个条目</p>';return}
let opts=(list,v,none)=>['',...list].map(s=>`<option value="${esc(s)}" ${s===v?'selected':''}>${esc(s||none)}</option>`).join('');
const check=x.t==='TODO'?`<input type="checkbox" aria-label="完成任务" data-check="${x.id}" ${x.done?'checked':''}><span class="task-divider" aria-hidden="true"></span>`:'';
const nextBtn=x.t==='TODO'&&!x.done?`<button class="iconbtn next-icon" data-next aria-pressed="${x.next}" aria-label="接下来" title="${x.next?'移出接下来':'加入接下来'}">${star(x.next)}</button>`:'';
const isToday=x.date===localDay(),dateLabel=dateText(x.date)||'设置日期';
const calendar=icon('<rect x="3" y="4" width="18" height="17" rx="4"/><path d="M3 9h18M7 13h2m2 0h2m2 0h2"/>');
const priorityMenu=x.t==='TODO'?`<details><summary class="iconbtn" aria-label="${x.p||'无'}优先级，选择优先级" title="${x.p||'无'}优先级">${flag(x.p)}</summary><div class="action-menu">${[...pr,''].map(p=>`<button data-priority="${p}" aria-pressed="${p===x.p}">${flag(p)}${p||'无'}优先级${p===x.p?' ✓':''}</button>`).join('')}</div></details>`:'';
$('.detail').innerHTML=`<header data-kind="${x.t==='TODO'?'待办':'笔记'}">${back}<div class="meta"><span class="crumb">${check}<label class="group-picker"><span aria-hidden="true">${esc(x.g||'未分组')}</span><select id="grp" aria-label="所属分组" title="更改分组">${opts(groups,x.g,'未分组')}</select></label></span><label class="date-control ${isToday?'is-today':''}">${calendar}${dateLabel}<input id="date" type="date" aria-label="设置日期" value="${esc(x.date)}"></label></div><div class="detail-actions">${priorityMenu}${nextBtn}<details><summary class="iconbtn" aria-label="更多条目操作" title="更多操作">${icon('<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/></g>')}</summary><div class="action-menu"><button data-info>详情</button><button data-history>历史版本</button><button data-source>显示 Markdown</button><button data-convert>转为${x.t==='TODO'?'笔记':'待办'}</button><button data-delete-item>删除${x.t==='TODO'?'待办':'笔记'}…</button></div></details></div></header>
<article><h1 class="${x.t==='TODO'?'task-title':''}"><input class="titlefield" aria-label="标题" value="${esc(x.title)}"></h1>

<div class="writing-area"><div class="tools" aria-label="编辑工具"><button data-action="table">▦ 表格</button><button data-action="image">▧ 图片</button><button data-action="row" hidden>＋ 行</button><button data-action="col" hidden>＋ 列</button><button data-action="delrow" hidden>删行</button><button data-action="delcol" hidden>删列</button></div><input id="file" type="file" accept="image/*" hidden><div id="writer"></div></div></article>`;const host=$('#writer');try{const w=await mountEditor(host,x.body,pic,body=>{if(n===epoch&&body!==x.body){x.body=body;touch(x);persist();const brief=document.querySelector(`[data-item="${x.id}"] span`);if(brief)brief.textContent=body.split('\n')[0]||'暂无正文'}},toast);if(n!==epoch){w.destroy();return}writer=w;$('#file').onchange=e=>{if(e.target.files[0])w.image(e.target.files[0]);e.target.value=''}}catch(err){console.error(err);if(n===epoch)host.textContent='编辑器未能启动：'+err.message}}
document.addEventListener('click',async e=>{const menu=e.target.closest('details');document.querySelectorAll('.detail-actions details[open]').forEach(m=>{if(m!==menu)m.open=false});let b=e.target.closest('button');if(!b)return;const d=b.dataset;if(menu)menu.open=false;
if('groups' in d){groupDialog(groups,async(op,name)=>{
  if(!validGroup(name))throw Error('请输入 1–32 个字符的名称，且不能与系统入口重名');
  if(op==='add'&&groups.includes(name))throw Error('分组已存在');
  if(served){let r;try{r=await fetch('/api/groups',{method:'POST',body:JSON.stringify({op,name})})}catch{throw Error('分组管理需要联网，笔记仍可离线编辑')}
    if(!r.ok)throw Error((await r.json()).message);groups.splice(0,groups.length,...await r.json())
  }else{if(op==='add')groups.push(name);else groups.splice(groups.indexOf(name),1);localStorage.setItem('jot.preview.groups',JSON.stringify(groups))}
  if(op==='delete'){if(!served){for(const x of items)if(x.g===name){x.g='';touch(x)}}fold.delete(name)}
  if(served)await refreshGroups?.();
  render()
});return}
if('info' in d){showInfo(chosen());return}
if('deleteItem' in d){const x=chosen();if(!x)return;const label=x.t==='TODO'?'待办':'笔记';
  if(!confirm(`删除${label}「${x.title||'无标题'}」？\n${served?'同步后，其他设备也将移除这条记录。':'此操作将从当前浏览器移除这条记录。'}`))return;
  try{if(served)await removeItem(x.id);else{items.splice(items.indexOf(x),1);render()}if(!chosen()||matchMedia('(width < 600px)').matches)page('list');toast(`已删除${label}`)}catch(err){toast(err.message||'删除失败，请重试')}return}
if('priority' in d){if(chosen().p===d.priority)return;touch(chosen());chosen().p=d.priority;render();return}
if(d.nav){const close=d.nav==='close';if(matchMedia('(width > 820px)').matches){$('.app').dataset.navCollapsed=String(close);try{localStorage.setItem('jot.ui.navCollapsed',String(close))}catch{}}else page(close?'list':'side');$(close?'.nav-open':'.nav-close').focus();return}
if(d.page){page(d.page);return}
if(b.id==='kind'){kind=kind==='TODO'?'笔记':'TODO';updateComposer();$('#newtitle').focus();return}
if('convert' in d){let x=chosen();touch(x);x.t=x.t==='TODO'?'笔记':'TODO';x.done=false;x.next=false;x.no=0;render();return}
if('history' in d){const x=chosen();if(served)openHistory(x,()=>syncPending?.(x.id));else toast('历史版本仅在连接 Jot 服务时可用');return}
if('source' in d){const id=chosen().id;editMarkdown(chosen(),(original,body)=>{const x=items.find(it=>it.id===id);if(!x||x.body!==original)return false;x.body=body;touch(x);render();return true});return}
if(d.action){if(d.action==='image')$('#file').click();else writer?.act(d.action);return}
if(d.next!==undefined){let x=chosen();if(!x.next&&nextCount()>=3){toast('「接下来」最多放 3 件，先移出一件');return}touch(x);x.next=!x.next;if(x.next)x.no=Math.max(0,...items.filter(y=>y.next&&y!==x).map(y=>y.no))+1;render();return}
if(d.move!==undefined){let list=visible(),i=list.findIndex(z=>z.id===+d.move),j=i+Number(b.getAttribute("d"));if(j<0||j>=list.length)return;touch(list[i]);touch(list[j]);[list[i].no,list[j].no]=[list[j].no,list[i].no];render();return}
if(d.view||d.filter||d.item||d.fold){if(d.view){view=d.view;query='';$('#q').value='';editing=false;page('list')}if(d.filter){filter=d.filter;editing=false}if(d.item){sel=+d.item;editing=false;page('detail')}if(d.fold)fold.has(d.fold)?fold.delete(d.fold):fold.add(d.fold);render()}});
document.addEventListener('change',e=>{let el=e.target;if(el.matches('.titlefield')){let x=chosen();const title=el.value.trim()||'无标题';if(title!==x.title)touch(x);x.title=title;el.value=x.title;persist();const b=document.querySelector(`[data-item="${x.id}"] b`);if(b)b.textContent=x.title;return}if(el.dataset.check){let t=items.find(x=>x.id===+el.dataset.check);touch(t);t.done=el.checked;if(t.done)t.next=false;render()}else if(['type','grp','prio','date'].includes(el.id)){touch(chosen());chosen()[{type:'t',grp:'g',prio:'p',date:'date'}[el.id]]=el.value;if(chosen().t!=="TODO"){chosen().next=false;chosen().done=false}render()}});
$('#q').oninput=e=>{query=e.target.value.trim();editing=false;render()};$('#q').onkeydown=e=>{if(e.key==='Enter')page('list')};
function quickTodo(){kind='TODO';page('list');updateComposer();$('#newtitle').focus()}
// Window activation and tab visibility can both fire for the same return.
let awaitingForeground=true;
function focusOnReturn(){
  if(!awaitingForeground||document.hidden||!document.hasFocus()||$('.app').inert)return;
  awaitingForeground=false;
  if(document.querySelector('dialog[open]'))return;
  // Keep a partially written note draft in its original mode.
  if(kind==='笔记'&&$('#newtitle').value){page('list');$('#newtitle').focus();return}
  quickTodo();
}
window.addEventListener('blur',()=>{awaitingForeground=true});
window.addEventListener('focus',()=>requestAnimationFrame(focusOnReturn));
document.addEventListener('visibilitychange',()=>{if(document.hidden)awaitingForeground=true;else requestAnimationFrame(focusOnReturn)});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||$('.app').inert||document.querySelector('dialog[open]'))return;
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k'){
    e.preventDefault();e.stopPropagation();if(!e.repeat)quickTodo();return;
  }
  if(e.key==='Escape'){const m=document.querySelector('.detail-actions details[open]');if(m){m.open=false;m.querySelector('summary').focus()}}
},true);
$('.compose').onsubmit=e=>{e.preventDefault();let v=$('#newtitle').value.trim();if(!v)return;let x=add({t:kind,title:v,g:!query&&groups.includes(view)?view:'',p:kind==='TODO'&&!query&&['高优先级','中优先级','低优先级'].includes(view)?view[0]:''});sel=x.id;editing=false;fold.delete(x.g||'未分组');$('#newtitle').value='';kind='TODO';render();page('list');toast(visible().includes(x)?'已添加':'已添加，当前筛选未展示')};
let syncPending,removeItem;
if(served){items.length=0;$('.app').inert=true;connect(items,()=>{$('.app').inert=false;render();focusOnReturn()},groups).then(mark=>{markServer=mark.mark;syncPending=mark.syncPending;removeItem=mark.removeItem;refreshGroups=mark.refreshGroups})}else{render();focusOnReturn()}
