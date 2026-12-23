"""Jot's authenticated API client for agents. Python 3.10+; lunar/recurrence uses the local Node shared module."""
import argparse
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import sys
from urllib.parse import urlsplit
import uuid

IMAGE_MIME = {'png': 'image/png', 'jpeg': 'image/jpeg', 'webp': 'image/webp', 'gif': 'image/gif', 'avif': 'image/avif', 'bmp': 'image/bmp'}
REPO_ROOT = Path(__file__).resolve().parents[2]
RECURRENCE = REPO_ROOT / 'shared' / 'recurrence.js'


def run_node(script, payload):
    if not RECURRENCE.exists():
        raise ValueError('找不到共享日程模块，无法计算农历或下一次日期')
    env = os.environ.copy()
    env['JOT_RECURRENCE'] = RECURRENCE.as_uri()
    try:
        proc = subprocess.run(
            ['node','--input-type=module','-e',script],
            input=json.dumps(payload,ensure_ascii=False),text=True,
            capture_output=True,env=env,timeout=20,
        )
    except FileNotFoundError:
        raise ValueError('本机没有 Node，无法计算农历或重复日程')
    except subprocess.TimeoutExpired:
        raise ValueError('日程计算超时')
    if proc.returncode:
        lines = [line for line in proc.stderr.strip().splitlines() if line.strip()]
        raise ValueError('日程计算失败：' + (lines[-1] if lines else 'Node 执行失败'))
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        raise ValueError('日程计算返回格式错误')


NODE_READ = "const read=async()=>{const c=[];for await(const x of process.stdin)c.push(x);return JSON.parse(Buffer.concat(c).toString())};"


def lunar_next(month, day, leap):
    if not 1 <= month <= 12 or not 1 <= day <= 30:
        raise ValueError('农历月取 1–12，农历日取 1–30')
    out = run_node(
        NODE_READ + """
const {lunarToSolar,solarLunar}=await import(process.env.JOT_RECURRENCE);
const input=await read();
const anchor=solarLunar(input.today);
if(!anchor)throw new Error('无法计算今天的农历日期');
let date='',year=0;
for(let y=anchor.year;y<=anchor.year+4;y++){
  const s=lunarToSolar(y,input.month,input.day,input.leap);
  if(!s)continue;
  if(!date)date=s;
  if(s>=input.today){date=s;year=y;break}
}
if(!date)throw new Error('这个农历日期无效');
console.log(JSON.stringify({date,year}));
""",
        {'today':dt.date.today().isoformat(),'month':month,'day':day,'leap':bool(leap)},
    )
    if not out.get('date'):
        raise ValueError('这个农历日期无效')
    return out


def lunar_of(date):
    return run_node(
        NODE_READ + """
const {solarLunar}=await import(process.env.JOT_RECURRENCE);
const input=await read();
console.log(JSON.stringify(solarLunar(input.date)));
""",
        {'date':date},
    )


def schedule_next(items):
    if not items:
        return {}
    payload = {'today':dt.date.today().isoformat(),'items':items}
    result = run_node(
        NODE_READ + """
const {nextEventOccurrence}=await import(process.env.JOT_RECURRENCE);
const input=await read();
console.log(JSON.stringify(input.items.map(x=>({id:x.id,next:nextEventOccurrence(x,input.today)}))));
""",
        payload,
    )
    return {row['id']:row.get('next') for row in result}


