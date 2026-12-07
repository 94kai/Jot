export const defaultGroups=['生活手记','工作','灵感'];
const reserved=new Set(['所有','收集箱','接下来','未分组','所有分组','待办','笔记','优先级','高','中','低','高优先级','中优先级','低优先级']);
export function validGroup(s){return typeof s==='string'&&s===s.trim()&&s.length>0&&s.length<=32&&!/[\u0000-\u001f\u007f]/.test(s)&&!reserved.has(s)}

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
