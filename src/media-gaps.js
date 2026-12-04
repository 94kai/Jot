import { $prose } from '@milkdown/kit/utils';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';

// Hit areas belong to the editor view, never to the Markdown document.
const image = n => n?.type.name === 'image';
const media = n => n?.type.name === 'table' || (n?.type.name === 'paragraph' && n.childCount > 0 && Array.from({length:n.childCount},(_,i)=>n.child(i)).every(image));
function enterGap(view,pos,inline){
  const tr=view.state.tr;
  if(!inline){tr.insert(pos,view.state.schema.nodes.paragraph.create());pos++}
  tr.setSelection(TextSelection.create(tr.doc,pos));view.dispatch(tr.scrollIntoView());view.focus();
}
function widget(pos,inline){return Decoration.widget(pos,(view,getPos)=>{
  const el=document.createElement('span');el.className='media-gap '+(inline?'inline-gap':'block-gap');el.setAttribute('aria-hidden','true');
  el.onmousedown=e=>{if(e.button===0)e.preventDefault()};
  el.onclick=e=>{e.preventDefault();const p=getPos();if(typeof p==='number')enterGap(view,p,inline)};
  return el;
},{side:-1,key:inline?'inline-media-gap':'block-media-gap',stopEvent:()=>true,ignoreSelection:true})}
function decorations(doc){const gaps=[];
  doc.forEach((node,pos,index)=>{const prev=doc.maybeChild(index-1);
    if((media(node)||media(prev))&&!(prev?.isTextblock&&!prev.content.size)&&!(node.isTextblock&&!node.content.size))gaps.push(widget(pos,false));
  });
  if(media(doc.lastChild))gaps.push(widget(doc.content.size,false));
  doc.descendants((node,pos)=>{if(!node.isTextblock)return;node.forEach((child,offset,i)=>{if(i&&image(child)&&image(node.child(i-1)))gaps.push(widget(pos+1+offset,true))});return false});
  return DecorationSet.create(doc,gaps);
}
export const mediaGaps=$prose(()=>new Plugin({
  state:{init:(_,s)=>decorations(s.doc),apply:(tr,old)=>tr.docChanged?decorations(tr.doc):old},
  props:{decorations(s){return this.getState(s)},handleDOMEvents:{mousedown(view,e){
    if(e.button!==0||e.target!==view.dom||!media(view.state.doc.lastChild))return false;
    const end=view.nodeDOM(view.state.doc.content.size-view.state.doc.lastChild.nodeSize);
    if(!end||e.clientY<end.getBoundingClientRect().bottom)return false;
    e.preventDefault();enterGap(view,view.state.doc.content.size,false);return true;
  }}}
}));
