import { mediaGaps } from './media-gaps.js';
import {taskInputRule,taskItemView} from './task-list.js';
import { selectionFormatting, linkMarkView } from "./selection-format.js";
import { blockHandlePlugin } from './block-handle.js';
import { tableTools } from './table-tools.js';
import { tableWidths, htmlView, applyTableWidths, WIDTH_META } from './table-widths.js';
import { customView, customViewNodeView, insertCustomView, insertCustomViewAt } from './custom-view.js';
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx, editorViewOptionsCtx } from '@milkdown/kit/core';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { history } from '@milkdown/kit/plugin/history';
import { Plugin, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { TableView, goToNextCell, addRowAfter, addColumnAfter, deleteColumn, deleteRow, isInTable } from '@milkdown/kit/prose/tables';
import { $inputRule, $prose } from '@milkdown/kit/utils';
import { liftListItem } from '@milkdown/kit/prose/schema-list';

import {asset} from './storage.js';
function makeTableNode(schema,grid){const n=schema.nodes,cell=(type,s)=>type.create(null,n.paragraph.create(null,s?schema.text(s):null));const rows=grid.map((row,i)=>{const hr=i===0;return n[hr?'table_header_row':'table_row'].create(null,row.map(s=>cell(n[hr?'table_header':'table_cell'],s)))});return n.table.create(null,rows)}
function makeTable(v,grid,slash=false){const {schema,selection}=v.state,tr=v.state.tr,from=slash?selection.$from.start():selection.from;if(slash)tr.delete(from,selection.to);tr.replaceSelectionWith(makeTableNode(schema,grid));const sel=Selection.findFrom(tr.doc.resolve(from),1,true);if(sel)tr.setSelection(sel);v.dispatch(tr.scrollIntoView());v.focus()}
const empty=()=>Array.from({length:3},()=>['','','']);
function commandLink(view,event){
  if(event.button!==0||!event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return null;
  const link=event.target.closest?.('a[href]');
  return link&&view.dom.contains(link)?link:null;
}
const linkEvents={
  mousedown(view,event){
    if(!commandLink(view,event))return false;
    event.preventDefault();return true;
  },
  click(view,event){
    const link=commandLink(view,event);if(!link)return false;
    event.preventDefault();
    if(link.protocol==='https:'||link.protocol==='http:')window.open(link.href,'_blank','noopener,noreferrer');
    return true;
  },
};
export async function mountEditor(root,initial,poster,changed,notify,{readOnly=false,canWrite=()=>true}={}){let alive=true,view;
  const editable=()=>!readOnly&&canWrite();
  function insertTableAt(pos){const {schema,doc}=view.state,node=doc.nodeAt(pos);if(!node||node.type.name!=='paragraph')return;view.dispatch(view.state.tr.replaceWith(pos,pos+node.nodeSize,makeTableNode(schema,empty())).scrollIntoView());view.focus()}
  const handle=$prose(()=>blockHandlePlugin({editable,insertTable:insertTableAt,insertView:pos=>insertCustomViewAt(view,pos)}));
  async function image(file){try{if(!editable()||!file.type.startsWith('image/'))return;const key='assets/'+crypto.randomUUID()+'.'+(file.type.split('/')[1].replace(/[^a-z0-9]/gi,'')||'img');await asset(key,file);if(!alive||!root.isConnected||!editable())return;view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({src:key,alt:file.name||'截图'})));view.focus()}catch(err){notify('图片未能保存：'+(err.message||'请检查浏览器存储空间'))}}
  function picture(node, editorView, getPos){const dom=document.createElement('span'),img=new Image(),copy=document.createElement('button'),grip=document.createElement('span');dom.className='picnode';dom.contentEditable='false';img.alt=node.attrs.alt||'图片';copy.type='button';copy.className='piccopy';copy.title=copy.ariaLabel='复制图片';copy.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>';
    const marker=/(?:^| )\[jot-width:(\d{1,3})%\]$/;
    const marked=node.attrs.title.match(marker)?.[1]||'';
    const width=marked?String(Math.min(100,Math.max(10,Number(marked)))):'';
    function displayWidth(w){dom.style.width=w?w+'%':'';dom.classList.toggle('sized',Boolean(w))}
    displayWidth(width);
    grip.className='picresize';grip.title='拖动调整大小，双击恢复原尺寸';
    img.tabIndex=0;img.setAttribute('aria-label',(img.alt||'图片')+'，选中后可拖动缩放，⌘C 复制');
    img.onclick=()=>img.focus({preventScroll:true});
    img.onkeydown=e=>{
      if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='c'){e.preventDefault();e.stopPropagation();void copyImage()}
    };
    // A click on a non-focusable surface must also dismiss the tools.
    const outside=e=>{const active=document.activeElement;if(dom.contains(active)&&!dom.contains(e.target))active.blur()};
    dom.addEventListener('focusin',()=>document.addEventListener('pointerdown',outside,true));
    dom.addEventListener('focusout',e=>{if(!dom.contains(e.relatedTarget))document.removeEventListener('pointerdown',outside,true)});
    function saveWidth(value){
      const pos=getPos();if(!editable()||typeof pos!=='number')return false;
      const attrs=editorView.state.doc.nodeAt(pos)?.attrs;if(!attrs)return false;
      const title=[attrs.title.replace(marker,'').trim(),value&&`[jot-width:${value}%]`].filter(Boolean).join(' ');
      if(title!==attrs.title)editorView.dispatch(editorView.state.tr.setNodeMarkup(pos,null,{...attrs,title}));
      return true;
    }
    // Drag the corner grip to scale proportionally. Only the DOM follows the
    // pointer; the document changes once on release, as the same marker.
    let stopDrag=null;
    grip.addEventListener('mousedown',e=>e.preventDefault());
    grip.addEventListener('pointerdown',e=>{
      if(e.button!==0||!editable())return;
      e.preventDefault();e.stopPropagation();
      const block=dom.closest('p')||dom.parentElement,limit=Math.max(1,block.clientWidth);
      const startX=e.clientX,startW=dom.getBoundingClientRect().width,id=e.pointerId;
      let moved=false;
      const targetWidth=ev=>Math.max(40,Math.min(limit,startW+ev.clientX-startX));
      const move=ev=>{
        if(ev.pointerId!==id)return;
        moved=true;dom.classList.add('sized');dom.style.width=targetWidth(ev)+'px';
      };
      const end=ev=>{
        if(ev.pointerId!==id)return;
        stopDrag?.();stopDrag=null;
        if(!moved){displayWidth(width);return}
        const percent=Math.min(100,Math.max(10,Math.round(dom.getBoundingClientRect().width/limit*100)));
        displayWidth(String(percent));saveWidth(String(percent));
      };
      stopDrag=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end)};
      document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);
    });
    grip.addEventListener('dblclick',()=>{if(editable()){displayWidth('');saveWidth('')}});
    dom.append(img,copy);if(!readOnly)dom.append(grip);let revoked=false,url;const src=node.attrs.src;if(src==='paper-walk.png')img.src=poster;else if(src.startsWith('assets/'))asset(src).then(f=>{if(f&&!revoked)img.src=url=URL.createObjectURL(f)}).catch(()=>notify('无法读取本机图片'));else if(/^https?:\/\//i.test(src)){img.crossOrigin='anonymous';img.src=src}
    copy.onmousedown=e=>e.preventDefault();
    function copyImage(){
      try{
        const bitmap=(async()=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext('2d').drawImage(img,0,0);return new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(),'image/png'))})();
        return navigator.clipboard.write([new ClipboardItem({'image/png':bitmap})]).then(()=>notify('图片已复制'),()=>notify('无法访问剪贴板，请用系统的复制图片操作'));
      }catch{notify('无法访问剪贴板，请用系统的复制图片操作')}
    }
    copy.onclick=()=>void copyImage();
    return {dom,update(next){if(next.type!==node.type||next.attrs.src!==src||next.attrs.alt!==node.attrs.alt)return false;displayWidth(next.attrs.title.match(marker)?.[1]||'');return true},stopEvent:e=>copy.contains(e.target)||e.target===img||e.target===grip,destroy(){document.removeEventListener('pointerdown',outside,true);stopDrag?.();stopDrag=null;revoked=true;if(url)URL.revokeObjectURL(url)}}}
  function key(v,e){
    if(!editable()||e.isComposing||v.composing||e.keyCode===229)return false;
    const {selection:s,schema}=v.state,{$from}=s;
    // Width markers are invisible; keep a plain backspace/delete from eating
    // them (the widths would then be forgotten on the next load).
    if(s.empty&&(e.key==='Backspace'||e.key==='Delete')){
      const node=e.key==='Backspace'?$from.nodeBefore:$from.nodeAfter;
      if(node&&node.type.name==='html'&&/^<!--\s*jot-cols:/.test(node.attrs.value))return true;
    }
    // A GFM cell holds one paragraph, so Enter inside a table inserts an HTML
    // line break instead of leaving the table or splitting the cell.
    if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&s.empty&&isInTable(v.state)&&$from.parent.type===schema.nodes.paragraph){
      v.dispatch(v.state.tr.replaceSelectionWith(v.state.schema.nodes.html.create({value:'<br>'})));
      return true;
    }
    if(e.key==='Enter'&&s.empty&&$from.parent.type===schema.nodes.paragraph&&$from.parentOffset===$from.parent.content.size){
      const text=$from.parent.textContent;
      if(/^\/(table|表格)$/i.test(text)){makeTable(v,empty(),true);return true}
      if(/^\/(view|视图)$/i.test(text))return insertCustomView(v);
      const fence=!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&/^```([\w+#.-]*)$/.exec(text);
      if(fence&&text.length===$from.parentOffset){
        if(fence[1].toLowerCase()==='view')return insertCustomView(v);
        const start=$from.start(),code=schema.nodes.code_block;
        const tr=v.state.tr.delete(start,$from.pos).setBlockType(start,start,code,{language:fence[1]});
        if(tr.doc.resolve(start).parent.type===code){v.dispatch(tr.scrollIntoView());return true}
      }
    }
    // Only an item that holds nothing but this empty line may leave the list;
    // a blank paragraph inside an item with content must not lift the item.
    const blankList=s.empty&&$from.parent.type===schema.nodes.paragraph&&$from.parent.content.size===0&&$from.node(-1).type===schema.nodes.list_item&&$from.node(-1).childCount===1;
    if(blankList){
      // Enter or delete on an empty list item ends the list with a plain
      // paragraph. The default handlers would instead fold the empty block
      // into the previous item or grow a second invisible paragraph.
      const endList=(e.key==='Backspace'||e.key==='Delete')||(e.key==='Enter'&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&$from.index(-2)===$from.node(-2).childCount-1);
      if(endList&&liftListItem(schema.nodes.list_item)(v.state,v.dispatch))return true;
    }
    if(e.key==='Tab'&&isInTable(v.state)){const move=goToNextCell(e.shiftKey?-1:1);if(move(v.state,v.dispatch))return true;if(!e.shiftKey&&addRowAfter(v.state,v.dispatch)){goToNextCell(1)(v.state,v.dispatch);return true}}
    return false;
  }
  let quiet=false;
  const bridge=$prose(ctx=>new Plugin({props:{handleDOMEvents:linkEvents},filterTransaction:tr=>!tr.docChanged||editable()||Boolean(tr.getMeta(WIDTH_META)),view:()=>({update(v,prev){if(!root.isConnected)return;if(prev.doc!==v.state.doc&&!quiet)changed(ctx.get(serializerCtx)(v.state.doc))}})}));
  const editor=Editor.make().config(ctx=>{ctx.set(rootCtx,root);ctx.set(defaultValueCtx,initial);ctx.update(editorViewOptionsCtx,opt=>({...opt,editable,attributes:{'aria-label':readOnly?'正文预览（只读）':'Markdown 正文',role:readOnly?'article':'textbox','aria-multiline':'true',spellcheck:'false'},nodeViews:{image:picture,list_item:taskItemView,table:node=>new TableView(node,matchMedia('(max-width:820px)').matches?80:144),html:htmlView,custom_view:customViewNodeView},markViews:{link:linkMarkView},handleKeyDown:key,handlePaste(v,e){if(!editable()||v.state.selection.$from.parent.type.spec.code)return false;let cd=e.clipboardData,f=Array.from(cd?.files||[]).find(f=>f.type.startsWith('image/'));if(f){image(f);return true}let t=cd?.getData('text/plain');if(t?.includes('\t')&&!isInTable(v.state)){let rows=t.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(r=>r.split('\t')),width=Math.max(...rows.map(r=>r.length));makeTable(v,rows.map(r=>Array.from({length:width},(_,i)=>r[i]||'')));return true}return false}}))}).use(commonmark).use(gfm).use(customView).use($inputRule(()=>taskInputRule)).use(mediaGaps).use(selectionFormatting).use(history).use(handle).use(tableTools).use(tableWidths).use(bridge);
  await editor.create();editor.action(ctx=>view=ctx.get(editorViewCtx));
  quiet=true;try{applyTableWidths(view)}finally{quiet=false}
  return {image,
    refreshAccess(){if(view.editable!==editable()){view.setProps({editable});for(const box of root.querySelectorAll('.body-task-toggle input'))box.disabled=!view.editable}},
    flush(){view.domObserver.flush()},
    act(action){if(!editable())return;if(action==='table')makeTable(view,empty());else ({row:addRowAfter,col:addColumnAfter,delrow:deleteRow,delcol:deleteColumn}[action])?.(view.state,view.dispatch);view.focus()},destroy(){alive=false;void editor.destroy()}}}
