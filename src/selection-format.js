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
const formats=[['strong','加粗','B'],['emphasis','斜体','I'],['strike_through','删除线','S'],['jotUnderline','下划线','U']];
const bubble=$prose(()=>new Plugin({view(view){
  const menu=document.createElement('div');menu.className='format-bubble';menu.setAttribute('role','toolbar');menu.setAttribute('aria-label','选中文字格式');menu.hidden=true;document.body.append(menu);
  const events=new AbortController(), opts={signal:events.signal};let frame=0;
  for(const [key,label,glyph] of formats){const b=document.createElement('button');b.type='button';b.dataset.mark=key;b.title=label;b.setAttribute('aria-label',label);b.textContent=glyph;menu.append(b);
    b.onmousedown=e=>e.preventDefault();b.onclick=()=>{const {state,dispatch}=view;toggleMark(state.schema.marks[key])(state,dispatch);view.focus();schedule()};}
  function draw(){frame=0;const sel=view.state.selection, native=document.getSelection();menu.hidden=true;
    if(!view.editable||!(sel instanceof TextSelection)||sel.empty||view.composing||!native?.rangeCount||!view.dom.contains(native.anchorNode)||!view.dom.contains(native.focusNode)||!view.hasFocus()&&!menu.contains(document.activeElement))return;
    const rect=native.getRangeAt(0).getBoundingClientRect(),clip=view.dom.closest('.detail').getBoundingClientRect(),top=Math.max(0,clip.top),bottom=Math.min(innerHeight,clip.bottom);
    if(!rect.width||rect.bottom<top||rect.top>bottom)return;
    let enabled=false;for(const b of menu.children){const type=view.state.schema.marks[b.dataset.mark];b.disabled=!toggleMark(type)(view.state);b.setAttribute('aria-pressed',String(view.state.doc.rangeHasMark(sel.from,sel.to,type)));enabled ||= !b.disabled}if(!enabled)return;
    menu.hidden=false;const h=menu.offsetHeight,w=menu.offsetWidth;menu.style.left=Math.max(6,Math.min(innerWidth-w-6,(rect.left+rect.right-w)/2))+'px';menu.style.top=Math.max(4,Math.min(bottom-h-4,rect.top-h-7>=top?rect.top-h-7:rect.bottom+7))+'px';
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
  for(const name of ['selectionchange','focusin','focusout','compositionend'])document.addEventListener(name,schedule,opts);
  window.addEventListener('scroll',schedule,{...opts,capture:true});window.addEventListener('resize',schedule,opts);
  return {update:schedule,destroy(){events.abort();cancelAnimationFrame(frame);menu.remove()}};
}}));
export const selectionFormatting=[...underlineSyntax,...underline,bubble];
