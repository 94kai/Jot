// 前后端共用的日期、重复规则和农历换算。只处理日期字符串，不依赖浏览器 API。
import lunar from 'lunar-javascript';

const {Solar,Lunar}=lunar;
export const FREQS=['DAILY','WEEKLY','MONTHLY','YEARLY'];
const FREQ_LABEL={DAILY:'天',WEEKLY:'周',MONTHLY:'月',YEARLY:'年'};
const MONTH_CN=['正','二','三','四','五','六','七','八','九','十','冬','腊'];
const DAY_CN=['初一','初二','初三','初四','初五','初六','初七','初八','初九','初十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十','廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十'];

export const dateKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const parseDate=key=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key||''));if(!m)return null;const d=new Date(+m[1],+m[2]-1,+m[3]);return d.getFullYear()===+m[1]&&d.getMonth()===+m[2]-1&&d.getDate()===+m[3]?d:null};
const date=key=>parseDate(key)||null;
const make=(y,m,d)=>dateKey(new Date(y,m,d));
const daysInMonth=(y,m)=>new Date(y,m,0).getDate();

export function addDays(key,n){const d=date(key);if(!d)return '';d.setDate(d.getDate()+n);return dateKey(d)}
export function addMonths(key,n){const d=date(key);if(!d)return '';const y=d.getFullYear(),m=d.getMonth()+n,day=d.getDate();return make(y,m,Math.min(day,daysInMonth(y,m+1)))}
export function addYears(key,n){const d=date(key);if(!d)return '';const y=d.getFullYear()+n,m=d.getMonth()+1,day=d.getDate();return make(y,m-1,Math.min(day,daysInMonth(y,m)))}
function addMonthsDay(key,n,day){const d=date(key);if(!d)return '';const y=d.getFullYear(),m=d.getMonth()+n;return make(y,m,Math.min(day,daysInMonth(y,m+1)))}
function addYearsDay(key,n,month,day){const d=date(key);if(!d)return '';const y=d.getFullYear()+n;return make(y,month-1,Math.min(day,daysInMonth(y,month)))}

export function repeatValid(repeat){
  return repeat==null||(typeof repeat==='object'&&FREQS.includes(repeat.freq)&&Number.isInteger(repeat.interval)&&repeat.interval>=1&&repeat.interval<=365&&(repeat.until===undefined||repeat.until===''||repeat.until===null||Boolean(parseDate(repeat.until))));
}
export function repeatSummary(repeat){
  if(!repeat)return '不重复';
  const label=FREQ_LABEL[repeat.freq]||'';
  const base=(repeat.interval||1)===1?`每${label}`:`每 ${repeat.interval} ${label}`;
  return repeat.until?`${base}，到 ${repeat.until}`:base;
}
export function reminderSummary(leads,times){
  if(!Array.isArray(leads)||!leads.length)return '不提醒';
  const custom=times&&typeof times==='object'?times:{};
  return [...new Set(leads)].sort((a,b)=>a-b).map(n=>n===0?'当天':`提前 ${n} 天${custom[n]?` ${custom[n]}`:''}`).join('、');
}
// 日程不再区分“全天”：始终有一个具体时间，默认上午 8 点。
export const EVENT_DEFAULT_TIME='08:00';
const TIME_RE=/^([01]\d|2[0-3]):[0-5]\d$/;
export const eventTime=event=>{
  if(event?.allDay)return EVENT_DEFAULT_TIME;
  return TIME_RE.test(event?.time||'')?event.time:EVENT_DEFAULT_TIME;
};
// 日程一定会提醒：当天必提醒，额外支持提前 1、3、7 天。
export const eventReminders=event=>{
  const extra=Array.isArray(event?.remind)?event.remind.map(Number).filter(n=>[1,3,7].includes(n)):[];
  return [0,...new Set(extra)].sort((a,b)=>a-b);
};
// 提前提醒可以各自设置时间；没单独设置的提醒沿用日程自己的时间。
export const eventRemindTimes=event=>{
  const source=event?.remindTimes&&typeof event.remindTimes==='object'&&!Array.isArray(event.remindTimes)?event.remindTimes:{};
  const out={};
  for(const lead of eventReminders(event))if(lead>0&&TIME_RE.test(source[lead]||''))out[lead]=source[lead];
  return out;
};
export const eventReminderTime=(event,lead)=>{
  if(!lead)return eventTime(event);
  const times=event?.remindTimes;
  const value=times&&typeof times==='object'&&!Array.isArray(times)?times[lead]:'';
  return TIME_RE.test(value||'')?value:eventTime(event);
};
export function lunarLabel(value){
  if(!value||!value.month||!value.day)return '';
  return `农历${value.leap?'闰':''}${MONTH_CN[value.month-1]||'?'}月${DAY_CN[value.day-1]||'?'}`;
}
export function lunarToSolar(year,month,day,leap=false){
  if(!Number.isInteger(year)||!Number.isInteger(month)||!Number.isInteger(day)||month<1||month>12||day<1||day>30)return '';
  const attempt=(m,d)=>{
    try{
      const l=Lunar.fromYmd(year,m,d);
      if(l.getMonth()!==m||l.getDay()!==d)return '';
      return l.getSolar().toYmd();
    }catch{return ''}
  };
  if(leap){
    const hit=attempt(-month,day);if(hit)return hit;
  }
  const normal=attempt(month,day);if(normal)return normal;
  // 农历小月没有三十时，生日/纪念日按当月最后一天处理。
  if(day===30)return attempt(leap?-month:month,29);
  return '';
}
export function solarLunar(key){
  const d=date(key);if(!d)return null;
  try{
    const l=Solar.fromYmd(d.getFullYear(),d.getMonth()+1,d.getDate()).getLunar();
    const m=l.getMonth(),leap=m<0;
    return {year:l.getYear(),month:Math.abs(m),day:l.getDay(),leap,monthName:l.getMonthInChinese().replace(/^闰/,''),dayName:l.getDayInChinese(),label:`农历${leap?'闰':''}${l.getMonthInChinese().replace(/^闰/,'')}月${l.getDayInChinese()}`};
  }catch{return null}
}

