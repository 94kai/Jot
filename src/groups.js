export function groupDialog(sets,initial,change){
  const d=document.createElement('dialog');d.className='manage-groups';d.setAttribute('aria-label','管理分组');
  d.innerHTML='<h3>管理分组</h3><div class="group-tabs" role="tablist" aria-label="分组类型"><button type="button" role="tab" data-tab="todo">待办分组</button><button type="button" role="tab" data-tab="note">笔记分组</button></div><form><input required maxlength="32" aria-label="新分组名称" placeholder="新分组名称"><button>添加</button></form><ul></ul><p role="status"></p><button class="close">完成</button>';
  const input=d.querySelector('input'),ul=d.querySelector('ul'),msg=d.querySelector('[role=status]'),tabs=[...d.querySelectorAll('[data-tab]')];
  let type=initial==='todo'?'todo':'note',busy=false;
  const label=()=>type==='todo'?'待办':'笔记';
  function draw(){
    for(const b of tabs){const on=b.dataset.tab===type;b.classList.toggle('sel',on);b.setAttribute('aria-selected',String(on))}
    input.placeholder=`新${label()}分组名称`;input.setAttribute('aria-label',`新${label()}分组名称`);
    ul.replaceChildren();
    for(const name of sets[type]){
      const li=document.createElement('li'),text=document.createElement('span'),btn=document.createElement('button');
      text.textContent=name;btn.textContent='删除';btn.setAttribute('aria-label',`删除${label()}分组 ${name}`);
      btn.onclick=()=>{if(confirm(`删除${label()}分组「${name}」？其中的${label()}会移到未分组，不会被删除。`))void apply('delete',name)};
      li.append(text,btn);ul.append(li);
    }
  }
  async function apply(op,name){
    if(busy)return;busy=true;msg.textContent='';
    try{await change(type,op,name);input.value='';draw()}catch(e){msg.textContent=e.message}finally{busy=false}
  }
  for(const b of tabs)b.onclick=()=>{type=b.dataset.tab;msg.textContent='';draw();input.focus()};
  draw();d.querySelector('form').onsubmit=e=>{e.preventDefault();void apply('add',input.value.trim())};d.querySelector('.close').onclick=()=>d.close();d.onclose=()=>d.remove();document.body.append(d);d.showModal();input.focus();
}
