// Per-item undo history that survives leaving a note and reloading the page.
// Each entry is a whole Markdown snapshot (the string the editor already
// serializes), grouped like ProseMirror's history and stored in IndexedDB.
// Nothing leaves the device: the server only keeps the current body.
import { Selection, TextSelection } from '@milkdown/kit/prose/state';

const DB='jot-undo',STORE='journal',KEEP_MS=30*864e5,GROUP_MS=500,SAVE_MS=1500,MAX_STEPS=40,MAX_CHARS=600000;
let opening;

function open(){
  return opening??=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
function task(mode,run){
  return open().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode),out=run(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(out?.result);
    tx.onerror=tx.onabort=()=>reject(tx.error);
  }));
}
const ignore=()=>{};
export const loadUndo=key=>task('readonly',s=>s.get(key)).catch(ignore);
export const saveUndo=(key,value)=>task('readwrite',s=>s.put(value,key)).catch(ignore);
export const dropUndo=key=>task('readwrite',s=>s.delete(key)).catch(ignore);
export async function pruneUndo(){
  try{
    const db=await open(),tx=db.transaction(STORE,'readwrite');
    tx.objectStore(STORE).openCursor().onsuccess=event=>{
      const cursor=event.target.result;if(!cursor)return;
      if(!(cursor.value?.updatedAt>Date.now()-KEEP_MS))cursor.delete();
      cursor.continue();
    };
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error)});
  }catch{}
}
const trailing=s=>String(s??'').replace(/\s+$/,'');
const snapshots=value=>Array.isArray(value)?value.filter(x=>x&&typeof x.body==='string'):[];

export class UndoHistory{
  constructor(key){this.key=key;this.past=[];this.future=[];this.current=null;this.lastAt=0;this.timer=0;this.view=null;this.parse=null;this.restoring=false}
  async load(initial){
    const saved=await loadUndo(this.key);
    if(!saved)return;
    // The cache is only valid for the exact text it was captured from. If the
    // note changed elsewhere (another device, CLI, another tab) while it was
    // closed, the snapshots no longer fit and undoing would overwrite those
    // changes, so start over instead.
    if(trailing(saved.currentBody)!==trailing(initial)){void dropUndo(this.key);return}
    this.past=snapshots(saved.past);
    this.future=snapshots(saved.future);
    this.trim();
  }
  attach(view,parse,initial){
    this.view=view;this.parse=parse;
    const {from,to}=view.state.selection;
    this.current={body:initial,a:from,h:to};
  }
  cursor({from,to}){if(this.current){this.current.a=from;this.current.h=to}}
  // Moving the caret between edits starts a new undo step; otherwise any two
  // quick changes would be undone together.
  separate(){this.lastAt=0}
  track(body,{from,to}){
    const now=Date.now();
    if(!this.lastAt||now-this.lastAt>GROUP_MS){if(this.current)this.past.push(this.current)}
    this.current={body,a:from,h:to};
    this.lastAt=now;this.future=[];
    this.trim();this.saveSoon();
  }
  settle(body,{from,to}){this.current={body,a:from,h:to};this.lastAt=0}
  undo(){
    if(!this.view)return false;
    while(this.past.length){
      const target=this.past[this.past.length-1];
      if(this.current&&target.body===this.current.body){this.past.pop();continue}
      const doc=this.build(target);
      if(!doc){this.past.pop();continue}
      this.past.pop();
      if(this.current)this.future.unshift(this.current);
      this.current=target;this.lastAt=0;
      this.apply(target,doc);
      this.trim();this.saveSoon();
      return true;
    }
    return false;
  }
  redo(){
    if(!this.view)return false;
    while(this.future.length){
      const target=this.future[0];
      if(this.current&&target.body===this.current.body){this.future.shift();continue}
      const doc=this.build(target);
      if(!doc){this.future.shift();continue}
      this.future.shift();
      if(this.current)this.past.push(this.current);
      this.current=target;this.lastAt=0;
      this.apply(target,doc);
      this.trim();this.saveSoon();
      return true;
    }
    return false;
  }
  build(target){
    try{return this.parse?this.parse(target.body):null}catch{return null}
  }
  apply(target,doc){
    const {view}=this,tr=view.state.tr,old=view.state.doc;
    // Swap only the top-level blocks that differ. Replacing the whole document
    // would rebuild every image, code block and table node view on each undo;
    // most edits stay inside one paragraph, so everything else is left alone.
    let start=0,oldEnd=old.childCount,newEnd=doc.childCount;
    while(start<oldEnd&&start<newEnd&&old.child(start).eq(doc.child(start)))start++;
    while(oldEnd>start&&newEnd>start&&old.child(oldEnd-1).eq(doc.child(newEnd-1))){oldEnd--;newEnd--}
    let from=0;
    for(let i=0;i<start;i++)from+=old.child(i).nodeSize;
    let to=from,toNew=from;
    for(let i=start;i<oldEnd;i++)to+=old.child(i).nodeSize;
    for(let i=start;i<newEnd;i++)toNew+=doc.child(i).nodeSize;
    if(to!==from||toNew!==from)tr.replace(from,to,doc.slice(from,toNew));
    const size=tr.doc.content.size,anchor=Math.max(0,Math.min(target.a??1,size)),head=Math.max(0,Math.min(target.h??anchor,size));
    try{tr.setSelection(TextSelection.create(tr.doc,anchor,head))}
    catch{tr.setSelection(Selection.near(tr.doc.resolve(Math.min(anchor,size)),-1))}
    tr.setMeta('addToHistory',false);
    this.restoring=true;
    try{view.dispatch(tr.scrollIntoView())}finally{this.restoring=false}
    this.onRestore?.();
    view.focus();
  }
  trim(){
    while(this.past.length>MAX_STEPS)this.past.shift();
    while(this.future.length>MAX_STEPS)this.future.pop();
    let total=this.bytes();
    while(total>MAX_CHARS&&this.past.length)total-=this.past.shift().body.length;
    while(total>MAX_CHARS&&this.future.length)total-=this.future.pop().body.length;
  }
  bytes(){return [...this.past,...this.future].reduce((sum,s)=>sum+s.body.length,0)}
  saveSoon(){clearTimeout(this.timer);this.timer=setTimeout(()=>this.flush(),SAVE_MS)}
  flush(){
    clearTimeout(this.timer);this.timer=0;
    if(!this.key||!this.current)return;
    return saveUndo(this.key,{currentBody:this.current.body,past:this.past,future:this.future,updatedAt:Date.now()});
  }
}
