import { $markSchema, $remark, $prose } from '@milkdown/kit/utils';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { toggleMark } from '@milkdown/kit/prose/commands';

// Underline has no Markdown delimiter. Only treat paired, literal <u> tags as marks.
const underlineSyntax = $remark('jotUnderline', () => function () {
  const data = this.data();
  (data.toMarkdownExtensions ??= []).push({handlers:{jotUnderline(node, parent, state, info) {
    return '<u>' + state.containerPhrasing(node, {...info,before:'>',after:'<'}) + '</u>';
  }}});
  return function visit(node) {
    if (!node.children) return;
    node.children.forEach(visit);
    const result=[], starts=[];
    for (const child of node.children) {
      if (child.type==='html' && /^<u>$/i.test(child.value)) starts.push(result.length);
      if (child.type==='html' && /^<\/u>$/i.test(child.value) && starts.length) {
        const index=starts.pop(), children=result.splice(index+1); result[index]={type:'jotUnderline',children};
      } else result.push(child);
    }
    node.children=result;
  };
});
const underline = $markSchema('jotUnderline', () => ({
  parseDOM:[{tag:'u'}], toDOM:()=>['u',0],
  parseMarkdown:{match:n=>n.type==='jotUnderline', runner(s,n,t){s.openMark(t);s.next(n.children);s.closeMark(t)}},
  toMarkdown:{match:m=>m.type.name==='jotUnderline',runner(s,m){s.withMark(m,'jotUnderline')}}
}));

const linkGlyph='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

function applyLink(view, from, to, text, href) {
  const link = view.state.schema.marks.link;
  const tr = view.state.tr;
  if (to > from) tr.delete(from, to);
  if (text) {
    tr.insertText(text, from);
    if (href) tr.addMark(from, from + text.length, link.create({ href }));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function removeLink(view, from, to) {
  const link = view.state.schema.marks.link;
  view.dispatch(view.state.tr.removeMark(from, to, link).scrollIntoView());
  view.focus();
}

function linkDialog(view, from, to, text, href, removable = false) {
  const dlg = document.createElement('dialog');
  dlg.className = 'link-dialog';
  dlg.setAttribute('aria-labelledby', 'link-dialog-title');
  const removeBtn = removable ? '<button type="button" data-remove>删除链接</button>' : '';
  dlg.innerHTML = `<form novalidate><h3 id="link-dialog-title">链接</h3>
    <label for="link-dialog-text">显示文本</label><input id="link-dialog-text" type="text" autocomplete="off">
    <label for="link-dialog-href">链接地址</label><input id="link-dialog-href" type="text" placeholder="https:// 或相对路径" autocomplete="off">
    <p role="status"></p><footer>${removeBtn}<button type="button" data-cancel>取消</button><button type="submit">保存</button></footer></form>`;
  const textInput = dlg.querySelector('#link-dialog-text');
  const hrefInput = dlg.querySelector('#link-dialog-href');
  const status = dlg.querySelector('[role=status]');
  textInput.value = text;
  hrefInput.value = href || '';
  dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
  if (removable) dlg.querySelector('[data-remove]').onclick = () => { removeLink(view, from, to); dlg.close(); };
  dlg.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const nextText = textInput.value.trim();
    const nextHref = hrefInput.value.trim();
    if (nextHref && !isSafeHref(nextHref)) { status.textContent = '链接地址包含不支持的协议'; return; }
    applyLink(view, from, to, nextText, nextHref);
    dlg.close();
  };
  dlg.onclose = () => dlg.remove();
  document.body.append(dlg);
  dlg.showModal();
  hrefInput.focus();
  hrefInput.select();
}

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:', 'ftp:']);
function isSafeHref(href) {
  const trimmed = String(href || '').trim();
  if (!trimmed) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1];
  return !scheme || SAFE_PROTOCOLS.has(`${scheme.toLowerCase()}:`);
}
const safeHref = (href) => (isSafeHref(href) ? String(href || '').trim() : '');

// Render a link with no extra DOM inside its anchor. Content lives directly in
// the anchor so native caret motion (and arrow keys) crosses the link normally;
// the edit affordance is a floating button instead of a child of the link.
export function linkMarkView(mark) {
  const dom = document.createElement('a');
  dom.dataset.jotLink = '';
  const sync = (next) => {
    const href = safeHref(next.attrs.href);
    if (href) dom.setAttribute('href', href); else dom.removeAttribute('href');
    if (next.attrs.title) dom.title = next.attrs.title; else dom.removeAttribute('title');
  };
  sync(mark);
  return { dom, update(next) { sync(next); return true; } };
}

