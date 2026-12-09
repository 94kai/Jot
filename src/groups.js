export function groupDialog(sets,initial,change){
  const sep=' / ';
  const d=document.createElement('dialog');d.className='manage-groups';d.setAttribute('aria-label','管理分组');
  d.innerHTML='<h3>管理分组</h3><div class="group-tabs" role="tablist" aria-label="分组类型"><button type="button" role="tab" data-tab="todo">待办分组</button><button type="button" role="tab" data-tab="note">笔记分组</button></div><form data-top><input required maxlength="32" aria-label="新分组名称" placeholder="新分组名称"><button>添加</button></form><form data-sub class="sub-add" hidden><select data-parent aria-label="选择一级分类"></select><input required maxlength="32" aria-label="新二级分类名称" placeholder="新二级分类名称"><button>添加</button></form><ul></ul><p role="status"></p><button class="close">完成</button>';
  const topForm=d.querySelector('[data-top]'),topInput=topForm.querySelector('input'),subForm=d.querySelector('[data-sub]'),parent=subForm.querySelector('select'),subInput=subForm.querySelector('input'),ul=d.querySelector('ul'),msg=d.querySelector('[role=status]'),tabs=[...d.querySelectorAll('[data-tab]')];
  let type=initial==='todo'?'todo':'note',busy=false;
    const tops=()=>sets.note.filter(n=>!n.includes(sep));
  const subs=top=>sets.note.filter(n=>n.startsWith(top+sep));
  let focusMove=null;
  function draw(){
    for(const b of tabs){const on=b.dataset.tab===type;b.classList.toggle('sel',on);b.setAttribute('aria-selected',String(on))}
    topInput.placeholder=type==='todo'?'新待办分组名称':'新一级分类名称';topInput.setAttribute('aria-label',topInput.placeholder);
    subForm.hidden=type!=='note';
    if(type==='note'){
      const prev=parent.value,list=tops();
      parent.replaceChildren(...list.map(t=>new Option(t,t)));
      if(list.includes(prev))parent.value=prev;
      const disabled=!list.length;
      parent.disabled=disabled;subInput.disabled=disabled;subForm.querySelector('button').disabled=disabled;
      subInput.placeholder=disabled?'先建一级分类':'新二级分类名称';
    }
    ul.replaceChildren();
    const row=(name,top,canUp,canDown,delLabel,delText)=>{
      const li=document.createElement('li');
      if(top)li.className=name===top?'group-top':'group-sub';
      const text=document.createElement('span');
      text.textContent=top&&name!==top?name.slice(top.length+sep.length):name;
      const box=document.createElement('span');box.className='group-actions';
      const move=(dir,label,disabled)=>{
        const b=document.createElement('button');b.type='button';b.className='group-move';b.textContent=dir<0?'↑':'↓';
        b.title=b.ariaLabel=label;b.disabled=disabled;b.dataset.moveName=name;b.dataset.moveDir=String(dir);
        b.onclick=()=>{focusMove={name,dir};void apply('move',name,dir)};
        return b;
      };
      const del=document.createElement('button');del.textContent='删除';del.setAttribute('aria-label',delLabel);
      del.onclick=()=>{if(confirm(delText))void apply('delete',name)};
      box.append(move(-1,`上移「${name}」`,!canUp),move(1,`下移「${name}」`,!canDown),del);
      li.append(text,box);ul.append(li);
    };
    if(type==='todo'){
      sets.todo.forEach((name,i)=>row(name,'',i>0,i<sets.todo.length-1,`删除待办分组 ${name}`,`删除待办分组「${name}」？其中的待办会移到收件箱，不会被删除。`));
    }else{
      const list=tops();
      list.forEach((top,i)=>{
        row(top,top,i>0,i<list.length-1,`删除一级分类 ${top}`,`删除一级分类「${top}」？其下二级分类会一起删除，笔记会移到收件箱。`);
        const siblings=subs(top);
        siblings.forEach((path,k)=>row(path,top,k>0,k<siblings.length-1,`删除二级分类 ${path}`,`删除二级分类「${path}」？其中的笔记会移到「${top}」的直属笔记。`));
      });
    }
    if(focusMove){
      const buttons=[...ul.querySelectorAll('button[data-move-name]')].filter(b=>b.dataset.moveName===focusMove.name);
      const target=buttons.find(b=>+b.dataset.moveDir===focusMove.dir&&!b.disabled)||buttons.find(b=>!b.disabled);
      focusMove=null;target?.focus();
    }
  }
  async function apply(op,name,dir){
    if(busy)return;busy=true;msg.textContent='';
    try{await change(type,op,name,dir);topInput.value='';subInput.value='';draw()}catch(e){focusMove=null;msg.textContent=e.message}finally{busy=false}
  }
  for(const b of tabs)b.onclick=()=>{type=b.dataset.tab;msg.textContent='';draw();(type==='note'&&tops().length?subInput:topInput).focus()};
  topForm.onsubmit=e=>{e.preventDefault();const name=topInput.value.trim();if(!name)return;if(name.includes('/')){msg.textContent='名称不能包含斜杠';return}void apply('add',name)};
  subForm.onsubmit=e=>{e.preventDefault();const name=subInput.value.trim(),top=parent.value;if(!name||!top)return;if(name.includes('/')){msg.textContent='名称不能包含斜杠';return}void apply('add',top+sep+name)};
  d.querySelector('.close').onclick=()=>d.close();d.onclose=()=>d.remove();document.body.append(d);d.showModal();topInput.focus();
}
