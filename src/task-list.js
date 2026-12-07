import {InputRule} from '@milkdown/kit/prose/inputrules';
import {canJoin,findWrapping} from '@milkdown/kit/prose/transform';

// A typing shortcut, not a rewrite of stored Markdown or arbitrary bracketed text.
export const taskInputRule=new InputRule(/^\[([ xX]?)\] $/,(state,match,start,end)=>{
  const {paragraph,list_item,bullet_list}=state.schema.nodes;
  const tr=state.tr.delete(start,end),pos=tr.doc.resolve(start);
  if(pos.parent.type!==paragraph||pos.parentOffset!==0)return null;
  const checked=match[1].toLowerCase()==='x';
  if(pos.node(-1).type===list_item&&pos.index(-1)===0){
    return tr.setNodeAttribute(pos.before(-1),'checked',checked);
  }
  const range=pos.blockRange(),wrap=range&&findWrapping(range,bullet_list);
  if(!wrap)return null;
  tr.wrap(range,wrap.map(w=>w.type===list_item?{type:list_item,attrs:{checked}}:w));
  const before=range.start;
  if(tr.doc.resolve(before).nodeBefore?.type===bullet_list&&canJoin(tr.doc,before))tr.join(before);
  return tr;
});

// Leave ordinary list items to the built-in renderer. Only GFM task items get a control.
export function taskItemView(node,view,getPos){
  if(node.attrs.checked==null)return;
  const dom=document.createElement('li'),contentDOM=document.createElement('div');
  const toggle=document.createElement('label'),box=document.createElement('input');
  dom.dataset.itemType='task';toggle.className='body-task-toggle';toggle.contentEditable='false';
  contentDOM.className='body-task-text';box.type='checkbox';toggle.append(box);dom.append(toggle,contentDOM);
  function update(next){
    if(next.type!==node.type||next.attrs.checked==null)return false;
    dom.dataset.checked=String(next.attrs.checked);box.checked=next.attrs.checked;box.disabled=!view.editable;
    box.setAttribute('aria-label',`清单项：${next.firstChild?.textContent||'未命名'}`);return true;
  }
  update(node);
  box.onchange=()=>{
    const pos=getPos(),current=typeof pos==='number'&&view.state.doc.nodeAt(pos);
    if(!current||current.attrs.checked==null)return;
    if(view.editable)view.dispatch(view.state.tr.setNodeAttribute(pos,'checked',box.checked));
    box.checked=view.state.doc.nodeAt(pos)?.attrs.checked===true;
  };
  return {dom,contentDOM,update,stopEvent:e=>toggle.contains(e.target),
    ignoreMutation:m=>m.type!=='selection'&&(m.target===dom||toggle.contains(m.target))};
}
