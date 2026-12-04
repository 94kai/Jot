export function groupDialog(groups,change){
  const d=document.createElement('dialog');d.className='manage-groups';d.setAttribute('aria-label','管理分组');d.innerHTML='<h3>管理分组</h3><form><input required maxlength="32" aria-label="新分组名称" placeholder="新分组名称"><button>添加</button></form><ul></ul><p role="status"></p><button class="close">完成</button>';
  const input=d.querySelector('input'),ul=d.querySelector('ul'),msg=d.querySelector('[role=status]');let busy=false;
  async function apply(op,name){if(busy)return;busy=true;msg.textContent='';try{await change(op,name);input.value='';draw()}catch(e){msg.textContent=e.message}finally{busy=false}}
  function draw(){ul.replaceChildren();for(const name of groups){const li=document.createElement('li'),text=document.createElement('span'),btn=document.createElement('button');text.textContent=name;btn.textContent='删除';btn.setAttribute('aria-label','删除分组 '+name);btn.onclick=()=>{if(confirm(`删除「${name}」？其中的笔记和待办会移到未分组，不会被删除。`))void apply('delete',name)};li.append(text,btn);ul.append(li)}}
  draw();d.querySelector('form').onsubmit=e=>{e.preventDefault();void apply('add',input.value.trim())};d.querySelector('.close').onclick=()=>d.close();d.onclose=()=>d.remove();document.body.append(d);d.showModal();input.focus();
}
