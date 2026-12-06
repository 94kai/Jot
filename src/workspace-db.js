const legacyKey='jot.server.workspace.v1';
let opening,tail=Promise.resolve();

// Called under the app's writing-window lock. Keep edits, pulls and loads in call order.
function ordered(fn){
  const result=tail.then(fn);
  tail=result.catch(()=>{});
  return result;
}
function completed(tx){
  return new Promise((resolve,reject)=>{
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error||new Error('本机存储写入已中止'));
  });
}

async function openWorkspace(){
  const raw=localStorage.getItem(legacyKey);
  // Identifies a committed migration if the app died before removing localStorage.
  const fingerprint=raw===null?null:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),n=>n.toString(16).padStart(2,'0')).join('');
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('jot-workspace',1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      // Auto-generated primary keys preserve list order; replacing an item retains its key.
      const rows=db.createObjectStore('items',{autoIncrement:true});
      rows.createIndex('id','item.id',{unique:true});
      const meta=db.createObjectStore('meta');
      if(raw===null)return;
      const old=JSON.parse(raw),dirty=new Set(old.dirty);
      for(const item of old.items)rows.add({item,rev:old.revs[item.id]??item.rev??0,dirty:dirty.has(item.id)});
      if(Array.isArray(old.groups))meta.put(old.groups,'groups');
      meta.put(fingerprint,'legacyFingerprint');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  if(raw!==null){
    const tx=db.transaction('meta'),saved=tx.objectStore('meta').get('legacyFingerprint');
    await completed(tx);
    if(saved.result!==fingerprint&&JSON.parse(raw).dirty.length){
      db.close();
      throw Error('旧版 Jot 还有未同步的修改。请先在旧版同步或备份，再重新打开；本机数据未删除。');
    }
    localStorage.removeItem(legacyKey);
  }
  return db;
}
const database=()=>opening??=openWorkspace();

export function loadWorkspace(){return ordered(async()=>{
  const db=await database(),tx=db.transaction(['items','meta']);
  const rows=tx.objectStore('items').getAll(),meta=tx.objectStore('meta');
  const groups=meta.get('groups'),cursor=meta.get('cursor');
  await completed(tx);
  const items=[],dirty=[],revs={};
  for(const row of rows.result){items.push(row.item);revs[row.item.id]=row.rev;if(row.dirty)dirty.push(row.item.id)}
  return {items,revs,dirty,groups:groups.result??null,cursor:cursor.result??null};
})}

export async function commitWorkspace(change){
  // Snapshot before the first await: the mounted editor continues mutating these objects.
  const {put=[],remove=[],groups,cursor}=structuredClone(change);
  return ordered(async()=>{
    const db=await database(),tx=db.transaction(['items','meta'],'readwrite');
    const rows=tx.objectStore('items'),byId=rows.index('id'),meta=tx.objectStore('meta');
    const changed=new Map(put.map(row=>[row.item.id,row]));
    for(const id of remove)changed.set(id,null);
    for(const [id,row] of changed){
      const key=byId.getKey(id);
      key.onsuccess=()=>{
        if(row){if(key.result===undefined)rows.add(row);else rows.put(row,key.result)}
        else if(key.result!==undefined)rows.delete(key.result);
      };
    }
    if(groups!==undefined)meta.put(groups,'groups');
    if(cursor!==undefined)meta.put(cursor,'cursor');
    await completed(tx);
  });
}