const linkTools=$prose(()=>new Plugin({view(view){
  const edit=document.createElement('button');
  edit.type='button';edit.className='link-edit-float';edit.title='编辑链接';edit.setAttribute('aria-label','编辑链接');edit.textContent='\u270e';edit.hidden=true;document.body.append(edit);
  let anchor=null,hideTimer=0;
  const hide=()=>{clearTimeout(hideTimer);hideTimer=0;anchor=null;edit.hidden=true};
  const scheduleHide=()=>{clearTimeout(hideTimer);hideTimer=setTimeout(()=>{if(!edit.matches(':hover'))hide()},240)};
  const show=link=>{
    anchor=link;clearTimeout(hideTimer);hideTimer=0;
    const rect=link.getBoundingClientRect();
    if(!rect.width)return;
    edit.style.left=Math.max(8,Math.min(innerWidth-8,rect.left+rect.width/2))+'px';
    edit.style.top=Math.max(8,rect.top-30)+'px';
    edit.hidden=false;
  };
  const over=event=>{
    if(!view.editable)return hide();
    const link=event.target.closest?.('a[href],a[data-jot-link]');
    if(!link||!view.dom.contains(link)||link===anchor)return;
    show(link);
  };
  const out=event=>{
    if(!anchor)return;
    if(event.relatedTarget&&(anchor.contains(event.relatedTarget)||edit.contains(event.relatedTarget)))return;
    scheduleHide();
  };
  const scroll=()=>hide();
  view.dom.addEventListener('pointerover',over);
  view.dom.addEventListener('pointerout',out);
  view.dom.addEventListener('mouseleave',scheduleHide);
  edit.addEventListener('pointerenter',()=>{clearTimeout(hideTimer);hideTimer=0});
  edit.addEventListener('pointerleave',scheduleHide);
  edit.addEventListener('mousedown',event=>event.preventDefault());
  edit.addEventListener('click',event=>{
    event.preventDefault();event.stopPropagation();
    if(!anchor)return;
    const link=anchor,text=link.textContent||'',href=link.getAttribute('href')||'';
    let from=0;
    try{from=view.posAtDOM(link,0)}catch{hide();return}
    hide();
    linkDialog(view,from,from+text.length,text,href,true);
  });
  window.addEventListener('scroll',scroll,true);
  window.addEventListener('resize',scroll);
  return {
    update(_current,prev){if(prev.doc!==view.state.doc)hide()},
    destroy(){
      clearTimeout(hideTimer);
      window.removeEventListener('scroll',scroll,true);
      window.removeEventListener('resize',scroll);
      view.dom.removeEventListener('pointerover',over);
      view.dom.removeEventListener('pointerout',out);
      view.dom.removeEventListener('mouseleave',scheduleHide);
      edit.remove();
    },
  };
}}));

const formats=[['strong','加粗','B'],['emphasis','斜体','I'],['strike_through','删除线','S'],['jotUnderline','下划线','U'],['link','链接',linkGlyph]];
const bubble=$prose(()=>new Plugin({view(view){
  const menu=document.createElement('div');menu.className='format-bubble';menu.setAttribute('role','toolbar');menu.setAttribute('aria-label','选中文字格式');menu.hidden=true;document.body.append(menu);
  const events=new AbortController(), opts={signal:events.signal};let frame=0;
  for(const [key,label,glyph] of formats){const b=document.createElement('button');b.type='button';b.dataset.mark=key;b.title=label;b.setAttribute('aria-label',label);b.innerHTML=glyph;menu.append(b);
    b.onmousedown=e=>e.preventDefault();b.onclick=()=>{const {state,dispatch}=view;
      if(key==='link'){const sel=state.selection;if(sel instanceof TextSelection&&!sel.empty){const t=state.doc.textBetween(sel.from,sel.to);linkDialog(view,sel.from,sel.to,t,t);}return}
      toggleMark(state.schema.marks[key])(state,dispatch);view.focus();schedule()};}
  function draw(){frame=0;const sel=view.state.selection, native=document.getSelection();menu.hidden=true;
    if(!view.editable||!(sel instanceof TextSelection)||sel.empty||view.composing||!native?.rangeCount||!view.dom.contains(native.anchorNode)||!view.dom.contains(native.focusNode)||!view.hasFocus()&&!menu.contains(document.activeElement))return;
    const rect=native.getRangeAt(0).getBoundingClientRect(),clip=view.dom.closest('.detail').getBoundingClientRect(),top=Math.max(0,clip.top),bottom=Math.min(innerHeight,clip.bottom);
    if(!rect.width||rect.bottom<top||rect.top>bottom)return;
    let enabled=false;for(const b of menu.children){if(b.dataset.mark==='link'){b.disabled=false;enabled=true;continue}const type=view.state.schema.marks[b.dataset.mark];b.disabled=!toggleMark(type)(view.state);b.setAttribute('aria-pressed',String(view.state.doc.rangeHasMark(sel.from,sel.to,type)));enabled ||= !b.disabled}if(!enabled)return;
    menu.hidden=false;const h=menu.offsetHeight,w=menu.offsetWidth;menu.style.left=Math.max(6,Math.min(innerWidth-w-6,(rect.left+rect.right-w)/2))+'px';menu.style.top=Math.max(4,Math.min(bottom-h-4,rect.top-h-7>=top?rect.top-h-7:rect.bottom+7))+'px';
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
  for(const name of ['selectionchange','focusin','focusout','compositionend'])document.addEventListener(name,schedule,opts);
  window.addEventListener('scroll',schedule,{...opts,capture:true});window.addEventListener('resize',schedule,opts);
  return {update:schedule,destroy(){events.abort();cancelAnimationFrame(frame);menu.remove()}};
}}));
export const selectionFormatting=[...underlineSyntax,...underline,bubble,linkTools];
