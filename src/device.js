const key='jot.device.v1',nameKey='jot.device.name.v1';
const validName=name=>[...name].length<=32&&!/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(name);

function deviceClass(){
  const ua=navigator.userAgent;
  const platform=/Android/i.test(ua)?'android':/iPhone|iPad|iPod/i.test(ua)?'ios':/Macintosh|Mac OS X/i.test(ua)?'mac':/Windows/i.test(ua)?'windows':/Linux/i.test(ua)?'linux':'other';
  // Some older Android WebViews lack the “wv” token but use Version/4.0 Chrome/….
  if(platform==='android'&&(/;\s*wv\b/i.test(ua)||/Version\/4\.0\s+Chrome\//i.test(ua)))return 'android-webview';
  const pwa=navigator.standalone===true||matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)').matches;
  return `${platform}-${pwa?'pwa':'browser'}`;
}

function newUUID(){
  // getRandomValues is also available in WebViews predating crypto.randomUUID().
  const b=crypto.getRandomValues(new Uint8Array(16));
  b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

function localDevice(){
  let id=localStorage.getItem(key);
  if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id||'')){
    id=newUUID();localStorage.setItem(key,id);
  }
  return {id,name:localStorage.getItem(nameKey)||''};
}

// Pulls and mutations share the UUID. A nickname is optional, not an identity claim.
export function deviceHeaders(){
  if(!document.documentElement.hasAttribute('data-jot-server'))return {};
  try{
    const {id,name}=localDevice(),headers={'X-Jot-Device':`${deviceClass()}:${id}`};
    if(name&&validName(name))headers['X-Jot-Device-Name']=encodeURIComponent(name);
    return headers;
  }catch{return {}} // Missing diagnostics must not block sync or saving the note.
}

export function setupDeviceSettings(toast){
  const trigger=document.createElement('button');trigger.type='button';trigger.className='device-settings';
  trigger.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2.5"/><path d="M8 20h8m-4-3v3"/></svg>本机设备';
  trigger.setAttribute('aria-haspopup','dialog');document.querySelector('.sidefoot').after(trigger);
  trigger.onclick=()=>{
    const [platform,mode]=deviceClass().split('-');
    const label=({android:'Android',ios:'iOS',mac:'Mac',windows:'Windows',linux:'Linux',other:'本机'})[platform]+' '+({webview:'WebView',pwa:'PWA',browser:'浏览器'})[mode];
    const dlg=document.createElement('dialog');dlg.className='device-dialog';dlg.setAttribute('aria-labelledby','device-heading');
    dlg.innerHTML=`<form><header><small>设备设置</small><h2 id="device-heading" tabindex="-1" autofocus>本机设备</h2><p>为这台设备起个名字，方便在编辑记录和同步记录中找到它。</p></header>
      <label for="device-name">设备昵称 <span>可选</span></label><input id="device-name" type="text" autocomplete="off" aria-describedby="device-name-hint"><p id="device-name-hint"></p>
      <div class="device-identity"><div><strong>设备编号</strong><button type="button" data-copy>复制编号</button></div><code></code><p>编号保存在这个浏览器中。改名不换号，清除本站数据后会生成新编号。</p></div>
      <p class="device-feedback" role="status"></p><footer><button type="button" data-close>关闭</button><button type="submit">保存</button></footer></form>`;
    const find=s=>dlg.querySelector(s),form=find('form'),input=find('input'),code=find('code'),copy=find('[data-copy]'),save=find('[type=submit]'),status=find('[role=status]');
    input.placeholder='例如：书房 Mac';find('#device-name-hint').textContent=`留空使用默认名称「${label}」，最多 32 个字符。`;
    try{const {id,name}=localDevice();code.textContent=id;input.value=name}
    catch{code.textContent='编号不可用';status.textContent='浏览器无法保存设备标识。仍可正常同步，但记录可能无法区分本机。';input.disabled=copy.disabled=save.disabled=true}
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(code.textContent);status.textContent='已复制设备编号'}catch{status.textContent='请直接选中上方编号复制。'}};
    form.onsubmit=e=>{e.preventDefault();if(save.disabled)return;const name=input.value.trim();
      if(!validName(name)){input.setAttribute('aria-invalid','true');status.textContent='昵称最多 32 个字符，且不能含有控制字符。';input.focus();return}
      try{if(name)localStorage.setItem(nameKey,name);else localStorage.removeItem(nameKey)}catch{status.textContent='未能保存昵称，请检查浏览器的存储设置。';return}
      dlg.close();toast(name?'设备昵称已保存':'已使用默认设备名称');
    };
    input.oninput=()=>{input.removeAttribute('aria-invalid');status.textContent=''};
    find('[data-close]').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
  };
}
