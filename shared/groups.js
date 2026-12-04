export const defaultGroups=['生活手记','工作','灵感'];
const reserved=new Set(['所有','收集箱','接下来','未分组','高','中','低','高优先级','中优先级','低优先级']);
export function validGroup(s){return typeof s==='string'&&s===s.trim()&&s.length>0&&s.length<=32&&!/[\u0000-\u001f\u007f]/.test(s)&&!reserved.has(s)}
