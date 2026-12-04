const dateFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const stamp=s=>Number.isFinite(Date.parse(s))?dateFormat.format(new Date(s)):'时间未记录';
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
function button(text,fn){const b=el('button','jh-button',text);b.type='button';b.onclick=fn;return b}

// Strip common ends first. On a large changed span, show one replacement
// rather than allocate an unbounded quadratic LCS matrix.
function compare(a,b){
  const limit=20000,lines=s=>s?s.split('\n',limit+1):[],left=lines(a),right=lines(b);
  const huge=left.length>limit||right.length>limit;
  const runs=[];
  function run(sign,lines,start,end){
    if(start===end)return;
    const last=runs.at(-1);
    if(last?.sign===sign&&last.lines===lines&&last.end===start)last.end=end;
    else runs.push({sign,lines,start,end});
  }
  let i=0,j=0,m=left.length,n=right.length;
  if(!huge){
    while(i<m&&i<n&&left[i]===right[i])i++;
    j=i;run(' ',left,0,i);
    while(i<m&&j<n&&left[m-1]===right[n-1]){m--;n--}
  }
  const cols=n-j+1,cells=(m-i+1)*cols;
  // Also bound work for long, almost-identical Markdown lines: comparing
  // strings in each cell is not necessarily constant time.
  const coarse=huge||cells>400000||(m-i)*b.length+(n-j)*a.length>20000000;
  if(!coarse&&i<m&&j<n){
    const dp=new Uint16Array(cells),si=i,sj=j;
    for(let x=m-1;x>=si;x--)for(let y=n-1,k=(x-si)*cols+n-1-sj;y>=sj;y--,k--)
      dp[k]=left[x]===right[y]?1+dp[k+cols+1]:Math.max(dp[k+1],dp[k+cols]);
    while(i<m&&j<n){const k=(i-si)*cols+j-sj;
      if(left[i]===right[j]){run(' ',left,i,i+1);i++;j++}
      else if(dp[k+cols]>=dp[k+1]){run('-',left,i,i+1);i++}
      else{run('+',right,j,j+1);j++}
    }
  }
  run('-',left,i,m);run('+',right,j,n);run(' ',left,m,left.length);
  return {runs,coarse,huge};
}

// Bounded preview for long blocks, showing both removed and added lines.
// Copy uses the source, not the abbreviated preview.
function diffView(diff){
  const box=el('div','jh-diff');box.tabIndex=0;box.setAttribute('aria-label','Markdown 正文差异：减号为旧版， 加号为最新版本');
  let rows=0,clipped=false;
  const gap=msg=>box.append(el('div','jh-gap',msg));
  for(const {sign,lines,start,end} of diff.runs){
    if(rows>=180){gap('其余差异已折叠，可复制完整差异');break}
    const count=end-start,max=sign===' '?4:60;
    for(let i=start;i<end;i++){
      if(count>max&&i===start+max/2){
        if(diff.huge&&end===20001){gap('其余行已折叠');break}
        gap(`${count-max} 行${sign===' '?'相同':'已折叠'}`);i=end-max/2;
      }
      const row=el('div','jh-line');row.dataset.sign=sign;
      const text=lines[i];clipped||=text.length>360;
      row.append(el('span','jh-sign',sign),el('code','',text.length>360?text.slice(0,360)+'…':text||'\u00a0'));box.append(row);rows++;
    }
  }
  if(clipped)gap('长行仅显示开头，复制差异可获取完整内容');
  return box;
}

const fields={title:'标题',t:'类型',g:'分组',p:'优先级',date:'计划日期',done:'已完成',next:'接下来',no:'排序'};
const value=v=>v===true?'是':v===false?'否':String(v||'无');
function comparison(panel,old,now){
  const a=old.body??'',b=now.body??'',diff=a===b?null:compare(a,b);
  const meta=Object.entries(fields).filter(([k])=>old[k]!==now[k]).map(([k,label])=>`${label}：${value(old[k])} → ${value(now[k])}`);
  const head=el('div','jh-compare-head');head.append(el('div','jh-label','正文比较 · MARKDOWN'),el('h3','',`v${old.rev} → v${now.rev}`),el('p','jh-sub','所选旧版 → 最新已同步版本（不含待同步更改）'));
  const status=el('p','jh-feedback');status.setAttribute('role','status');
  function copy(label,get){return button(label,async()=>{try{await navigator.clipboard.writeText(get());status.textContent=label==='复制差异'?'已复制版本差异':'已复制旧版正文'}catch{status.textContent='无法复制，请允许此站点使用剪贴板后重试'}})}
  function copyDiff(){
    const out=[`--- v${old.rev}`,`+++ v${now.rev}`,...meta];
    if(!diff)out.push('Markdown 正文相同');
    else if(diff.huge){
      // Avoid a line-sized array for multi-megabyte documents of tiny lines.
      for(const [sign,s] of [['-',a],['+',b]])if(s){out.push(sign);for(let i=0;i<s.length;i+=32000)out.push(s.slice(i,i+32000).replaceAll('\n','\n'+sign));out.push('\n')}
      return out.slice(0,2+meta.length).join('\n')+'\n'+out.slice(2+meta.length).join('');
    }else for(const {sign,lines,start,end} of diff.runs)for(let i=start;i<end;i++)out.push(sign+lines[i]);
    return out.join('\n');
  }
  const actions=el('div','jh-actions');actions.append(copy('复制旧版正文',()=>a),copy('复制差异',copyDiff),status);
  panel.replaceChildren(head,actions);
  if(meta.length){const info=el('div','jh-meta');info.append(el('strong','','条目信息变更'));for(const s of meta)info.append(el('div','',s));panel.append(info)}
  if(!diff){panel.append(state('正文相同',meta.length?'此版本只更改了条目信息。':'两个版本的 Markdown 正文和条目信息相同。'));return}
  const legend=el('div','jh-legend');legend.append(el('span','jh-del','− 旧版删除'),el('span','jh-add','+ 最新新增'));
  if(diff.coarse)panel.append(el('p','jh-sub','改动范围较大，按整段替换展示。'));
  panel.append(legend,diffView(diff));
}

