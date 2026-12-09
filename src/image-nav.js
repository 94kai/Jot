import { $prose } from '@milkdown/kit/utils';
import { NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state';

// Treat an inline image as one stop in the caret sequence: from the text
// position just before or after it, the first arrow press selects the image;
// the next press leaves it on that side.
export const imageArrows=$prose(()=>new Plugin({
  props:{handleKeyDown(view,event){
    if(!view.editable||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return false;
    if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return false;
    const {selection}=view.state;
    if(selection instanceof NodeSelection&&selection.node.type.name==='image'){
      const at=event.key==='ArrowLeft'?selection.from:selection.to;
      event.preventDefault();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,at)).scrollIntoView());
      view.focus();
      return true;
    }
    if(!(selection instanceof TextSelection)||!selection.empty)return false;
    const {$from}=selection,image=event.key==='ArrowLeft'?$from.nodeBefore:$from.nodeAfter;
    if(image?.type.name!=='image')return false;
    const pos=event.key==='ArrowLeft'?$from.pos-image.nodeSize:$from.pos;
    const img=view.nodeDOM(pos)?.querySelector?.('img');
    if(!img)return false;
    event.preventDefault();
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc,pos)).scrollIntoView());
    img.focus({preventScroll:true});
    return true;
  }}
}));
