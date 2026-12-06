export function editMarkdown(item,save,canEdit){
  const original=item.body,dlg=document.createElement('dialog');
  dlg.className='source-dialog';dlg.setAttribute('aria-labelledby','source-heading');
  dlg.innerHTML=`<header><small>正文编辑</small><h2 id="source-heading">Markdown 源码</h2><p></p></header>
    <textarea aria-label="Markdown 正文源码" spellcheck="false" autofocus></textarea>
    <footer><span role="status"></span><button type="button" data-cancel>取消</button><button type="button" data-save>保存修改</button></footer>`;
  const field=dlg.querySelector('textarea'),status=dlg.querySelector('[role=status]'),submit=dlg.querySelector('[data-save]');
  dlg.querySelector('header p').textContent=item.title;field.value=original;
  const initialValue=field.value;
  let composing=false;
  function update(){const modified=field.value!==initialValue;field.readOnly=!canEdit()&&!modified&&!composing;submit.disabled=!modified||field.readOnly;status.textContent=field.readOnly?'同步后可修改，目前仅可复制':modified?'有未保存的修改':'可复制或粘贴 Markdown'}
  update();field.oninput=update;dlg.addEventListener('accesschange',update);
  field.addEventListener('compositionstart',()=>{if(!field.readOnly)composing=true});field.addEventListener('compositionend',()=>{composing=false;update()});
  submit.onclick=()=>{if(submit.disabled)return;if(!save(original,field.value)){status.textContent='正文已有其他修改。请复制此处草稿后重新打开。';return}dlg.close()};
  dlg.querySelector('[data-cancel]').onclick=()=>dlg.close();
  dlg.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}};
  dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();field.setSelectionRange(0,0);
}