export function nextRepeatDate(key,repeat){
  if(!repeat||!repeatValid(repeat))return null;
  const d=date(key);if(!d)return null;
  let next='';
  if(repeat.freq==='DAILY')next=addDays(key,repeat.interval);
  else if(repeat.freq==='WEEKLY')next=addDays(key,7*repeat.interval);
  else if(repeat.freq==='MONTHLY'){const current=date(key),day=repeat.day||current.getDate();next=addMonthsDay(key,repeat.interval,day)}
  else if(repeat.freq==='YEARLY'){const current=date(key),month=repeat.month||current.getMonth()+1,day=repeat.day||current.getDate();next=addYearsDay(key,repeat.interval,month,day)}
  if(!next||(repeat.until&&next>repeat.until))return null;
  return next;
}
export function advanceRepeatDate(key,repeat,today=dateKey(new Date())){
  let next=nextRepeatDate(key,repeat);
  let guard=0;
  while(next&&next<=today&&guard++<10000)next=nextRepeatDate(next,repeat);
  return next;
}

function solarOccurrences(event,start,end){
  const anchor=event.date;
  if(!parseDate(anchor)||!parseDate(start)||!parseDate(end)||start>end)return [];
  if(!event.repeat)return anchor>=start&&anchor<=end?[anchor]:[];
  const repeat=event.repeat;
  const until=repeat.until&&repeat.until<end?repeat.until:end;
  const out=[];
  const push=key=>{if(key&&key>=start&&key<=until&&key<=end)out.push(key)};
  if(repeat.freq==='DAILY'||repeat.freq==='WEEKLY'){
    const step=repeat.freq==='DAILY'?repeat.interval:repeat.interval*7;
    let key=anchor;
    if(key<start){
      const diff=Math.round((date(start)-date(anchor))/86400000);
      key=addDays(anchor,Math.max(0,Math.floor(diff/step))*step);
      while(key<start)key=addDays(key,step);
    }
    for(let guard=0;key&&key<=until&&guard<20000;guard++){push(key);key=addDays(key,step)}
  }else if(repeat.freq==='MONTHLY'){
    for(let n=0,guard=0;guard<1200;guard++,n++){
      const key=addMonths(anchor,n*repeat.interval);
      if(!key||key>until)break;
      push(key);
    }
  }else if(repeat.freq==='YEARLY'){
    for(let n=0,guard=0;guard<300;guard++,n++){
      const key=addYears(anchor,n*repeat.interval);
      if(!key||key>until)break;
      push(key);
    }
  }
  return out;
}

function lunarOccurrences(event,start,end){
  const l=event.lunar;
  if(!l||!l.month||!l.day)return [];
  if(!event.repeat||event.repeat.freq!=='YEARLY'){
    return event.date>=start&&event.date<=end?[event.date]:[];
  }
  const startL=solarLunar(start),endL=solarLunar(end);
  if(!startL||!endL)return [];
  const anchorYear=l.year||(solarLunar(event.date)?.year)||startL.year;
  const interval=event.repeat.interval||1;
  const out=[];
  for(let year=startL.year-1;year<=endL.year+1;year++){
    if((year-anchorYear)%interval!==0)continue;
    const key=lunarToSolar(year,l.month,l.day,l.leap);
    if(!key)continue;
    if(key>end)continue;
    if(event.repeat.until&&key>event.repeat.until)continue;
    if(key>=start&&key<=end)out.push(key);
  }
  return [...new Set(out)].sort();
}

export function eventOccurrences(event,start,end){
  if(!event||event.t!=='日程')return [];
  if(event.calendar==='lunar'&&event.lunar&&event.repeat?.freq==='YEARLY')return lunarOccurrences(event,start,end);
  return solarOccurrences(event,start,end);
}
export function nextEventOccurrence(event,from=dateKey(new Date())){
  if(!event||event.t!=='日程'||!event.date)return null;
  if(!event.repeat)return event.date>=from?event.date:null;
  const end=addYears(from,5);
  return eventOccurrences(event,from,end)[0]||null;
}
