import { mediaGaps } from './media-gaps.js';
import { imageArrows } from './image-nav.js';
import {taskInputRule,taskItemView} from './task-list.js';
import { selectionFormatting, linkMarkView } from "./selection-format.js";
import { blockHandlePlugin } from './block-handle.js';
import { tableTools } from './table-tools.js';
import { tableWidths, htmlView, applyTableWidths, WIDTH_META } from './table-widths.js';
import { customView, customViewNodeView, insertCustomView, insertCustomViewAt } from './custom-view.js';
import { mindmap, mindmapNodeView, insertMindmap, insertMindmapAt } from './mindmap.js';
import { editorContext } from './editor-context.js';
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, parserCtx, serializerCtx, editorViewOptionsCtx } from '@milkdown/kit/core';
import { commonmark } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { NodeSelection, Plugin, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { TableView, addRowAfter, addColumnAfter, deleteColumn, deleteRow, isInTable } from '@milkdown/kit/prose/tables';
import { $inputRule, $prose, $remark } from '@milkdown/kit/utils';
import { liftListItem } from '@milkdown/kit/prose/schema-list';

import {asset,served} from './storage.js';
import {UndoHistory} from './undo.js';
// Raw <br> lines are Markdown spacers. Milkdown can leave the inline HTML atom
// directly in the document, where it has no usable caret position. Wrapping it
// in a paragraph keeps the Markdown unchanged and makes the line a real block.
const topLevelBreaks=$remark('jotTopLevelBreaks',()=>function(){
  return function(tree){
    if(!tree||!Array.isArray(tree.children))return;
    tree.children=tree.children.map(child=>child.type==='html'&&/^<br\s*\/?>$/i.test((child.value||'').trim())
      ? {type:'paragraph',children:[child],position:child.position}
      : child);
  };
});
function makeTableNode(schema,grid){const n=schema.nodes,cell=(type,s)=>type.create(null,n.paragraph.create(null,s?schema.text(s):null));const rows=grid.map((row,i)=>{const hr=i===0;return n[hr?'table_header_row':'table_row'].create(null,row.map(s=>cell(n[hr?'table_header':'table_cell'],s)))});return n.table.create(null,rows)}
function makeTable(v,grid,slash=false){const {schema,selection}=v.state,tr=v.state.tr,from=slash?selection.$from.start():selection.from;if(slash)tr.delete(from,selection.to);tr.replaceSelectionWith(makeTableNode(schema,grid));const sel=Selection.findFrom(tr.doc.resolve(from),1,true);if(sel)tr.setSelection(sel);v.dispatch(tr.scrollIntoView());v.focus()}
const empty=()=>Array.from({length:3},()=>['','','']);
// A table cell holds one paragraph, so lines inside it are separated by an
// HTML <br>. Bullet lines stay plain text ("• ") because GFM cells cannot
// contain a list node.
const cellBullet='• ';
const cellIndent='\u3000';
const isCellBreak=node=>node.type.name==='hardbreak'||(node.type.name==='html'&&/^<br\b/i.test(node.attrs.value||''));
// A top-level paragraph made only of raw <br> markers is the blank-line spacer
// the Markdown format uses between blocks. It needs explicit handling because
// its content is an inline atom, not an empty text line.
const isBrHtml=node=>node?.type.name==='html'&&/^<br\s*\/?>$/i.test((node.attrs.value||'').trim());
const isSpacerParagraph=node=>node?.type.name==='paragraph'&&(node.childCount===0||Array.from({length:node.childCount},(_,i)=>node.child(i)).every(child=>isBrHtml(child)||child.type.name==='hardbreak'||(child.isText&&!child.text.trim())));
function cellLine(parent,offset){
  let start=0,pos=0,end=parent.content.size;
  for(let i=0;i<parent.childCount;i++){
    const node=parent.child(i),size=node.nodeSize;
    if(isCellBreak(node)){
      if(offset<=pos){end=pos;break}
      start=pos+size;
    }
    pos+=size;
  }
  return {start,end,text:parent.textBetween(start,offset,' ')};
}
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
export async function mountEditor(root,initial,poster,changed,notify,{readOnly=false,canWrite=()=>true,undoId=0}={}){let alive=true,view,parser;editorContext.itemId=Number(undoId)||0;
  // Undo snapshots live per item, so switching notes and coming back keeps the
  // stack. Loading before the editor is created keeps the first keystrokes safe.
  const undo=undoId?new UndoHistory((served?'s:':'p:')+undoId):null;
  if(undo)await undo.load(initial);
  const editable=()=>!readOnly&&canWrite();
  function insertTableAt(pos){const {schema,doc}=view.state,node=doc.nodeAt(pos);if(!node||node.type.name!=='paragraph')return;view.dispatch(view.state.tr.replaceWith(pos,pos+node.nodeSize,makeTableNode(schema,empty())).scrollIntoView());view.focus()}
  const handle=$prose(()=>blockHandlePlugin({editable,insertTable:insertTableAt,insertView:pos=>insertCustomViewAt(view,pos),insertMindmap:pos=>insertMindmapAt(view,pos)}));
  async function image(file){try{if(!editable()||!file.type.startsWith('image/'))return;const key='assets/'+crypto.randomUUID()+'.'+(file.type.split('/')[1].replace(/[^a-z0-9]/gi,'')||'img');await asset(key,file);if(!alive||!root.isConnected||!editable())return;view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({src:key,alt:file.name||'截图'})));view.focus()}catch(err){notify('图片未能保存：'+(err.message||'请检查浏览器存储空间'))}}
  function picture(node, editorView, getPos){const dom=document.createElement('span'),img=new Image(),copy=document.createElement('button'),grip=document.createElement('span');dom.className='picnode';dom.contentEditable='false';img.alt=node.attrs.alt||'图片';copy.type='button';copy.className='piccopy';copy.title=copy.ariaLabel='复制图片';copy.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>';
    const marker=/(?:^| )\[jot-width:(\d{1,3})%\]$/;
    const marked=node.attrs.title.match(marker)?.[1]||'';
    const width=marked?String(Math.min(100,Math.max(10,Number(marked)))):'';
    function displayWidth(w){dom.style.width=w?w+'%':'';dom.classList.toggle('sized',Boolean(w))}
    displayWidth(width);
    grip.className='picresize';grip.title='拖动调整大小，双击恢复原尺寸';
    function placeCaret(side){
      if(!editable())return false;
      let pos;
      try{pos=getPos()}catch{return false}
      if(typeof pos!=='number')return false;
      const at=side<0?pos:pos+node.nodeSize;
      editorView.dispatch(editorView.state.tr.setSelection(TextSelection.create(editorView.state.doc,at)).scrollIntoView());
      editorView.focus();
      return true;
    }
    function selectImage(){
      if(!editable())return false;
      let pos;
      try{pos=getPos()}catch{return false}
      if(typeof pos!=='number')return false;
      editorView.dispatch(editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc,pos)).scrollIntoView());
      img.focus({preventScroll:true});
      return true;
    }
    function removeImage(){
      if(!editable())return false;
      let pos;
      try{pos=getPos()}catch{return false}
      if(typeof pos!=='number')return false;
      editorView.dispatch(editorView.state.tr.delete(pos,pos+node.nodeSize).scrollIntoView());
      editorView.focus();
      return true;
    }
    img.tabIndex=0;img.setAttribute('aria-label',(img.alt||'图片')+(readOnly?'，只读':'，选中后可按 Delete 删除，←/→ 或左右边缘可放置光标，可拖动缩放，⌘C 复制'));
    img.onclick=e=>{
      const rect=img.getBoundingClientRect(),edge=Math.min(14,Math.max(6,rect.width*0.12));
      if(e.detail>0&&rect.width>32&&(e.clientX<rect.left+edge||e.clientX>rect.right-edge)&&placeCaret(e.clientX<rect.left+edge?-1:1))return;
      if(!selectImage())img.focus({preventScroll:true});
    };
    img.onkeydown=e=>{
      if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='c'){e.preventDefault();e.stopPropagation();void copyImage();return}
      if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
        if(placeCaret(e.key==='ArrowLeft'?-1:1)){e.preventDefault();e.stopPropagation()}
        return;
      }
      if(e.key!=='Delete'&&e.key!=='Backspace')return;
      if(removeImage()){e.preventDefault();e.stopPropagation()}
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
  // Code block height and collapse state ride in the fence info, glued to the
  // language token so they survive the round trip without an extra schema:
  // ```js[jot-h:280][jot-c]
  const heightPattern=/\[jot-h:(\d{1,4})\]/;
  const collapsedPattern=/\[jot-c\]/;
  const noWrapPattern=/\[jot-nw\]/;
  const codeHeight=language=>Number(heightPattern.exec(language||'')?.[1])||0;
  const codeCollapsed=language=>collapsedPattern.test(language||'');
  const codeNoWrap=language=>noWrapPattern.test(language||'');
  const stripFlags=language=>(language||'').replace(/\[jot-h:\d{1,4}\]/g,'').replace(/\[jot-c\]/g,'').replace(/\[jot-nw\]/g,'').trim();
  const buildLanguage=(language,height,collapsed,noWrap)=>stripFlags(language)+(height?`[jot-h:${Math.round(height)}]`:'')+(collapsed?'[jot-c]':'')+(noWrap?'[jot-nw]':'');
  function codeBlock(node,editorView,getPos){
    const wrap=document.createElement('div'),head=document.createElement('div'),toggle=document.createElement('button'),label=document.createElement('span'),nowrap=document.createElement('button'),copy=document.createElement('button'),pre=document.createElement('pre'),code=document.createElement('code'),grip=document.createElement('span');
    wrap.className='codeblock';head.className='code-head';pre.append(code);wrap.append(head,pre);
    toggle.type='button';toggle.className='code-toggle';
    label.className='code-lang';
    nowrap.type='button';nowrap.className='code-wrap';nowrap.setAttribute('aria-pressed','true');
    nowrap.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 11h11a3.5 3.5 0 0 1 0 7h-3"/><path d="m9 15-3 3 3 3"/></svg>';
    copy.type='button';copy.className='code-copy';copy.title=copy.ariaLabel='复制代码';
    copy.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>';
    head.append(toggle,label,nowrap,copy);
    grip.className='code-resize';grip.title='拖动调整高度，双击恢复自动';
    wrap.append(grip);if(readOnly)grip.hidden=true;
    const flags=language=>({height:codeHeight(language),collapsed:codeCollapsed(language),noWrap:codeNoWrap(language)});
    let localCollapsed=null,localNoWrap=null;
    function clipped(){
      requestAnimationFrame(()=>{
        if(!pre.isConnected)return;
        wrap.classList.toggle('is-clipped',!wrap.classList.contains('is-collapsed')&&pre.scrollHeight>pre.clientHeight+2);
      });
    }
    function sync(next){
      const state=flags(next.attrs.language),language=stripFlags(next.attrs.language);
      const collapsed=localCollapsed??state.collapsed,noWrap=localNoWrap??state.noWrap;
      label.textContent=language;label.hidden=!language;
      toggle.textContent=collapsed?'\u25B8':'\u25BE';
      toggle.title=toggle.ariaLabel=collapsed?'展开代码':'收起代码';
      toggle.setAttribute('aria-expanded',String(!collapsed));
      pre.style.maxHeight=state.height?state.height+'px':'';
      wrap.classList.toggle('is-collapsed',collapsed);
      wrap.classList.toggle('no-wrap',noWrap);
      nowrap.setAttribute('aria-pressed',String(!noWrap));
      nowrap.title=nowrap.ariaLabel=noWrap?'开启自动换行':'关闭自动换行';
      clipped();
    }
    sync(node);
    function save(patch){
      const pos=getPos(),current=typeof pos==='number'&&editorView.state.doc.nodeAt(pos);
      if(!current||current.type.name!=='code_block'||!editable())return;
      const next={...flags(current.attrs.language),...patch};
      const language=buildLanguage(current.attrs.language,next.height,next.collapsed,next.noWrap);
      if(language!==current.attrs.language)editorView.dispatch(editorView.state.tr.setNodeMarkup(pos,null,{...current.attrs,language}));
    }
    toggle.onmousedown=e=>e.preventDefault();
    toggle.onclick=()=>{
      const pos=getPos(),current=typeof pos==='number'&&editorView.state.doc.nodeAt(pos);
      if(!current||current.type.name!=='code_block')return;
      const collapsed=wrap.classList.contains('is-collapsed');
      if(!editable()){localCollapsed=!collapsed;sync(current);return}
      save({collapsed:!collapsed});
      if(collapsed)return;
      // Collapsing hides the body; keep the caret out of the hidden content.
      const after=pos+current.nodeSize;
      const next=Selection.findFrom(editorView.state.doc.resolve(after),1,true)||Selection.findFrom(editorView.state.doc.resolve(pos),-1,true);
      if(next)editorView.dispatch(editorView.state.tr.setSelection(next));
    };
    nowrap.onmousedown=e=>e.preventDefault();
    nowrap.onclick=()=>{
      const pos=getPos(),current=typeof pos==='number'&&editorView.state.doc.nodeAt(pos);
      if(!current||current.type.name!=='code_block')return;
      const noWrap=wrap.classList.contains('no-wrap');
      if(!editable()){localNoWrap=!noWrap;sync(current);return}
      save({noWrap:!noWrap});
    };
    copy.onmousedown=e=>e.preventDefault();
    copy.onclick=async()=>{
      const pos=getPos(),current=typeof pos==='number'&&editorView.state.doc.nodeAt(pos);
      if(!current||current.type.name!=='code_block')return;
      try{await navigator.clipboard.writeText(current.textContent);notify('代码已复制')}catch{notify('无法访问剪贴板')}
    };
    let drag=null;
    grip.addEventListener('pointerdown',e=>{
      if(e.button!==0||!editable())return;
      e.preventDefault();e.stopPropagation();
      const startHeight=pre.getBoundingClientRect().height;
      drag={id:e.pointerId,startY:e.clientY,startHeight,limit:Math.max(pre.scrollHeight,startHeight),next:null};
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const next=Math.max(80,Math.min(drag.limit,drag.startHeight+e.clientY-drag.startY));
      drag.next=next;pre.style.maxHeight=next+'px';
    });
    function settle(value){
      const pos=getPos(),current=typeof pos==='number'&&editorView.state.doc.nodeAt(pos);
      if(current&&current.type.name==='code_block')sync(current);
      if(value!=null)save({height:value});
    }
    grip.addEventListener('pointerup',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const value=drag.next;drag=null;settle(value);
    });
    grip.addEventListener('pointercancel',()=>{if(drag){drag=null;settle(null)}});
    grip.addEventListener('dblclick',e=>{e.preventDefault();save({height:0})});
    const observer=new ResizeObserver(clipped);observer.observe(pre);observer.observe(code);
    return {dom:wrap,contentDOM:code,
      update(next){if(next.type.name!=='code_block')return false;sync(next);return true},
      stopEvent:e=>head.contains(e.target)||grip.contains(e.target),
      ignoreMutation:m=>!code.contains(m.target),
      destroy(){observer.disconnect()}};
  }
  function key(v,e){
    if(!editable()||e.isComposing||v.composing||e.keyCode===229)return false;
    // The editor no longer uses ProseMirror's in-memory history: this one is
    // cached per item, so keep the shortcuts and swallow the browser fallback.
    if(undo&&(e.metaKey||e.ctrlKey)&&!e.altKey){
      const k=e.key.toLowerCase();
      if(k==='z'&&!e.shiftKey){e.preventDefault();undo.undo();return true}
      if((k==='z'&&e.shiftKey)||(k==='y'&&!e.shiftKey)){e.preventDefault();undo.redo();return true}
    }
    const {selection:s,schema}=v.state,{$from}=s;
    // Clicking the inline <br> atom itself can select the atom rather than place
    // a text caret; delete the containing spacer block in that case too.
    if((e.key==='Backspace'||e.key==='Delete')&&s instanceof NodeSelection){
      const node=s.node,parent=s.$from;
      if(node.type.name==='html'&&isBrHtml(node)){
        if(parent.depth===1&&isSpacerParagraph(parent.parent)&&v.state.doc.childCount>1){
          const start=parent.before(1),tr=v.state.tr.delete(start,start+parent.parent.nodeSize);
          const next=Selection.near(tr.doc.resolve(Math.min(start,tr.doc.content.size)),1);
          if(next)tr.setSelection(next);
          v.dispatch(tr.scrollIntoView());return true;
        }
        if(parent.depth===0){
          const tr=v.state.tr.delete(s.from,s.to);
          const next=Selection.near(tr.doc.resolve(Math.min(s.from,tr.doc.content.size)),1);
          if(next)tr.setSelection(next);
          v.dispatch(tr.scrollIntoView());return true;
        }
      }
    }
    // A top-level <br> spacer behaves like a blank line: delete it as a whole
    // instead of asking ProseMirror to delete an inline atom, which does nothing.
    if(s.empty&&(e.key==='Backspace'||e.key==='Delete')&&$from.depth===1&&isSpacerParagraph($from.parent)&&v.state.doc.childCount>1){
      const pos=$from.before(1),tr=v.state.tr.delete(pos,pos+$from.parent.nodeSize);
      const next=Selection.near(tr.doc.resolve(Math.min(pos,tr.doc.content.size)),1);
      if(next)tr.setSelection(next);
      v.dispatch(tr.scrollIntoView());
      return true;
    }
    // Backspace at the start of the block below a spacer removes the spacer.
    if(e.key==='Backspace'&&s.empty&&$from.parentOffset===0&&$from.depth>0){
      const topStart=$from.before(1),doc=v.state.doc;
      const first=Selection.near(doc.resolve(topStart),1);
      if(first&&first.from===$from.pos){
        const index=doc.resolve(topStart).index(0),prev=index>0?doc.child(index-1):null;
        if(prev&&isSpacerParagraph(prev)){
          const prevStart=topStart-prev.nodeSize,tr=v.state.tr.delete(prevStart,topStart);
          const next=Selection.near(tr.doc.resolve(prevStart),1);
          if(next)tr.setSelection(next);
          v.dispatch(tr.scrollIntoView());
          return true;
        }
      }
    }
    // ArrowUp from the first position of a block under a spacer selects the
    // spacer directly; native caret motion maps the atom-only paragraph back
    // to the block below it.
    if(e.key==='ArrowUp'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&s.empty&&$from.depth>0){
      const topStart=$from.before(1),doc=v.state.doc;
      const first=Selection.near(doc.resolve(topStart),1);
      if(first&&first.from===$from.pos){
        const index=doc.resolve(topStart).index(0),prev=index>0?doc.child(index-1):null;
        if(prev&&isSpacerParagraph(prev)){
          v.dispatch(v.state.tr.setSelection(TextSelection.create(doc,topStart-prev.nodeSize+1)).scrollIntoView());
          return true;
        }
      }
    }
    // Width markers are invisible; keep a plain backspace/delete from eating
    // them (the widths would then be forgotten on the next load).
    if(s.empty&&(e.key==='Backspace'||e.key==='Delete')){
      const node=e.key==='Backspace'?$from.nodeBefore:$from.nodeAfter;
      if(node&&node.type.name==='html'&&/^<!--\s*jot-cols:/.test(node.attrs.value))return true;
    }
    // Inside a table cell "- " (or "* " / "+ ") becomes a plain-text bullet.
    if(e.key===' '&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&s.empty&&isInTable(v.state)&&$from.parent.type===schema.nodes.paragraph){
      const line=cellLine($from.parent,$from.parentOffset);
      if(/^\u3000*[-*+]$/.test(line.text)){
        v.dispatch(v.state.tr.replaceWith($from.pos-1,$from.pos,schema.text(cellBullet)));
        return true;
      }
    }
    // A GFM cell holds one paragraph, so Enter inside a table inserts an HTML
    // line break instead of leaving the table; bullet lines keep the marker
    // (and their indentation) going, and Enter on an empty item removes it.
    if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&s.empty&&isInTable(v.state)&&$from.parent.type===schema.nodes.paragraph){
      const line=cellLine($from.parent,$from.parentOffset),rest=$from.parent.textBetween($from.parentOffset,line.end,'');
      const item=e.shiftKey?null:/^(\u3000*)(• |[-*+] )/.exec(line.text);
      if(item){
        const indent=item[1],marker=item[2];
        if(line.text===indent+marker&&rest===''){
          v.dispatch(v.state.tr.delete($from.pos-indent.length-marker.length,$from.pos));
          return true;
        }
        const step=v.state.tr;
        // An existing "- item" line keeps working: converting it on Enter lets
        // older tables extend their list without retyping the whole cell.
        if(marker!==cellBullet){
          const at=$from.start()+line.start+indent.length;
          step.replaceWith(at,at+marker.length,schema.text(cellBullet));
        }
        step.replaceSelectionWith(v.state.schema.nodes.html.create({value:'<br>'})).insertText(indent+cellBullet);
        v.dispatch(step.scrollIntoView());
        return true;
      }
      const tr=v.state.tr.replaceSelectionWith(v.state.schema.nodes.html.create({value:'<br>'}));
      v.dispatch(tr.scrollIntoView());
      return true;
    }
    if(e.key==='Enter'&&s.empty&&$from.parent.type===schema.nodes.paragraph&&$from.parentOffset===$from.parent.content.size){
      const text=$from.parent.textContent;
      if(/^\/(table|表格)$/i.test(text)){makeTable(v,empty(),true);return true}
      if(/^\/(view|视图)$/i.test(text))return insertCustomView(v);
      if(/^\/(mindmap|导图|思维导图)$/i.test(text))return insertMindmap(v);
      const fence=!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&/^```([\w+#.-]*)$/.exec(text);
      if(fence&&text.length===$from.parentOffset){
        if(fence[1].toLowerCase()==='view')return insertCustomView(v);
        if(fence[1].toLowerCase()==='mindmap')return insertMindmap(v);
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
    // Inside a table cell Tab indents the current line instead of moving to
    // the next cell (the full-width space is the one Markdown keeps in a cell).
    if(e.key==='Tab'&&isInTable(v.state)&&$from.parent.type===schema.nodes.paragraph){
      const line=cellLine($from.parent,$from.parentOffset),at=$from.start()+line.start;
      if(e.shiftKey){
        if(line.text.startsWith(cellIndent))v.dispatch(v.state.tr.delete(at,at+cellIndent.length));
      }else{
        v.dispatch(v.state.tr.insert(at,schema.text(cellIndent)));
      }
      return true;
    }
    return false;
  }
  let quiet=false;
  const bridge=$prose(ctx=>new Plugin({props:{handleDOMEvents:linkEvents},filterTransaction:tr=>!tr.docChanged||editable()||Boolean(tr.getMeta(WIDTH_META)),view:()=>({update(v,prev){
    if(!root.isConnected)return;
    const sel={from:v.state.selection.from,to:v.state.selection.to};
    if(prev.doc!==v.state.doc){
      const body=ctx.get(serializerCtx)(v.state.doc);
      if(!quiet){
        if(undo?.restoring)undo.settle(body,sel);else undo?.track(body,sel);
        changed(body);
      }else undo?.cursor(sel);
    }else if(!quiet&&!undo?.restoring){undo?.cursor(sel);undo?.separate()}
  }})}));
  const editor=Editor.make().config(ctx=>{ctx.set(rootCtx,root);ctx.set(defaultValueCtx,initial);ctx.update(editorViewOptionsCtx,opt=>({...opt,editable,attributes:{'aria-label':readOnly?'正文预览（只读）':'Markdown 正文',role:readOnly?'article':'textbox','aria-multiline':'true',spellcheck:'false'},nodeViews:{image:picture,list_item:taskItemView,code_block:codeBlock,table:node=>new TableView(node,matchMedia('(max-width:820px)').matches?80:144),html:htmlView,custom_view:customViewNodeView,mindmap:mindmapNodeView},markViews:{link:linkMarkView},handleDOMEvents:{beforeinput(v,e){const action=e.inputType==='historyUndo'?'undo':e.inputType==='historyRedo'?'redo':'';if(!action||!undo||!editable())return false;e.preventDefault();undo[action]();return true}},handleKeyDown:key,handlePaste(v,e){if(!editable()||v.state.selection.$from.parent.type.spec.code)return false;let cd=e.clipboardData,f=Array.from(cd?.files||[]).find(f=>f.type.startsWith('image/'));if(f){image(f);return true}let t=cd?.getData('text/plain');if(t?.includes('\t')&&!isInTable(v.state)){let rows=t.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(r=>r.split('\t')),width=Math.max(...rows.map(r=>r.length));makeTable(v,rows.map(r=>Array.from({length:width},(_,i)=>r[i]||'')));return true}return false}}))}).use(topLevelBreaks).use(commonmark).use(gfm).use(customView).use(mindmap).use($inputRule(()=>taskInputRule)).use(mediaGaps).use(imageArrows).use(selectionFormatting).use(handle).use(tableTools).use(tableWidths).use(bridge);
  await editor.create();editor.action(ctx=>{view=ctx.get(editorViewCtx);parser=ctx.get(parserCtx)});
  quiet=true;try{applyTableWidths(view)}finally{quiet=false}
  if(undo){
    undo.attach(view,parser,initial);
    // Snapshots only carry Markdown, so restore the measured column widths
    // that ride in the table marker without recording it as an edit.
    undo.onRestore=()=>{quiet=true;try{applyTableWidths(view)}finally{quiet=false}};
  }
  const saveUndo=()=>undo?.flush(),hideUndo=()=>{if(document.hidden)saveUndo()};
  addEventListener('pagehide',saveUndo);
  document.addEventListener('visibilitychange',hideUndo);
  return {image,
    refreshAccess(){if(view.editable!==editable()){view.setProps({editable});for(const box of root.querySelectorAll('.body-task-toggle input'))box.disabled=!view.editable}},
    flush(){view.domObserver.flush()},
    act(action){if(!editable())return;if(action==='table')makeTable(view,empty());else ({row:addRowAfter,col:addColumnAfter,delrow:deleteRow,delcol:deleteColumn}[action])?.(view.state,view.dispatch);view.focus()},destroy(){alive=false;saveUndo();removeEventListener('pagehide',saveUndo);document.removeEventListener('visibilitychange',hideUndo);void editor.destroy()}}}