function state(title,hint,retry){const s=el('div','jh-state');s.append(el('strong','',title),el('p','jh-sub',hint));if(retry)s.append(button('重新读取',retry));return s}
async function get(url,signal){
  const r=await fetch(url,{signal,cache:'no-store'});
  if(!r.ok)throw Error(r.status===401?'请关闭此窗口并重新连接账户。':r.status===404?'服务端未找到该记录；新建条目请先完成同步。':`服务端暂时无法读取记录（${r.status}）。`);
  return r.json();
}
const errorHint=e=>e instanceof TypeError?'请检查网络连接后重试。':e.message;

export function openHistory(item,syncPending){
  const dlg=el('dialog','jh-dialog');dlg.setAttribute('aria-label','版本历史');
  dlg.innerHTML=`<div class="jh-top"><div><div class="jh-label">JOT / VERSION HISTORY</div><h2>版本历史</h2><p class="jh-caption"></p></div><button type="button" class="jh-close" autofocus aria-label="关闭版本历史">×</button></div><div class="jh-layout"><div class="jh-sidebar"><div class="jh-list-head"><strong>历史版本</strong><span></span></div><div class="jh-list" role="group" aria-label="选择旧版本"></div></div><div class="jh-panel"></div></div>`;
  const $=q=>dlg.querySelector(q),panel=$('.jh-panel'),list=$('.jh-list'),caption=$('.jh-caption');
  caption.textContent=item.title||'无标题';$('.jh-close').onclick=()=>dlg.close();
  const base='/api/items/'+encodeURIComponent(item.id)+'/history',initial=new AbortController();
  let detailRequest,active;
  dlg.onclose=()=>{initial.abort();detailRequest?.abort();dlg.remove()};document.body.append(dlg);dlg.showModal();
  async function load(){
    panel.replaceChildren(state('正在读取版本…','加载服务端已保存的记录。'));
    try{
      try{await syncPending?.()}catch{/* Offline or pending edits do not invalidate saved versions. */}
      if(!dlg.open)return;
      const {current,versions}=await get(base,initial.signal);if(!dlg.open)return;
      caption.textContent=current.title||'无标题';$('.jh-list-head span').textContent=versions.length;
      if(!versions.length){panel.replaceChildren(state('还没有历史版本','当前版本已保存。下次更改同步后，可在这里查看这次的版本。'));return}
      async function select(v,btn){
        detailRequest?.abort();const ctrl=detailRequest=new AbortController();
        active?.setAttribute('aria-pressed','false');active=btn;btn.setAttribute('aria-pressed','true');
        panel.scrollTop=0;panel.replaceChildren(state(`正在读取 v${v.rev}…`,'正在准备正文比较。'));
        try{const old=await get(`${base}/${encodeURIComponent(v.rev)}`,ctrl.signal);if(!ctrl.signal.aborted&&dlg.open)comparison(panel,old,current)}
        catch(e){if(!ctrl.signal.aborted)panel.replaceChildren(state('无法读取此版本',errorHint(e),()=>select(v,btn)))}
      }
       const extra=versions.filter(v=>v.intermediate).length;
       let expanded=false;
       function draw(){const shown=expanded?versions:versions.filter(v=>!v.intermediate);list.replaceChildren();$('.jh-list-head span').textContent=shown.length;
         for(const v of shown){const btn=button('',()=>select(v,btn));btn.className='jh-version';btn.setAttribute('aria-pressed','false');const top=el('span','jh-vtop');top.append(el('b','',`v${v.rev}`),el('time','',stamp(v.updatedAt)));btn.append(top,el('span','jh-vtitle',v.title||'无标题'));list.append(btn)}
         if(extra){const toggle=button(expanded?'收起中间版本':`显示 ${extra} 个中间版本`,()=>{expanded=!expanded;draw()});toggle.setAttribute('aria-expanded',String(expanded));list.append(toggle)}
         select(shown[0],list.firstElementChild);
       }draw();
    }catch(e){if(!initial.signal.aborted)panel.replaceChildren(state('无法读取版本历史',errorHint(e),load))}
  }
  void load();
}
