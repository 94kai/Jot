// 日历信息：节假日、调休补班、二十四节气和农历。
// 节假日用 lunar-javascript 内置的 HolidayUtil（随依赖版本更新）；节气用同一套历法计算。
// 某个年份没有节假日数据时，只显示节气，不猜调休。
import lunar from 'lunar-javascript';

const {Solar,HolidayUtil}=lunar;
const yearCache=new Map();
const spanCache=new Map();
const pad=n=>String(n).padStart(2,'0');
const keyOf=(y,m,d)=>`${y}-${pad(m)}-${pad(d)}`;
const parseKey=key=>{const [y,m,d]=key.split('-').map(Number);return new Date(y,m-1,d)};
const LABELS={'元旦节':'元旦','清明节':'清明','端午节':'端午','中秋节':'中秋'};

export function holidayName(info){
  if(!info?.name)return '';
  return LABELS[info.name]||info.name;
}

export function dayInfo(key){
  const d=parseKey(key),map=daysOfYear(d.getFullYear());
  return map.get(key)||null;
}

function daysOfYear(year){
  if(yearCache.has(year))return yearCache.get(year);
  const map=new Map();
  for(const d=new Date(year,0,1);d.getFullYear()===year;d.setDate(d.getDate()+1)){
    const key=keyOf(d.getFullYear(),d.getMonth()+1,d.getDate());
    let info=null;
    const holiday=HolidayUtil.getHoliday(d.getFullYear(),d.getMonth()+1,d.getDate());
    if(holiday)info={name:holiday.getName(),rest:!holiday.isWork(),work:holiday.isWork(),target:holiday.getTarget()||''};
    const term=Solar.fromYmd(d.getFullYear(),d.getMonth()+1,d.getDate()).getLunar().getJieQi();
    if(term)info=Object.assign(info||{},{term});
    if(info)map.set(key,info);
  }
  yearCache.set(year,map);
  return map;
}

// 同一段假期里连续的休息日；用于「放假 N 天（M/D–M/D）」以及只在第一天显示假期名。
export function holidaySpan(key){
  if(spanCache.has(key))return spanCache.get(key);
  const first=dayInfo(key);
  if(!first?.rest){spanCache.set(key,null);return null}
  const group=first.target||first.name;
  const same=value=>{const info=dayInfo(value);return info?.rest&&(info.target||info.name)===group};
  const d=parseKey(key);
  const step=delta=>{const x=new Date(d.getFullYear(),d.getMonth(),d.getDate()+delta);return keyOf(x.getFullYear(),x.getMonth()+1,x.getDate())};
  let start=key,end=key;
  for(let i=1;i<=31;i++){const value=step(-i);if(!same(value))break;start=value}
  for(let i=1;i<=31;i++){const value=step(i);if(!same(value))break;end=value}
  const span={start,end,days:Math.round((parseKey(end)-parseKey(start))/86400000)+1};
  spanCache.set(key,span);
  return span;
}

export const isHolidayStart=key=>holidaySpan(key)?.start===key;

export function lunarDate(key){
  const d=parseKey(key),lunar=Solar.fromYmd(d.getFullYear(),d.getMonth()+1,d.getDate()).getLunar();
  const leap=lunar.getMonth()<0,month=lunar.getMonthInChinese().replace(/^闰/,''),day=lunar.getDayInChinese();
  return {leap,month,day,short:`${leap?'闰':''}${month}月${day}`,full:`农历${leap?'闰':''}${month}月${day}`};
}
