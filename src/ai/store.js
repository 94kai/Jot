// Only thread identity and drafts live in the browser. Messages come from DSH.
const DB='jot-ai',STORE='threads';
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
    const tx=db.transaction(STORE,mode),request=run(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(request?.result);
    tx.onerror=tx.onabort=()=>reject(tx.error);
  }));
}
export const loadThread=scope=>task('readonly',s=>s.get(scope)).catch(()=>null);
export const saveThread=(scope,value)=>task('readwrite',s=>s.put(value,scope)).catch(()=>{});
const draftKey=scope=>'jot.ai.draft.'+scope;
export function loadDraft(scope){try{return localStorage.getItem(draftKey(scope))||''}catch{return''}}
export function saveDraft(scope,text){try{if(text)localStorage.setItem(draftKey(scope),text);else localStorage.removeItem(draftKey(scope))}catch{}}
