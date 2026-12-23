import { $nodeSchema, $remark } from '@milkdown/kit/utils';
import { TextSelection } from '@milkdown/kit/prose/state';
import { setupFullscreenButton } from './fullscreen.js';

// A custom view is stored as a single fenced code block:
//
// ```view
// [{ "date": "2026-12-01", "kg": 71.4 }]
// ---
// return `<p>${data.length} 条记录</p>`;
// ```
//
// The part before the first standalone `---` is the data source (JSON), the
// rest is JavaScript that receives the parsed value as `data` and returns HTML.

const SEPARATOR = /^[ \t]*---[ \t]*$/m;

function splitSource(value) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n');
  const separator = SEPARATOR.exec(text);
  if (!separator) return { data: text.trim(), code: '' };
  return {
    data: text.slice(0, separator.index).trim(),
    code: text.slice(separator.index + separator[0].length).replace(/^\n/, '').trim(),
  };
}

function joinSource(data, code) {
  const body = String(data ?? '').trim();
  const script = String(code ?? '').trim();
  return script ? `${body}\n---\n${script}` : body;
}

function walk(node, visit) {
  if (!Array.isArray(node.children)) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    const replacement = visit(child);
    if (replacement) { node.children[i] = replacement; continue; }
    walk(child, visit);
  }
}

// Turn a `view` code block into a dedicated mdast node before Milkdown maps the
// tree onto the ProseMirror schema. The fence info after `view` is the optional
// display name, so it survives as ```view 名称 without touching the data.
const remarkCustomView = $remark('jot-custom-view', () => () => (tree) => {
  walk(tree, (node) => {
    if (node.type !== 'code' || String(node.lang ?? '').trim().toLowerCase() !== 'view') return;
    return { type: 'customView', ...splitSource(node.value), name: String(node.meta ?? '').trim() };
  });
});

const customViewSchema = $nodeSchema('custom_view', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  defining: true,
  isolating: true,
  attrs: {
    data: { default: '', validate: 'string' },
    code: { default: '', validate: 'string' },
    name: { default: '', validate: 'string' },
  },
  parseDOM: [{
    tag: 'div[data-jot-view]',
    getAttrs: (dom) => {
      try {
        const value = JSON.parse(dom.getAttribute('data-jot-view') || '{}');
        return { data: String(value.data ?? ''), code: String(value.code ?? ''), name: String(value.name ?? '') };
      } catch { return false; }
    },
  }],
  toDOM: (node) => ['div', {
    'data-jot-view': JSON.stringify({ data: node.attrs.data, code: node.attrs.code, name: node.attrs.name }),
  }],
  parseMarkdown: {
    match: (node) => node.type === 'customView',
    runner: (state, node, type) => {
      state.addNode(type, { data: node.data ?? '', code: node.code ?? '', name: node.name ?? '' });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'custom_view',
    runner: (state, node) => {
      state.addNode('code', undefined, joinSource(node.attrs.data, node.attrs.code), {
        lang: 'view',
        ...(node.attrs.name ? { meta: node.attrs.name } : {}),
      });
    },
  },
}));

export const customView = [remarkCustomView, customViewSchema];

const STARTER_DATA = `[
  {"date": "2026-11-01", "kg": 72.6},
  {"date": "2026-11-08", "kg": 72.1},
  {"date": "2026-11-15", "kg": 71.9},
  {"date": "2026-11-22", "kg": 72.0},
  {"date": "2026-11-29", "kg": 71.5},
  {"date": "2026-12-06", "kg": 71.2}
]`;