def sniff_image(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n': return 'png'
    if data[:3] == b'\xff\xd8\xff': return 'jpeg'
    if data[:6] in (b'GIF87a', b'GIF89a'): return 'gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP': return 'webp'
    if data[:2] == b'BM' and len(data) > 14: return 'bmp'
    if data[4:8] == b'ftyp' and data[8:12] in (b'avif', b'avis'): return 'avif'
    return ''


def schedule_base(item_id):
    return dict(id=item_id, rev=0, t='日程', title='', g='', p='', body='', date='', time='08:00',
                calendar='solar', lunar=None, repeat=None, remind=[0], remindTimes={},
                done=False, doneAt='', next=False, no=0)


def apply_schedule(x, args, creating):
    if creating:
        x['title'] = args.title
    elif args.title is not None:
        x['title'] = args.title
    if args.body is not None:
        x['body'] = sys.stdin.read() if args.body == '-' else args.body

    current_calendar = x.get('calendar') if x.get('calendar') in ('solar','lunar') else 'solar'
    calendar = args.calendar or current_calendar
    lunar_changed = any(v is not None for v in (args.lunar_month,args.lunar_day,args.lunar_leap))
    date_arg = args.date
    if date_arg == '':
        raise ValueError('日程需要日期')

    if calendar == 'lunar':
        old_lunar = x.get('lunar') or {}
        if creating or args.calendar == 'lunar' or lunar_changed or date_arg is not None:
            month = args.lunar_month if args.lunar_month is not None else old_lunar.get('month')
            day = args.lunar_day if args.lunar_day is not None else old_lunar.get('day')
            leap = args.lunar_leap if args.lunar_leap is not None else old_lunar.get('leap',False)
            base_date = date_arg or x.get('date')
            if (not month or not day) and base_date:
                info = lunar_of(base_date)
                if not info:
                    raise ValueError('无法把公历日期换成农历')
                month = month or info.get('month'); day = day or info.get('day')
                if args.lunar_leap is None and not old_lunar: leap = info.get('leap',False)
            if date_arg:
                info = lunar_of(date_arg)
                year = info.get('year') if info else old_lunar.get('year')
                date = date_arg
            else:
                if not month or not day:
                    raise ValueError('农历日程需要 --lunar-month 和 --lunar-day')
                hit = lunar_next(int(month),int(day),bool(leap))
                date = hit['date']; year = hit['year']
            x['calendar'] = 'lunar'
            x['lunar'] = {'month':int(month),'day':int(day),'leap':bool(leap),'year':year}
            x['date'] = date
        else:
            x['calendar'] = 'lunar'
    else:
        if date_arg is not None:
            x['date'] = date_arg
        if creating and not x.get('date'):
            raise ValueError('日程需要 --date')
        if x.get('date'):
            x['calendar'] = 'solar'; x['lunar'] = None

    if not x.get('date'):
        raise ValueError('日程需要日期')
    if x.get('allDay'):
        x['time'] = '08:00'
    x.pop('allDay', None)
    if args.time is not None:
        x['time'] = args.time
    if not x.get('time'):
        x['time'] = '08:00'

    repeat = x.get('repeat')
    if args.clear_repeat:
        repeat = None
    elif args.repeat:
        freq = args.repeat.upper()
        if x['calendar'] == 'lunar' and freq != 'YEARLY':
            raise ValueError('农历日程只支持按年重复，请用 --repeat yearly')
        interval = args.interval if args.interval is not None else 1
        until = args.until or ''
        if not 1 <= interval <= 365:
            raise ValueError('重复间隔取 1–365')
        if until and until < x['date']:
            raise ValueError('结束日期早于日程日期')
        repeat = {'freq':freq,'interval':interval,'until':until}
    elif args.interval is not None or args.until is not None:
        if not repeat:
            raise ValueError('设置间隔或结束日期需要同时使用 --repeat')
        interval = args.interval if args.interval is not None else repeat.get('interval',1)
        until = args.until if args.until is not None else repeat.get('until','')
        if not 1 <= interval <= 365:
            raise ValueError('重复间隔取 1–365')
        if until and until < x['date']:
            raise ValueError('结束日期早于日程日期')
        repeat = dict(repeat, interval=interval, until=until)
    if repeat and x['calendar'] == 'lunar' and repeat.get('freq') != 'YEARLY':
        raise ValueError('农历日程只支持按年重复')
    x['repeat'] = repeat

    if args.remind is not None:
        x['remind'] = args.remind
    leads = [0] + [n for n in (x.get('remind') or []) if n in (1,3,7)]
    x['remind'] = sorted(set(leads))
    times = args.remind_times if args.remind_times is not None else (x.get('remindTimes') or {})
    clean_times = {}
    if isinstance(times, dict):
        for lead in x['remind']:
            if lead <= 0:
                continue
            value = times.get(str(lead))
            if isinstance(value, str) and value and value != x['time']:
                clean_times[str(lead)] = value
    x['remindTimes'] = clean_times
    if not str(x.get('title','')).strip():
        raise ValueError('标题不能为空')


def main():
    cli = argparse.ArgumentParser(description='Jot 待办、笔记、日程与全文检索；输出 JSON')
    cmds = cli.add_subparsers(dest='cmd', required=True)
    cmds.add_parser('groups', help='列出待办和笔记的分组')
    p = cmds.add_parser('agenda', help='查看指定日期和次日的日程、提醒、待办合并视图')
    p.add_argument('--date', type=date_value, help='以这一天为今天，默认今天')
    p.add_argument('--days', type=int, help='从指定日期起返回多少天（1–31），默认 2 天')
    p = cmds.add_parser('schedules', help='查看日程（只看日程，不含待办）')
    p.add_argument('--date', type=date_value, help='只看下一次发生在这一天的日程')
    p.add_argument('--from', dest='from_date', type=date_value, help='下一次发生不早于这一天')
    p.add_argument('--to', dest='to_date', type=date_value, help='下一次发生不晚于这一天')
    p.add_argument('--calendar', choices=['solar','lunar'])
    p.add_argument('--offset', type=int, default=0)
    p.add_argument('--limit', type=int, default=20)
    for cmd in ('todos', 'search'):
        p = cmds.add_parser(cmd)
        if cmd == 'search':
            p.add_argument('query', help='在标题和正文/备注中匹配关键词')
            p.add_argument('--type', choices=['TODO', '笔记', '日程'])
        p.add_argument('--status', choices=['open', 'done', 'all'], default='open' if cmd == 'todos' else 'all')
        p.add_argument('--priority', choices=['高', '中', '低'])
        p.add_argument('--group'); p.add_argument('--date', type=date_value)
        p.add_argument('--next', action='store_true'); p.add_argument('--offset', type=int, default=0)
        p.add_argument('--limit', type=int, default=20)
    p = cmds.add_parser('asset', help='上传图片或 PDF 到 Jot，返回附件引用')
    p.add_argument('file', help='本地图片或 PDF 路径（≤ 20 MB）')
    for cmd in ('get', 'done', 'reopen', 'edit', 'add-todo', 'add-note'):
        p = cmds.add_parser(cmd)
        if cmd.startswith('add-'):
            p.add_argument('title')
        else:
            p.add_argument('id', type=int)
            if cmd != 'get': p.add_argument('--rev', type=int, required=True)
        if cmd == 'edit': p.add_argument('--title')
        if cmd in ('edit', 'add-todo', 'add-note'):
            p.add_argument('--body', help='Markdown 正文，- 表示从标准输入读取'); p.add_argument('--group')
            p.add_argument('--date', type=date_value); p.add_argument('--time', type=time_value)
            p.add_argument('--priority', choices=['', '高', '中', '低'])
    for cmd in ('add-schedule', 'edit-schedule'):
        p = cmds.add_parser(cmd, help=('创建日程' if cmd=='add-schedule' else '修改日程') + '；日程与待办分开')
        if cmd == 'add-schedule':
            p.add_argument('title')
        else:
            p.add_argument('id', type=int); p.add_argument('--rev', type=int, required=True)
            p.add_argument('--title')
        p.add_argument('--body', help='备注，- 表示从标准输入读取')
        p.add_argument('--date', type=date_value, help='公历日期；农历日程可省略并由农历换算')
        p.add_argument('--time', type=time_value, help='具体时间；省略默认 08:00')
        p.add_argument('--calendar', choices=['solar','lunar'])
        p.add_argument('--lunar-month', type=int)
        p.add_argument('--lunar-day', type=int)
        p.add_argument('--lunar-leap', action='store_true', default=None)
        p.add_argument('--repeat', choices=['daily','weekly','monthly','yearly'])
        p.add_argument('--interval', type=int)
        p.add_argument('--until', type=date_value)
        p.add_argument('--clear-repeat', action='store_true')
        p.add_argument('--remind', type=remind_value, help='额外提前天数，只支持 1,3,7；当天始终提醒')
        p.add_argument('--remind-times', type=remind_times_value, help='提前提醒的独立时间，如 1=09:00,7=20:00；不填则与日程时间一致，空字符串清空')
    p = cmds.add_parser('history', help='列出历史版本；--rev 读取某一版的完整记录')
    p.add_argument('id', type=int)
    p.add_argument('--rev', type=int)
    args = cli.parse_args()
    # Never redirect, and never pass a bearer token on the command line.
    default_url = 'https://jot.xuekai.top:8888'
    url = urlsplit(os.environ.get('JOT_URL', default_url))
    if url.scheme!='https' or not url.hostname or url.username or url.password or url.path not in ('','/') or url.query or url.fragment:
        raise ValueError('JOT_URL 必须是 HTTPS 站点根地址')
    known = (url.hostname,url.port) in {('jot.xuekai.top',8888),('10.37.64.126',4173)}
    if not known and not os.environ.get('JOT_TOKEN_FILE'):
        raise ValueError('切换站点须明确指定 JOT_TOKEN_FILE')
    token = Path(os.environ.get('JOT_TOKEN_FILE', Path.home() / '.config/jot/token')).read_text().strip()
    ca = os.environ.get('JOT_CA_FILE') or (str(Path.home() / 'tls/10.37.64.126.pem') if url.hostname=='10.37.64.126' else None)
    ctx = ssl.create_default_context(cafile=ca)
    ctx.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    conn = http.client.HTTPSConnection(url.hostname, url.port, context=ctx, timeout=15)

    def api(path, payload=None):
        conn.request('GET' if payload is None else 'PUT', '/api/' + path,
                     body=None if payload is None else json.dumps(payload, ensure_ascii=False).encode(),
                     headers={'Authorization':'Bearer ' + token, 'Content-Type':'application/json'})
        res = conn.getresponse(); data = json.load(res)
        if res.status == 409: raise ValueError('版本冲突，未写入；请重新读取条目后核对修改。')
        if res.status >= 400: raise ValueError(f"HTTP {res.status}: {data.get('message', '请求失败')}")
        return data

    def summary(x):
        out = {k:x.get(k,'') for k in ('id','rev','t','title','g','date','time','p','done','next')}
        out['repeat'] = x.get('repeat')
        if x.get('t') == '日程':
            out.pop('next', None)
            for key in ('calendar','lunar','remind','remindTimes'):
                if key in x: out[key] = x.get(key)
        return out

    if args.cmd == 'asset':
        data = Path(args.file).read_bytes()
        if not data: raise ValueError('附件是空文件')
        if len(data) > 20*1024*1024: raise ValueError('附件超过 20 MB')
        ext = 'pdf' if data.startswith(b'%PDF-') else sniff_image(data)
        if not ext: raise ValueError('仅支持 PDF 或 png / jpeg / webp / gif / avif / bmp；HEIC 请先转成 JPEG')
        key = 'assets/' + str(uuid.uuid4()) + '.' + ext
        conn.request('PUT', '/api/' + key, body=data,
                     headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/pdf' if ext == 'pdf' else IMAGE_MIME[ext], 'Content-Length': str(len(data))})
        res = conn.getresponse(); raw = res.read()
        if res.status >= 400:
            try: message = json.loads(raw).get('message', '上传失败')
            except Exception: message = '上传失败'
            raise ValueError(f'HTTP {res.status}: {message}')
        return {'key': key, 'markdown': ('[PDF](/api/' + key + ')') if ext == 'pdf' else '![](' + key + ')', 'bytes': len(data)}

    cmd = args.cmd
    if cmd == 'groups': return api('groups')
    if cmd == 'agenda':
        date = args.date or dt.date.today().isoformat()
        path = 'agenda?date=' + date
        if args.days is not None:
            if not 1 <= args.days <= 31: cli.error('days 取 1–31')
            path += '&days=' + str(args.days)
        return api(path)
    if cmd == 'schedules':
        if not 1 <= args.limit <= 100 or args.offset < 0:
            cli.error('limit 取 1–100，offset 不可为负')
        events = [x for x in api('items') if x.get('t') == '日程']
        compact = [{k:x.get(k) for k in ('id','t','title','date','time','calendar','lunar','repeat')} for x in events]
        nexts = schedule_next(compact)
        rows = []
        for x in events:
            nxt = nexts.get(x['id'])
            if args.calendar and x.get('calendar','solar') != args.calendar:
                continue
            if args.date and nxt != args.date:
                continue
            if args.from_date and (not nxt or nxt < args.from_date):
                continue
            if args.to_date and (not nxt or nxt > args.to_date):
                continue
            row = summary(x)
            row['next'] = nxt or ''
            rows.append(row)
        rows.sort(key=lambda row:(row['next'] or '9999-99-99', row['title']))
        return {'total':len(rows),'offset':args.offset,'items':rows[args.offset:args.offset+args.limit]}
    if cmd in ('todos','search'):
        if not 1 <= args.limit <= 100 or args.offset < 0: cli.error('limit 取 1–100，offset 不可为负')
        term = args.query.strip().lower() if cmd == 'search' else ''
        if cmd == 'search' and not term: cli.error('搜索关键词不能为空')
        items = sorted(api('items'), key=lambda x:x['updatedAt'], reverse=True)
        rows = []
        for x in items:
            if (cmd == 'todos' and x['t'] != 'TODO') or (cmd == 'search' and args.type and x['t'] != args.type): continue
            if args.status != 'all' and (x['t'] != 'TODO' or x['done'] != (args.status == 'done')): continue
            if any(v is not None and v != x[k] for k,v in [('g',args.group),('p',args.priority),('date',args.date)]): continue
            if args.next and not x['next']: continue
            pos = x['body'].lower().find(term) if term else -1
            if term and pos < 0 and term not in x['title'].lower(): continue
            row = summary(x)
            if term: row['snippet'] = x['body'][max(0,pos-35):max(0,pos)+110]
            rows.append(row)
        return {'total':len(rows),'offset':args.offset,'items':rows[args.offset:args.offset+args.limit]}
    if cmd == 'history':
        base = 'items/%d/history' % args.id
        if args.rev is not None:
            return api(base + '/' + str(args.rev))
        data = api(base)
        current = data['current']
        return {'id':current['id'],'current':{k:current.get(k) for k in ('rev','updatedAt','title')},
                'total':len(data['versions']),'versions':data['versions']}
    if cmd == 'add-schedule':
        x = schedule_base(secrets.randbelow(2**52-1)+1)
        apply_schedule(x, args, True)
        x['updatedAt'] = dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        x['rev'] = api('items/'+str(x['id']), x)['rev']
        return summary(x)
    if cmd == 'edit-schedule':
        x = next((r for r in api('items') if r['id']==args.id), None)
        if x is None:
            raise ValueError('找不到这个条目 ID')
        if x.get('t') != '日程':
            raise ValueError('这个 ID 不是日程；待办请用 edit')
        if x['rev'] != args.rev:
            raise ValueError('版本已更新，未写入；请重新读取后核对。')
        apply_schedule(x, args, False)
        x['updatedAt'] = dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        x['rev'] = api('items/'+str(x['id']), x)['rev']
        return summary(x)
    if cmd.startswith('add-'):
        x = dict(id=secrets.randbelow(2**52-1)+1,rev=0,t='TODO' if cmd=='add-todo' else '笔记',
                 title='',g='',date='',time='',p='',body='',done=False,next=False,no=0)
    else:
        x = next((r for r in api('items') if r['id']==args.id),None)
        if x is None: raise ValueError('找不到这个条目 ID')
        if cmd == 'get': return x
        if cmd == 'edit' and x['t'] == '日程':
            raise ValueError('这是日程，请用 edit-schedule；待办和日程分开处理')
        if x['rev'] != args.rev: raise ValueError('版本已更新，未写入；请重新读取后核对。')
    before = x.copy()
    if cmd in ('done','reopen'):
        if x['t'] != 'TODO': raise ValueError('只有待办可标记完成或重新打开；日程没有完成状态')
        x['done'] = cmd=='done'
        if x['done']: x['next']=False
    else:
        for attr,key in [('title','title'),('body','body'),('priority','p'),('date','date'),('time','time'),('group','g')]:
            v = getattr(args,attr,None)
            if v is not None: x[key] = sys.stdin.read() if key=='body' and v=='-' else v
        if args.date is not None:
            x['time'] = (x.get('time') or '09:00') if x['date'] else ''
        if args.time is not None and not x['date']: raise ValueError('设置提醒时间需要同时设置日期')
        if not x['title'].strip(): raise ValueError('标题不能为空')
        if args.priority and x['t']!='TODO': raise ValueError('优先级只适用于待办')
    if x!=before:
        x['updatedAt']=dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        x['rev']=api('items/'+str(x['id']),x)['rev']
    return summary(x)


def date_value(s):
    if s=='': return s
    try: return dt.date.fromisoformat(s).isoformat()
    except ValueError: raise argparse.ArgumentTypeError('日期格式为 YYYY-MM-DD')


def time_value(s):
    if s=='': return s
    try: return dt.datetime.strptime(s,'%H:%M').strftime('%H:%M')
    except ValueError: raise argparse.ArgumentTypeError('时间格式为 HH:MM（24 小时制）')


def remind_value(s):
    if s == '':
        return [0]
    try:
        values = [int(part.strip()) for part in s.split(',') if part.strip() != '']
    except ValueError:
        raise argparse.ArgumentTypeError('提醒天数用逗号分隔的整数，如 1,3,7')
    if any(value not in (0,1,3,7) for value in values):
        raise argparse.ArgumentTypeError('提醒天数只支持 0、1、3、7；当天始终提醒')
    return sorted(set([0] + values))


def remind_times_value(s):
    if s.strip() == '':
        return {}
    out = {}
    for part in s.split(','):
        part = part.strip()
        if not part:
            continue
        if '=' not in part:
            raise argparse.ArgumentTypeError('提醒时间格式为 提前天数=HH:MM，如 1=09:00,7=20:00')
        lead_text, time_text = part.split('=', 1)
        try:
            lead = int(lead_text.strip())
        except ValueError:
            raise argparse.ArgumentTypeError('提醒时间格式为 提前天数=HH:MM，如 1=09:00,7=20:00')
        if lead not in (1,3,7):
            raise argparse.ArgumentTypeError('只能为提前 1、3、7 天设置提醒时间')
        try:
            value = dt.datetime.strptime(time_text.strip(),'%H:%M').strftime('%H:%M')
        except ValueError:
            raise argparse.ArgumentTypeError('时间格式为 HH:MM（24 小时制）')
        out[str(lead)] = value
    return out


if __name__=='__main__':
    try: print(json.dumps(main(),ensure_ascii=False))
    except (OSError, ValueError, http.client.HTTPException) as exc: sys.exit(str(exc))
