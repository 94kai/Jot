export function login(){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');
    dialog.className='connect-dialog';dialog.setAttribute('aria-labelledby','connect-title');
    dialog.innerHTML=`<form novalidate><div class="connect-brand"><span aria-hidden="true">J.</span> Jot</div>
      <h2 id="connect-title">连接你的 Jot</h2><p class="connect-hint">用服务端 Token 连接此设备，下次打开无需再输入。</p>
      <label for="connect-token">服务端 Token</label><div class="connect-field"><input id="connect-token" type="password" placeholder="粘贴 Token" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="connect-message"><button type="button" class="reveal" aria-label="显示 Token" title="显示 Token">显示</button></div>
      <p id="connect-message" role="status" aria-live="polite"></p><button class="connect-submit" type="submit" disabled>连接 Jot</button>
      <details><summary>在哪里找到 Token？</summary><p>在运行 Jot 的电脑上，打开服务端数据目录里的 <code>token</code> 文件，复制文件内容。</p></details></form>`;
    const form=dialog.querySelector('form'),input=form.querySelector('input'),reveal=form.querySelector('.reveal'),submit=form.querySelector('.connect-submit'),message=form.querySelector('[role=status]');
    let busy=false;
    const refresh=()=>{submit.disabled=busy||!input.value.trim();submit.textContent=busy?'正在连接…':'连接 Jot';input.readOnly=busy;form.setAttribute('aria-busy',String(busy))};
    input.oninput=()=>{message.textContent='';input.removeAttribute('aria-invalid');refresh()};
    reveal.onclick=()=>{const hide=input.type==='text';input.type=hide?'password':'text';reveal.textContent=hide?'显示':'隐藏';reveal.title=reveal.ariaLabel=hide?'显示 Token':'隐藏 Token';input.focus()};
    form.onsubmit=async e=>{e.preventDefault();const token=input.value.trim();if(!token||busy)return;busy=true;message.textContent='';refresh();
      try{const r=await fetch('/api/login',{method:'POST',body:token});if(!r.ok){if(r.status===401)input.setAttribute('aria-invalid','true');message.textContent=r.status===401?'Token 不正确，请重新复制后再试。':'服务暂时不可用，请稍后重试。';return}
        input.value='';dialog.close();dialog.remove();resolve();
      }catch{message.textContent='未能连接服务端，请检查网络后重试。'}finally{busy=false;refresh();if(dialog.open)input.focus()}
    };
    dialog.oncancel=e=>e.preventDefault();document.body.append(dialog);dialog.showModal();input.focus();
  });
}