const STARTER_CODE = `const rows = data.slice().sort((a, b) => a.date.localeCompare(b.date));
if (!rows.length) return '<p style="color:var(--mut);text-align:center;padding:16px">还没有记录</p>';

const W = 620, H = 210, L = 34, R = 16, T = 24, B = 28;
const kg = rows.map(r => r.kg), lo = Math.min(...kg), hi = Math.max(...kg);
const span = hi - lo || 1;
const x = i => L + (W - L - R) * (rows.length > 1 ? i / (rows.length - 1) : 0.5);
const y = v => T + (H - T - B) * (1 - (v - lo + span * 0.18) / (span * 1.36));
const pts = rows.map((r, i) => x(i) + ',' + y(r.kg)).join(' ');
const grid = [0, 1, 2, 3].map(k => {
  const gy = T + (H - T - B) * k / 3;
  return '<line x1="' + L + '" y1="' + gy + '" x2="' + (W - R) + '" y2="' + gy + '" stroke="var(--line)" stroke-dasharray="2 5"/>';
}).join('');
const dots = rows.map((r, i) => '<circle cx="' + x(i) + '" cy="' + y(r.kg) + '" r="' + (i === rows.length - 1 ? 4.5 : 3) + '" fill="var(--card)" stroke="var(--green)" stroke-width="2"/>').join('');
const labels = rows.map((r, i) => i % Math.ceil(rows.length / 4) ? '' : '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle" fill="var(--mut)" font-size="10">' + r.date.slice(5) + '</text>').join('');
const last = rows[rows.length - 1], delta = last.kg - rows[0].kg;
const fmt = n => (Math.round(n * 10) / 10).toFixed(1);
const trend = delta > 0 ? '↑ +' + fmt(delta) + ' kg' : delta < 0 ? '↓ ' + fmt(Math.abs(delta)) + ' kg' : '与首次持平';
const tone = delta > 0 ? 'var(--amber)' : 'var(--green)';

return '<style>' +
  '.wv-top{display:flex;align-items:baseline;gap:9px;margin:0 0 2px}.wv-top b{font-size:27px;font-weight:600;letter-spacing:-.02em}.wv-top small{color:var(--mut)}.wv-top span{margin-left:auto;font-size:12px}' +
  '</style>' +
  '<div class="wv"><div class="wv-top"><b>' + fmt(last.kg) + '</b><small>kg</small><span style="color:' + tone + '">' + trend + '，共 ' + rows.length + ' 次记录</span></div>' +
  '<svg viewBox="0 0 ' + W + ' ' + H + '" style="display:block;width:100%;height:auto" role="img" aria-label="体重变化折线图">' + grid +
  '<polygon points="' + L + ',' + (H - B) + ' ' + pts + ' ' + (W - R) + ',' + (H - B) + '" fill="var(--wash)"/>' +
  '<polyline points="' + pts + '" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
  dots + labels + '</svg></div>';`;

const starter = () => ({ data: STARTER_DATA, code: STARTER_CODE });

// Data and code never touch the page: they run inside a sandboxed frame with
// its own document, so neither can style or script the editor. The frame
// reports its height back, and the editor only posts values to it.
const FRAME = `<!doctype html><html><head><meta charset="utf-8"><style>
:root{color-scheme:light dark;--ink:light-dark(#252b27,#e8ebe4);--mut:light-dark(#77807a,#9aa39b);--faint:light-dark(#a3aaa3,#6e766f);--line:light-dark(#e9e7dd,#343938);--line2:light-dark(#f0efe7,#2e3332);--green:light-dark(#2f5d50,#8fc0ac);--deep:light-dark(#21443a,#a8d3bf);--wash:light-dark(#e7efe9,#33403b);--card:light-dark(#ffffff,#2d3231);--amber:light-dark(#b5742e,#d8a45d);--red:light-dark(#b25648,#d98a7e)}
*{box-sizing:border-box}html,body{margin:0;background:transparent}body{padding:10px 14px;font:13px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--ink);background:transparent;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;font-size:12.5px;font-variant-numeric:tabular-nums}th,td{padding:6px 9px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--mut);font-weight:600}a{color:var(--green)}
.jv-error{margin:2px 0;padding:10px 12px;border:1px solid color-mix(in srgb,var(--red) 32%,transparent);border-radius:8px;background:color-mix(in srgb,var(--red) 7%,transparent);color:var(--red);font-size:12.5px;white-space:pre-wrap}
</style></head><body><div id="root"></div><script>
(function(){
  var root=document.getElementById('root');
  function height(){
    var h=Math.ceil(document.documentElement.scrollHeight);
    parent.postMessage({type:'jot-view-height',height:h},'*');
  }
  function error(message){
    root.textContent='';
    var box=document.createElement('div');
    box.className='jv-error';
    box.textContent='视图未能绘制：'+message;
    root.appendChild(box);
  }
  var cleanup=null;
  function stop(){
    if(typeof cleanup==='function'){try{cleanup()}catch(e){}}
    cleanup=null;
  }
  window.addEventListener('message',function(event){
    var message=event.data;
    if(!message||message.type!=='jot-view-render')return;
    try{
      var data=JSON.parse(message.data||'null');
      var result=(new Function('data',message.code||''))(data);
      stop();
      root.textContent='';
      if(typeof result==='function'){
        var done=result(root,data);
        cleanup=typeof done==='function'?done:null;
      }else if(result&&typeof result==='object'&&typeof result.html==='string'){
        root.innerHTML=result.html;
        if(typeof result.mount==='function'){
          var mounted=result.mount(root,data);
          cleanup=typeof mounted==='function'?mounted:null;
        }
      }else if(result!=null){
        root.innerHTML=String(result);
      }else{
        throw new Error('代码需要 return 一段 HTML 或渲染函数');
      }
    }catch(e){stop();error(e&&e.message?e.message:String(e))}
    requestAnimationFrame(height);
  });
  if(window.ResizeObserver)new ResizeObserver(height).observe(document.body);
  window.addEventListener('resize',height);
  parent.postMessage({type:'jot-view-ready'},'*');
})();
</script></body></html>`;

