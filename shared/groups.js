export const defaultGroups=['生活手记','工作','灵感'];
export const notePathSep=' / ';
const reserved=new Set(['所有','接下来','未分组','收件箱','所有分组','所有笔记','直属笔记','待办','笔记','优先级','高','中','低','高优先级','中优先级','低优先级']);
export function validGroup(s){return typeof s==='string'&&s===s.trim()&&s.length>0&&s.length<=32&&!/[\u0000-\u001f\u007f/]/.test(s)&&!reserved.has(s)}
export function validNoteGroup(s){if(typeof s!=='string')return false;const parts=s.split(notePathSep);return parts.length>=1&&parts.length<=2&&parts.every(validGroup)}
export const noteParent=s=>String(s).split(notePathSep)[0];
export const noteLeaf=s=>{const parts=String(s).split(notePathSep);return parts.length>1?parts.slice(1).join(notePathSep):parts[0]};
export const isNoteSubgroup=s=>String(s).includes(notePathSep);

// Move one group up or down in the catalog. Note groups carry their whole
// block (parent plus its second level) so siblings never interleave.
export function moveGroup(list,type,name,dir){
  const way=dir===-1?-1:1;
  if(type!=='note'){
    const i=list.indexOf(name),j=i+way;
    if(i<0||j<0||j>=list.length)return false;
    [list[i],list[j]]=[list[j],list[i]];return true;
  }
  const blocks=[],seen=new Set();
  for(const g of list){const top=g.split(notePathSep)[0];if(seen.has(top))continue;seen.add(top);blocks.push([top,...list.filter(x=>x!==top&&x.split(notePathSep)[0]===top)])}
  const top=name.split(notePathSep)[0],i=blocks.findIndex(b=>b[0]===top);
  if(i<0)return false;
  if(name===top){
    const j=i+way;if(j<0||j>=blocks.length)return false;
    [blocks[i],blocks[j]]=[blocks[j],blocks[i]];
  }else{
    const block=blocks[i],k=block.indexOf(name),j=k+way;
    if(k<1||j<1||j>=block.length)return false;
    [block[k],block[j]]=[block[j],block[k]];
  }
  list.splice(0,list.length,...blocks.flat());return true;
}

// v1 kept one catalog for both types. Split it by actual usage; unused names stay available on both sides.
export function splitLegacyGroups(names,items=[]){
  const used={todo:new Set(),note:new Set()};
  for(const x of items){
    if(!x.g)continue;
    if(x.t==='TODO')used.todo.add(x.g);
    else if(x.t==='笔记')used.note.add(x.g);
  }
  return {
    todo:names.filter(n=>used.todo.has(n)||!used.note.has(n)),
    note:names.filter(n=>used.note.has(n)||!used.todo.has(n))
  };
}
