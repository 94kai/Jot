"""Jot's authenticated API client for agents. Python 3.10+, standard library only."""
import argparse
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import secrets
import ssl
import sys
from urllib.parse import urlsplit
import uuid

IMAGE_MIME = {'png': 'image/png', 'jpeg': 'image/jpeg', 'webp': 'image/webp', 'gif': 'image/gif', 'avif': 'image/avif', 'bmp': 'image/bmp'}


def sniff_image(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n': return 'png'
    if data[:3] == b'\xff\xd8\xff': return 'jpeg'
    if data[:6] in (b'GIF87a', b'GIF89a'): return 'gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP': return 'webp'
    if data[:2] == b'BM' and len(data) > 14: return 'bmp'
    if data[4:8] == b'ftyp' and data[8:12] in (b'avif', b'avis'): return 'avif'
    return ''


def main():
    cli = argparse.ArgumentParser(description='Jot 待办、笔记与全文检索；输出 JSON')
    cmds = cli.add_subparsers(dest='cmd', required=True)
    cmds.add_parser('groups', help='列出待办和笔记的分组')
    for cmd in ('todos', 'search'):
        p = cmds.add_parser(cmd)
        if cmd == 'search':
            p.add_argument('query', help='在标题和 Markdown 正文中匹配关键词')
            p.add_argument('--type', choices=['TODO', '笔记'])
        p.add_argument('--status', choices=['open', 'done', 'all'], default='open' if cmd == 'todos' else 'all')
        p.add_argument('--priority', choices=['高', '中', '低'])
        p.add_argument('--group'); p.add_argument('--date', type=date_value)
        p.add_argument('--next', action='store_true'); p.add_argument('--offset', type=int, default=0)
        p.add_argument('--limit', type=int, default=20)
    p = cmds.add_parser('asset', help='上传图片到 Jot，返回可在正文中引用的 markdown')
    p.add_argument('file', help='本地图片路径（png / jpeg / webp / gif / avif / bmp，≤ 20 MB）')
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
    p = cmds.add_parser('history', help='列出历史版本；--rev 读取某一版的完整记录')
    p.add_argument('id', type=int)
    p.add_argument('--rev', type=int)
    args = cli.parse_args()
    # Never redirect, and never pass a bearer token on the command line.
    default_url = 'https://10.37.64.126:4173'
    url = urlsplit(os.environ.get('JOT_URL', default_url))
    if url.scheme!='https' or not url.hostname or url.username or url.password or url.path not in ('','/') or url.query or url.fragment:
        raise ValueError('JOT_URL 必须是 HTTPS 站点根地址')
    local = (url.hostname,url.port)==('10.37.64.126',4173)
    if not local and not os.environ.get('JOT_TOKEN_FILE'):
        raise ValueError('切换站点须明确指定 JOT_TOKEN_FILE')
    token = Path(os.environ.get('JOT_TOKEN_FILE', Path.home() / 'project/Jot/data/token')).read_text().strip()
    ca = os.environ.get('JOT_CA_FILE') or (str(Path.home() / 'tls/10.37.64.126.pem') if local else None)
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
        return {k:x.get(k,'') for k in ('id','rev','t','title','g','date','time','p','done','next')}

    if args.cmd == 'asset':
        data = Path(args.file).read_bytes()
        if not data: raise ValueError('图片是空文件')
        if len(data) > 20*1024*1024: raise ValueError('图片超过 20 MB')
        ext = sniff_image(data)
        if not ext: raise ValueError('仅支持 png / jpeg / webp / gif / avif / bmp；HEIC 请先转成 JPEG')
        key = 'assets/' + str(uuid.uuid4()) + '.' + ext
        conn.request('PUT', '/api/' + key, body=data,
                     headers={'Authorization': 'Bearer ' + token, 'Content-Type': IMAGE_MIME[ext], 'Content-Length': str(len(data))})
        res = conn.getresponse(); raw = res.read()
        if res.status >= 400:
            try: message = json.loads(raw).get('message', '上传失败')
            except Exception: message = '上传失败'
            raise ValueError(f'HTTP {res.status}: {message}')
        return {'key': key, 'markdown': '![](' + key + ')', 'bytes': len(data)}

    cmd = args.cmd
    if cmd == 'groups': return api('groups')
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
    if cmd.startswith('add-'):
        x = dict(id=secrets.randbelow(2**52-1)+1,rev=0,t='TODO' if cmd=='add-todo' else '笔记',
                 title='',g='',date='',time='',p='',body='',done=False,next=False,no=0)
    else:
        x = next((r for r in api('items') if r['id']==args.id),None)
        if x is None: raise ValueError('找不到这个条目 ID')
        if cmd == 'get': return x
        if x['rev'] != args.rev: raise ValueError('版本已更新，未写入；请重新读取后核对。')
    before = x.copy()
    if cmd in ('done','reopen'):
        if x['t'] != 'TODO': raise ValueError('只有待办可标记完成或重新打开')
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


if __name__=='__main__':
    try: print(json.dumps(main(),ensure_ascii=False))
    except (OSError, ValueError, http.client.HTTPException) as exc: sys.exit(str(exc))
