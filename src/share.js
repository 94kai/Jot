import { mountEditor } from './writer.js';

const title = document.getElementById('share-title');
const meta = document.getElementById('share-meta');
const host = document.getElementById('share-body');
const msg = document.getElementById('share-msg');
let toastTimer;
const toast = text => {
  const el = document.querySelector('.toast');
  if (!el) return;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, 2200);
};
function fail(text) {
  title.textContent = '链接无效';
  meta.textContent = '';
  host.textContent = '';
  msg.hidden = false;
  msg.textContent = text;
  document.title = '链接无效 · Jot';
}
function stamp(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
async function main() {
  const id = (location.pathname.match(/^\/s\/([A-Za-z0-9_-]{20,32})\/?$/) || [])[1];
  if (!id) return fail('链接不完整。');
  let item;
  try {
    const r = await fetch('/api/share/' + id, { cache: 'no-store' });
    if (!r.ok) throw Error(r.status === 404 ? '这条分享不存在或已被取消。' : '暂时无法打开这条分享。');
    item = await r.json();
  } catch (e) { return fail(e.message || '暂时无法打开这条分享。'); }
  const name = item.title || '无标题';
  document.title = name + ' · Jot';
  title.textContent = name;
  meta.textContent = (item.t === 'TODO' ? '待办' : '笔记') + (item.updatedAt ? ' · 更新于 ' + stamp(item.updatedAt) : '');
  window.__JOT_ASSET_PREFIX = '/s/' + id + '/assets/';
  try {
    await mountEditor(host, item.body || '', '', () => {}, toast, { readOnly: true });
  } catch { fail('正文未能显示。'); }
}
void main();