function makeNode(view) {
  return view.state.schema.nodes.custom_view.create(starter());
}

export function insertCustomView(view) {
  const { selection } = view.state;
  if (!selection.empty || selection.$from.parent.type !== view.state.schema.nodes.paragraph) return false;
  return insertCustomViewAt(view, selection.$from.before());
}

export function insertCustomViewAt(view, pos) {
  const { doc, schema } = view.state;
  const paragraph = doc.nodeAt(pos);
  if (!paragraph || paragraph.type.name !== 'paragraph') return false;
  const node = makeNode(view);
  const tr = view.state.tr.replaceWith(pos, pos + paragraph.nodeSize, [
    node,
    schema.nodes.paragraph.create(),
  ]);
  tr.setSelection(TextSelection.create(tr.doc, pos + node.nodeSize + 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

function action(label, hint, onOpen) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.title = hint;
  button.onmousedown = (event) => event.preventDefault();
  button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); onOpen(); };
  return button;
}

export function customViewNodeView(node, view, getPos) {
  const dom = document.createElement('div');
  dom.className = 'jot-view';
  dom.contentEditable = 'false';

  const head = document.createElement('div');
  head.className = 'jot-view-head';
  const label = document.createElement('span');
  label.className = 'jot-view-name';
  label.textContent = node.attrs.name || '自定义视图';
  const actions = document.createElement('div');
  actions.className = 'jot-view-actions';
  const frame = document.createElement('iframe');
  const status = document.createElement('div');
  status.className = 'jot-view-status';
  status.hidden = true;

  let ready = false;
  let openDialog = null;

  function render() {
    const code = node.attrs.code.trim();
    status.hidden = Boolean(code);
    frame.hidden = !code;
    if (!code || !ready) return;
    frame.contentWindow?.postMessage({
      type: 'jot-view-render',
      data: node.attrs.data,
      code: node.attrs.code,
    }, '*');
  }

  function openEditor(focus) {
    if (!view.editable || view.isDestroyed) return;
    const pos = getPos();
    const current = typeof pos === 'number' ? view.state.doc.nodeAt(pos) : null;
    if (!current || current.type !== node.type) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'jot-view-dialog';
    dialog.setAttribute('aria-labelledby', 'jot-view-heading');
    dialog.innerHTML = `<header><small>自定义视图</small><h2 id="jot-view-heading">编辑视图</h2><p>数据供代码使用，代码返回 HTML。保存后立即重绘。</p></header>
      <div class="jot-view-field"><label for="jot-view-name">名称 <span>可选</span></label><input id="jot-view-name" maxlength="32" spellcheck="false" autocomplete="off" placeholder="自定义视图" aria-describedby="jot-view-name-hint"><p class="jot-view-hint" id="jot-view-name-hint">显示在区块左上角；留空时用「自定义视图」。</p></div>
      <div class="jot-view-field"><label for="jot-view-data">数据源 <span>JSON</span></label><textarea id="jot-view-data" spellcheck="false" autocapitalize="off" autocomplete="off" aria-describedby="jot-view-data-hint"></textarea><p class="jot-view-hint" id="jot-view-data-hint">只改这里也能更新视图，例如记录一次新体重。</p></div>
      <div class="jot-view-field"><label for="jot-view-code">绘制代码 <span>JavaScript</span></label><textarea id="jot-view-code" spellcheck="false" autocapitalize="off" autocomplete="off" aria-describedby="jot-view-code-hint"></textarea><p class="jot-view-hint" id="jot-view-code-hint"><code>data</code> 是解析后的数据；返回 HTML，或返回 <code>(root, data) =&gt; {…}</code> 自己渲染并绑定交互。可用 <code>--green</code>、<code>--ink</code>、<code>--mut</code>、<code>--line</code>、<code>--wash</code>、<code>--card</code> 配色变量。</p></div>
      <footer><span role="status" aria-live="polite"></span><button type="button" data-cancel>取消</button><button type="button" data-save>保存修改</button></footer>`;

    const nameField = dialog.querySelector('#jot-view-name');
    const dataField = dialog.querySelector('#jot-view-data');
    const codeField = dialog.querySelector('#jot-view-code');
    const message = dialog.querySelector('[role=status]');
    const save = dialog.querySelector('[data-save]');
    nameField.value = current.attrs.name;
    dataField.value = current.attrs.data;
    codeField.value = current.attrs.code;
    const clear = () => { message.textContent = ''; };
    nameField.oninput = clear;
    dataField.oninput = clear;
    codeField.oninput = clear;

    function submit() {
      let data = dataField.value.trim();
      if (!data) data = 'null';
      try { JSON.parse(data); } catch (error) {
        message.textContent = `数据不是有效 JSON：${error.message}`;
        dataField.focus();
        return;
      }
      try { new Function('data', codeField.value); } catch (error) {
        message.textContent = `代码有语法错误：${error.message}`;
        codeField.focus();
        return;
      }
      const at = getPos();
      const latest = typeof at === 'number' ? view.state.doc.nodeAt(at) : null;
      if (!view.editable || view.isDestroyed || !latest || latest.type !== node.type) {
        message.textContent = '视图已不在可编辑状态，未能保存。';
        return;
      }
      view.dispatch(view.state.tr.setNodeMarkup(at, undefined, {
        ...latest.attrs,
        data: dataField.value.trim(),
        code: codeField.value,
        name: nameField.value.trim(),
      }));
      dialog.close();
    }

    save.onclick = submit;
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.onkeydown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    };
    dialog.onclose = () => { dialog.remove(); openDialog = null; };
    document.body.append(dialog);
    openDialog = dialog;
    dialog.showModal();
    const field = focus === 'code' ? codeField : dataField;
    field.focus();
    const caret = focus === 'code' ? 0 : field.value.length;
    field.setSelectionRange(caret, caret);
  }

  const sourceButton = action('源码', '编辑名称、数据源和绘制代码', () => openEditor());
  sourceButton.classList.add('jot-view-edit');
  const fullscreenButton = document.createElement('button');
  fullscreenButton.type = 'button';
  fullscreenButton.className = 'jot-view-fullscreen';
  fullscreenButton.textContent = '全屏';
  actions.append(sourceButton, fullscreenButton);
  head.append(label, actions);
  const fullscreen = setupFullscreenButton(dom, fullscreenButton);

  frame.className = 'jot-view-frame';
  // 同一源：视图里才能直接用 Jot 的登录态加载 /api/assets 图片。仅个人部署使用。
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  // Open only a user-clicked, authenticated PDF asset outside the sandbox.
  frame.addEventListener('load', () => frame.contentDocument?.addEventListener('click', event => {
    const path = event.target.closest?.('a')?.getAttribute('href');
    if (!event.isTrusted || !/^\/api\/assets\/[a-f0-9-]{36}\.pdf$/.test(path || '')) return;
    event.preventDefault();
    event.stopPropagation();
    window.open(path, '_blank', 'noopener,noreferrer');
  }, true));
  frame.setAttribute('title', '自定义视图');
  status.textContent = '还没有绘制代码。';
  dom.append(head, frame, status);

  const onMessage = (event) => {
    if (event.source !== frame.contentWindow) return;
    if (event.data?.type === 'jot-view-ready') {
      ready = true;
      render();
      return;
    }
    if (event.data?.type === 'jot-view-height') {
      const height = Math.max(64, Math.min(1600, Math.round(Number(event.data.height) || 64)));
      if (frame.style.height !== `${height}px`) frame.style.height = `${height}px`;
    }
  };
  window.addEventListener('message', onMessage);
  frame.srcdoc = FRAME;
  render();

  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      const changed = next.attrs.data !== node.attrs.data || next.attrs.code !== node.attrs.code;
      node = next;
      label.textContent = node.attrs.name || '自定义视图';
      if (changed) render();
      return true;
    },
    stopEvent(event) {
      return Boolean(event.target.closest?.('button'));
    },
    ignoreMutation: () => true,
    destroy() {
      window.removeEventListener('message', onMessage);
      fullscreen.destroy();
      openDialog?.close();
      frame.srcdoc = '';
    },
  };
}
