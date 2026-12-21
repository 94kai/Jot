import { $nodeSchema, $remark } from '@milkdown/kit/utils';
import { TextSelection } from '@milkdown/kit/prose/state';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { asset } from './storage.js';
import { editorContext } from './editor-context.js';
import { setupFullscreenButton } from './fullscreen.js';

marked.setOptions({ gfm: true, breaks: true });

// A mind map is stored as a fenced code block whose body is a plain outline:
//
// ```mindmap
// 中心主题
// - 分支一
//   - 子分支
// - 分支二
// ```
//
// The first non-empty line is the root. Every following line attaches to the
// nearest shallower line, using leading spaces or tabs as the depth. Lines
// starting with `>` are Markdown detail for the nearest node above them.

const SOURCE_LANG = 'mindmap';
const STARTER_SOURCE = `我的思维导图
- 主题一
  > 这里是主题一的详情，支持 **Markdown**。
  - 要点
- 主题二`;

function walk(node, visit) {
  if (!Array.isArray(node.children)) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    const replacement = visit(child);
    if (replacement) { node.children[i] = replacement; continue; }
    walk(child, visit);
  }
}

const remarkMindmap = $remark('jot-mindmap', () => () => (tree) => {
  walk(tree, (node) => {
    if (node.type !== 'code' || String(node.lang ?? '').trim().toLowerCase() !== SOURCE_LANG) return;
    return { type: 'mindmap', value: String(node.value ?? '') };
  });
});

const mindmapSchema = $nodeSchema('mindmap', () => ({
  group: 'block',
  atom: true,
  selectable: true,
  defining: true,
  isolating: true,
  attrs: {
    source: { default: '', validate: 'string' },
  },
  parseDOM: [{
    tag: 'div[data-jot-mindmap]',
    getAttrs: (dom) => ({ source: dom.getAttribute('data-jot-mindmap') || '' }),
  }],
  toDOM: (node) => ['div', { 'data-jot-mindmap': node.attrs.source }],
  parseMarkdown: {
    match: (node) => node.type === 'mindmap',
    runner: (state, node, type) => {
      state.addNode(type, { source: node.value ?? '' });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'mindmap',
    runner: (state, node) => {
      state.addNode('code', undefined, node.attrs.source, { lang: SOURCE_LANG });
    },
  },
}));

export const mindmap = [remarkMindmap, mindmapSchema];

export function parseMindmap(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  let root = null;
  const stack = [];
  let detailTarget = null;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const indent = raw.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length;
    const trimmed = raw.trim();
    if (trimmed.startsWith('>')) {
      if (!root) continue;
      if (!detailTarget) {
        detailTarget = stack[stack.length - 1].node;
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].indent <= indent) { detailTarget = stack[i].node; break; }
        }
      }
      const text = trimmed.replace(/^>\s?/, '');
      detailTarget.detail = detailTarget.detail ? `${detailTarget.detail}\n${text}` : text;
      continue;
    }
    detailTarget = null;
    const body = raw.replace(/^[ \t]+/, '');
    const marker = /^(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+)(.*)$/.exec(body);
    const text = (marker ? marker[1] : body).trim();
    if (!text && !marker) continue;
    const node = { text, detail: '', children: [] };
    if (!root) {
      root = node;
      stack.push({ indent, node });
      continue;
    }
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });
  }
  if (!root) return null;
  const assign = (node, id, depth, tone) => {
    node.id = id;
    node.depth = depth;
    node.tone = tone;
    node.detail = node.detail.replace(/^\n+|\n+$/g, '');
    node.children.forEach((child, i) => assign(child, `${id}.${i}`, depth + 1, depth === 0 ? i : tone));
  };
  assign(root, '0', 0, -1);
  return root;
}

export function serializeMindmap(root) {
  const rootText = String(root.text ?? '').trim() ? root.text : (root.children.length ? '未命名' : '');
  const lines = [rootText];
  const appendDetail = (detail, level) => {
    if (!detail) return;
    const indent = '  '.repeat(level);
    for (const line of detail.split('\n')) lines.push(`${indent}>${line ? ' ' + line : ''}`);
  };
  appendDetail(root.detail, 0);
  const walk = (node, level) => {
    for (const child of node.children) {
      const indent = '  '.repeat(level);
      lines.push(`${indent}- ${child.text}`);
      appendDetail(child.detail, level + 1);
      walk(child, level + 1);
    }
  };
  walk(root, 0);
  return lines.join('\n');
}

function plainPreview(text) {
  for (const raw of String(text ?? '').split('\n')) {
    let line = raw.trim();
    if (!line) continue;
    if (/^```/.test(line)) continue;
    if (/^\|?\s*:?-{3,}/.test(line)) continue;
    if (/^\|.*\|$/.test(line)) line = line.slice(1, -1).split('|').map((cell) => cell.trim()).filter(Boolean).join(' / ');
    line = line.replace(/^>\s?/, '');
    line = line.replace(/^#{1,6}\s+/, '');
    line = line.replace(/^(?:[-*+]|\d+[.)])\s+/, '');
    line = line.replace(/^\[[ xX]\]\s+/, '');
    line = line.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => alt || '图片');
    line = line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    line = line.replace(/`([^`]*)`/g, '$1');
    line = line.replace(/(\*\*|__)(.*?)\1/g, '$2');
    line = line.replace(/(\*|_)(.*?)\1/g, '$2');
    line = line.replace(/<[^>]+>/g, '');
    line = line.replace(/\s+/g, ' ').trim();
    if (line) return line;
  }
  return '';
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT = '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif';
const GAP_X = 48;
const BALANCED_GAP_X = 36;
const GAP_Y = 14;
const PAD = 20;
const MAP_TOP_MARGIN = 44;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;

function hashText(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash).toString(36);
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

let measureCtx = null;
function measure(text, font) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 8;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function wrapText(text, font, maxWidth, maxLines) {
  const tokens = String(text).match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+|\s+/g) || [];
  const lines = [];
  let line = '';
  let truncated = false;
  const flush = () => { lines.push(line.trim()); line = ''; };
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (!line && !token.trim()) { i++; continue; }
    if (measure(line + token, font) <= maxWidth) { line += token; i++; continue; }
    if (line) {
      if (lines.length + 1 >= maxLines) { truncated = true; break; }
      flush();
      continue;
    }
    if (token.length > 1) {
      let j = 0;
      for (; j < token.length; j++) {
        if (line && measure(line + token[j], font) > maxWidth) {
          if (lines.length + 1 >= maxLines) { truncated = true; break; }
          flush();
        }
        line += token[j];
      }
      if (truncated) break;
      i++;
      continue;
    }
    line = token;
    i++;
  }
  if (truncated) {
    let last = line.trim() || lines.pop() || '';
    while (last && measure(last + '…', font) > maxWidth) last = last.slice(0, -1);
    lines.push(last + '…');
  } else if (line.trim()) {
    if (lines.length < maxLines) lines.push(line.trim());
    else {
      let last = lines[lines.length - 1];
      while (last && measure(last + '…', font) > maxWidth) last = last.slice(0, -1);
      lines[lines.length - 1] = last + '…';
    }
  }
  return lines.length ? lines : [''];
}

function countHidden(node) {
  let count = 0;
  for (const child of node.children) count += 1 + countHidden(child);
  return count;
}

function measureNodes(root, collapsed, visit, inlineNote) {
  function size(node) {
    const isRoot = node.depth === 0;
    const font = isRoot ? `600 16px ${FONT}` : node.depth === 1 ? `500 14px ${FONT}` : node.depth === 2 ? `500 13px ${FONT}` : `400 13px ${FONT}`;
    const padX = isRoot ? 18 : node.depth === 1 ? 14 : 6;
    const padY = isRoot ? 11 : node.depth === 1 ? 8 : 4;
    const lineHeight = isRoot ? 22 : node.depth === 1 ? 20 : 19;
    const maxText = isRoot ? 200 : 170;
    const lines = wrapText(node.text, font, maxText, isRoot ? 3 : 2);
    const textWidth = Math.max(...lines.map((line) => measure(line, font)));
    const boxWidth = Math.max(isRoot ? 96 : node.depth === 1 ? 56 : 36, Math.ceil(textWidth + padX * 2));
    const boxHeight = Math.ceil(lines.length * lineHeight + padY * 2);
    const inline = inlineNote ? inlineNote(node, boxWidth) : null;
    const previewText = !inline && node.detail ? plainPreview(node.detail) : '';
    let preview = null;
    if (previewText) {
      const previewLine = wrapText(previewText, `400 12px ${FONT}`, isRoot ? 190 : 160, 1)[0];
      preview = { text: previewLine, width: measure(previewLine, `400 12px ${FONT}`) };
    }
    node.lines = lines;
    node.padX = padX;
    node.padY = padY;
    node.lineHeight = lineHeight;
    node.boxHeight = boxHeight;
    node.inlineNote = inline;
    node.preview = inline ? null : preview;
    if (inline) {
      node.width = Math.max(boxWidth, inline.width);
      node.height = boxHeight + inline.gap + inline.height;
    } else {
      node.width = Math.max(boxWidth, preview ? preview.width + 16 : 0);
      node.height = boxHeight + (preview ? 20 : 0);
    }
    node.visible = node.children.length && !collapsed.has(node.id) ? node.children : [];
    if (visit) visit(node);
    for (const child of node.visible) size(child);
  }
  size(root);
}

function measureSubtree(node) {
  let total = 0;
  for (const child of node.visible) total += measureSubtree(child);
  if (!node.visible.length) {
    node.subtreeH = node.height;
    return node.subtreeH;
  }
  total += GAP_Y * (node.visible.length - 1);
  const topExtent = Math.max(node.boxHeight / 2, total / 2);
  const bottomExtent = Math.max(node.height - node.boxHeight / 2, total / 2);
  node.subtreeH = topExtent + bottomExtent;
  return node.subtreeH;
}

function prepare(root, collapsed, inlineNote) {
  const colWidths = [];
  measureNodes(root, collapsed, (node) => {
    colWidths[node.depth] = Math.max(colWidths[node.depth] || 0, node.width);
  }, inlineNote);

  const colX = [];
  let x = PAD;
  for (let depth = 0; depth < colWidths.length; depth++) {
    colX[depth] = x;
    x += colWidths[depth] + GAP_X;
  }
  const width = x - GAP_X + PAD;
  measureSubtree(root);

  function place(node, top) {
    node.x = colX[node.depth];
    if (!node.visible.length) { node.y = top; return; }
    const childrenTotal = node.visible.reduce((sum, child) => sum + child.subtreeH, 0) + GAP_Y * (node.visible.length - 1);
    const titleCenter = top + Math.max(node.boxHeight / 2, childrenTotal / 2);
    node.y = titleCenter - node.boxHeight / 2;
    let y = titleCenter - childrenTotal / 2;
    for (const child of node.visible) {
      place(child, y);
      y += child.subtreeH + GAP_Y;
    }
  }
  place(root, PAD);
  return { width, height: root.subtreeH + PAD * 2 };
}

function prepareBalanced(root, collapsed, inlineNote) {
  measureNodes(root, collapsed, null, inlineNote);
  measureSubtree(root);
  const top = root.visible;
  const countLeaves = (node) => node.visible.length ? node.visible.reduce((sum, child) => sum + countLeaves(child), 0) : 1;
  const leaves = top.map(countLeaves);
  const totalLeaves = leaves.reduce((sum, value) => sum + value, 0);

  let split = 0;
  let bestDiff = Infinity;
  let bestDist = Infinity;
  let running = 0;
  for (let i = 0; i <= top.length; i++) {
    const diff = Math.abs(totalLeaves - running * 2);
    const dist = Math.abs(i - top.length / 2);
    if (diff < bestDiff || (diff === bestDiff && dist < bestDist) || (diff === bestDiff && dist === bestDist && i > split)) {
      bestDiff = diff;
      bestDist = dist;
      split = i;
    }
    if (i < top.length) running += leaves[i];
  }
  const right = top.slice(0, split);
  const left = top.slice(split);
  const markSide = (node, side) => {
    node.side = side;
    for (const child of node.visible) markSide(child, side);
  };
  right.forEach((child) => markSide(child, 'right'));
  left.forEach((child) => markSide(child, 'left'));
  root.side = null;

  const rightMax = [];
  const leftMax = [];
  const collectCols = (node) => {
    const cols = node.side === 'left' ? leftMax : rightMax;
    cols[node.depth] = Math.max(cols[node.depth] || 0, node.width);
    for (const child of node.visible) collectCols(child);
  };
  right.forEach(collectCols);
  left.forEach(collectCols);

  const rightX = [];
  let x = root.width / 2 + BALANCED_GAP_X;
  for (let depth = 1; depth < rightMax.length; depth++) {
    rightX[depth] = x;
    x += (rightMax[depth] || 0) + BALANCED_GAP_X;
  }
  const leftRight = [];
  let rightEdge = -root.width / 2 - BALANCED_GAP_X;
  for (let depth = 1; depth < leftMax.length; depth++) {
    leftRight[depth] = rightEdge;
    rightEdge -= (leftMax[depth] || 0) + BALANCED_GAP_X;
  }

  function placeSide(node, topY, side) {
    node.x = side === 'left' ? leftRight[node.depth] - node.width : rightX[node.depth];
    if (!node.visible.length) { node.y = topY; return; }
    const childrenTotal = node.visible.reduce((sum, child) => sum + child.subtreeH, 0) + GAP_Y * (node.visible.length - 1);
    const titleCenter = topY + Math.max(node.boxHeight / 2, childrenTotal / 2);
    node.y = titleCenter - node.boxHeight / 2;
    let y = titleCenter - childrenTotal / 2;
    for (const child of node.visible) {
      placeSide(child, y, side);
      y += child.subtreeH + GAP_Y;
    }
  }
  root.x = -root.width / 2;
  root.y = -root.boxHeight / 2;

  const rightTotal = right.reduce((sum, child) => sum + child.subtreeH, 0) + GAP_Y * Math.max(0, right.length - 1);
  const leftTotal = left.reduce((sum, child) => sum + child.subtreeH, 0) + GAP_Y * Math.max(0, left.length - 1);
  let y = -rightTotal / 2;
  for (const child of right) {
    placeSide(child, y, 'right');
    y += child.subtreeH + GAP_Y;
  }
  y = -leftTotal / 2;
  for (const child of left) {
    placeSide(child, y, 'left');
    y += child.subtreeH + GAP_Y;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  (function bounds(node) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
    for (const child of node.visible) bounds(child);
  })(root);
  const dx = PAD - minX;
  const dy = PAD - minY;
  (function shift(node) {
    node.x += dx;
    node.y += dy;
    for (const child of node.visible) shift(child);
  })(root);
  return { width: maxX - minX + PAD * 2, height: maxY - minY + PAD * 2 };
}

function findVisibleNode(node, id, collapsed, path = []) {
  const nextPath = [...path, node];
  if (node.id === id) return { node, path: nextPath };
  if (collapsed.has(node.id)) return null;
  for (const child of node.children) {
    const hit = findVisibleNode(child, id, collapsed, nextPath);
    if (hit) return hit;
  }
  return null;
}

function findNodePath(node, id, path = []) {
  const nextPath = [...path, node];
  if (node.id === id) return nextPath;
  for (const child of node.children) {
    const hit = findNodePath(child, id, nextPath);
    if (hit) return hit;
  }
  return null;
}

function rebaseDisplayRoot(root) {
  const assign = (node, depth, tone) => {
    node.depth = depth;
    node.tone = tone;
    node.children.forEach((child, i) => assign(child, depth + 1, depth === 0 ? i : tone));
  };
  assign(root, 0, -1);
  return root;
}

function elbowPath(x1, y1, x2, y2, dir) {
  if (Math.abs(y2 - y1) < 0.5) return `M${x1} ${y1} H${x2}`;
  const midX = x1 + (x2 - x1) * 0.5;
  const sign = Math.sign(y2 - y1);
  const r = Math.min(8, Math.abs(y2 - y1) / 2, Math.abs(midX - x1), Math.abs(x2 - midX));
  return `M${x1} ${y1} H${midX - dir * r} Q${midX} ${y1} ${midX} ${y1 + sign * r} V${y2 - sign * r} Q${midX} ${y2} ${midX + dir * r} ${y2} H${x2}`;
}

function renderTree(host, root, collapsed, layout, selectedId, onSelect, onToggle, inlineNote) {
  host.textContent = '';
  const { width, height } = layout === 'balanced' ? prepareBalanced(root, collapsed, inlineNote) : prepare(root, collapsed, inlineNote);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: 'mm-svg',
    role: 'group',
    'aria-label': `思维导图：${root.text}`,
  });
  const nodes = new Map();

  function drawLinks(node) {
    for (const child of node.visible) {
      const y1 = node.y + node.boxHeight / 2;
      const y2 = child.y + child.boxHeight / 2;
      if (layout === 'balanced' && child.side === 'left') {
        const x1 = node.x;
        const x2 = child.x + child.width;
        svg.append(svgEl('path', { d: elbowPath(x1, y1, x2, y2, -1), class: 'mm-link' }));
      } else {
        const x1 = node.x + node.width;
        const x2 = child.x;
        svg.append(svgEl('path', { d: elbowPath(x1, y1, x2, y2, 1), class: 'mm-link' }));
      }
      drawLinks(child);
    }
  }
  drawLinks(root);

  function drawChevron(node, g) {
    const side = layout === 'balanced' && node.side === 'left' ? 'left' : 'right';
    const cx = side === 'left' ? -10 : node.width + 10;
    const cy = node.boxHeight / 2;
    const selected = selectedId === node.id;
    const collapsedNode = !node.visible.length;
    const dir = side === 'left' ? -1 : 1;
    const button = svgEl('g', {
      class: `mm-chevron${selected ? ' is-selected' : ''}`,
      transform: `translate(${cx} ${cy})`,
    });
    button.setAttribute('tabindex', '0');
    button.setAttribute('role', 'button');
    button.setAttribute('aria-label', collapsedNode ? `展开「${node.text}」` : `收起「${node.text}」`);
    const title = svgEl('title');
    title.textContent = collapsedNode ? '展开' : '收起';
    button.append(title);
    button.append(svgEl('circle', { cx: 0, cy: 0, r: 9 }));
    const arrow = collapsedNode
      ? `M${-2 * dir} -4 L${3 * dir} 0 L${-2 * dir} 4`
      : `M${2 * dir} -4 L${-3 * dir} 0 L${2 * dir} 4`;
    button.append(svgEl('path', { d: arrow }));
    button.addEventListener('click', (event) => { event.stopPropagation(); onToggle(node.id); });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      onToggle(node.id);
    });
    g.append(button);
  }

  function drawNode(node) {
    const branch = node.children.length > 0;
    const selected = selectedId === node.id;
    const g = svgEl('g', {
      transform: `translate(${node.x} ${node.y})`,
      class: `mm-node mm-depth-${Math.min(node.depth, 3)}${branch ? ' mm-branch' : ''}${selected ? ' is-selected' : ''}`,
    });
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    g.setAttribute('aria-label', `${node.text}${node.detail ? '，有详情' : ''}，点击选中`);
    const title = svgEl('title');
    title.textContent = node.text || '未命名';
    g.append(title);
    g.addEventListener('click', (event) => { event.stopPropagation(); onSelect(node.id); });
    g.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      onSelect(node.id);
    });
    if (selected) {
      g.append(svgEl('rect', {
        class: 'mm-select-ring',
        x: -2,
        y: -2,
        width: node.width + 4,
        height: node.boxHeight + 4,
        rx: node.depth === 0 ? 14 : node.depth === 1 ? 11 : 8,
      }));
    }
    g.append(svgEl('rect', {
      class: 'mm-box',
      width: node.width,
      height: node.boxHeight,
      rx: node.depth === 0 ? 12 : node.depth === 1 ? 9 : 7,
    }));
    const textX = node.width / 2;
    const text = svgEl('text', {
      class: 'mm-label',
      x: textX,
      'text-anchor': 'middle',
    });
    node.lines.forEach((line, index) => {
      const span = svgEl('tspan', {
        x: textX,
        y: node.padY + node.lineHeight * index + node.lineHeight / 2,
      });
      span.textContent = line;
      text.append(span);
    });
    g.append(text);
    if (node.preview) {
      g.append(svgEl('line', {
        class: 'mm-preview-bar',
        x1: 2,
        y1: node.boxHeight + 4,
        x2: 2,
        y2: node.boxHeight + 18,
      }));
      const preview = svgEl('text', {
        class: 'mm-preview',
        x: 10,
        y: node.boxHeight + 11,
        'text-anchor': 'start',
      });
      preview.textContent = node.preview.text;
      g.append(preview);
    }
    if (node.inlineNote) {
      const wrap = svgEl('foreignObject', {
        class: 'mm-inline-note-wrap',
        x: 0,
        y: node.boxHeight + node.inlineNote.gap,
        width: node.inlineNote.width,
        height: node.inlineNote.height,
      });
      const note = document.createElement('div');
      note.className = 'mm-inline-note';
      note.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      note.innerHTML = node.inlineNote.html;
      note.addEventListener('click', (event) => event.stopPropagation());
      wrap.append(note);
      g.append(wrap);
    }
    if (branch && (selected || !node.visible.length)) drawChevron(node, g);
    svg.append(g);
    nodes.set(node.id, node);
    for (const child of node.visible) drawNode(child);
  }
  drawNode(root);
  host.append(svg);
  return { width, height, svg, nodes };
}

export function insertMindmap(view) {
  const { selection } = view.state;
  if (!selection.empty || selection.$from.parent.type !== view.state.schema.nodes.paragraph) return false;
  return insertMindmapAt(view, selection.$from.before());
}

export function insertMindmapAt(view, pos) {
  const { doc, schema } = view.state;
  const paragraph = doc.nodeAt(pos);
  if (!paragraph || paragraph.type.name !== 'paragraph') return false;
  const node = schema.nodes.mindmap.create({ source: STARTER_SOURCE });
  const tr = view.state.tr.replaceWith(pos, pos + paragraph.nodeSize, [node, schema.nodes.paragraph.create()]);
  tr.setSelection(TextSelection.create(tr.doc, pos + node.nodeSize + 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

function action(label, hint, onOpen, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.title = hint;
  button.onmousedown = (event) => event.preventDefault();
  button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); onOpen(); };
  return button;
}

let activeMindmapDetailClose = null;

function textToolButton(label, hint, onOpen) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.title = hint;
  button.onmousedown = (event) => event.preventDefault();
  button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); onOpen(); };
  return button;
}

export function mindmapNodeView(node, view, getPos) {
  const dom = document.createElement('div');
  dom.className = 'jot-mindmap';
  dom.contentEditable = 'false';

  const head = document.createElement('div');
  head.className = 'jot-mindmap-head';
  const label = document.createElement('span');
  label.className = 'jot-view-name';
  label.textContent = '思维笔记';
  const actions = document.createElement('div');
  actions.className = 'jot-mindmap-actions';

  const breadcrumb = document.createElement('div');
  breadcrumb.className = 'jot-mindmap-breadcrumb';
  breadcrumb.hidden = true;

  const canvas = document.createElement('div');
  canvas.className = 'jot-mindmap-canvas';
  const canvasInner = document.createElement('div');
  canvasInner.className = 'jot-mindmap-canvas-inner';
  canvas.append(canvasInner);

  const status = document.createElement('div');
  status.className = 'jot-view-status';
  status.hidden = true;

  const detail = document.createElement('div');
  detail.className = 'jot-mindmap-detail';
  detail.hidden = true;
  const detailHead = document.createElement('div');
  detailHead.className = 'jot-mindmap-detail-head';
  const detailLabel = document.createElement('span');
  detailLabel.className = 'jot-mindmap-detail-label';
  detailLabel.textContent = '详情';
  const detailTitle = document.createElement('span');
  detailTitle.className = 'jot-mindmap-detail-title';
  const detailClose = document.createElement('button');
  detailClose.type = 'button';
  detailClose.className = 'jot-mindmap-detail-close';
  detailClose.setAttribute('aria-label', '关闭详情');
  detailClose.title = '关闭详情';
  detailClose.textContent = '×';
  detailHead.append(detailLabel, detailTitle, detailClose);
  const detailBody = document.createElement('div');
  detailBody.className = 'jot-mindmap-detail-body';
  detail.append(detailHead, detailBody);

  const floatBar = document.createElement('div');
  floatBar.className = 'jot-mindmap-float';
  floatBar.hidden = true;
  const floatEnter = document.createElement('button');
  floatEnter.type = 'button';
  floatEnter.textContent = '进入当前节点';
  floatBar.append(floatEnter);

  const textPanel = document.createElement('div');
  textPanel.className = 'jot-mindmap-text';
  textPanel.hidden = true;
  const textBody = document.createElement('div');
  textBody.className = 'jot-mindmap-text-body';
  const textToolbar = document.createElement('div');
  textToolbar.className = 'jot-mindmap-text-toolbar';
  const outdentButton = textToolButton('减少缩进', 'Shift+Tab', () => outdentNode(currentTextTarget()));
  const indentButton = textToolButton('增加缩进', 'Tab', () => indentNode(currentTextTarget()));
  const noteButton = textToolButton('备注', '为当前节点添加或编辑引用备注', () => toggleActiveNote());
  textToolbar.append(outdentButton, indentButton, noteButton);
  textPanel.append(textBody, textToolbar);

  const collapsed = new Set();
  let natural = null;
  let openDialog = null;
  let expandedNoteId = null;
  let inlineNoteCache = new Map();
  let inlineNotePending = new Map();
  let inlineNoteUrls = [];
  let detailEpoch = 0;
  let detailUrls = [];
  let zoomMode = 'fit';
  let zoomValue = 1;
  let zoomSaveTimer = 0;
  let pinch = null;
  let layout = 'tree';
  let mode = 'map';
  let storageKey = '';
  let lastDispatchedSource = null;
  let selectedId = null;
  let focusId = null;
  let currentTree = null;
  let currentDisplayRoot = null;
  let currentNodeMap = new Map();
  let currentScale = 1;
  let textTree = null;
  let textSource = '';
  let activeTextNode = null;
  let textPreviewEpoch = 0;
  let textPreviewUrls = [];
  let textNodeEls = new Map();

  function computeStorageKey() {
    const itemId = editorContext.itemId;
    if (!itemId) return '';
    const tree = parseMindmap(node.attrs.source);
    if (!tree) return '';
    let index = 0;
    try {
      const pos = getPos();
      if (typeof pos === 'number') {
        view.state.doc.descendants((child, childPos) => {
          if (child.type.name === 'mindmap' && childPos < pos) index++;
          return true;
        });
      }
    } catch {}
    return `jot.mindmap.v1.${itemId}.${index}.${hashText(tree.text)}`;
  }

  function saveState() {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        collapsed: [...collapsed],
        layout,
        zoomMode,
        zoomValue,
        mode,
      }));
    } catch {}
  }

  function loadState() {
    storageKey = computeStorageKey();
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.collapsed)) {
        const ids = new Set();
        const tree = parseMindmap(node.attrs.source);
        if (tree) (function collect(item) {
          ids.add(item.id);
          item.children.forEach(collect);
        })(tree);
        for (const id of saved.collapsed) if (typeof id === 'string' && ids.has(id)) collapsed.add(id);
      }
      if (saved.layout === 'tree' || saved.layout === 'balanced') layout = saved.layout;
      if (saved.zoomMode === 'fit' || saved.zoomMode === 'manual') zoomMode = saved.zoomMode;
      if (Number.isFinite(saved.zoomValue)) zoomValue = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, saved.zoomValue));
      if (saved.mode === 'map' || saved.mode === 'text') mode = saved.mode;
    } catch {}
  }

  loadState();

  function clearDetailUrls() {
    detailEpoch++;
    for (const url of detailUrls) URL.revokeObjectURL(url);
    detailUrls = [];
  }

  function setArticleDetail(open) {
    const article = dom.closest?.('article');
    if (article) article.classList.toggle('mindmap-detail-open', open);
  }

  function syncDetailLayout() {
    dom.classList.toggle('has-side-detail', !detail.hidden && dom.clientWidth >= 720);
  }

  function closeDetail() {
    if (activeMindmapDetailClose === closeDetail) activeMindmapDetailClose = null;
    if (expandedNoteId === null) return;
    expandedNoteId = null;
    render();
  }

  function showDetail(hit) {
    clearDetailUrls();
    if (!hit) {
      detail.hidden = true;
      detailBody.textContent = '';
      setArticleDetail(false);
      dom.classList.remove('has-side-detail');
      if (activeMindmapDetailClose === closeDetail) activeMindmapDetailClose = null;
      return;
    }
    detail.hidden = false;
    setArticleDetail(true);
    syncDetailLayout();
    const path = hit.path.map((item) => item.text).join(' › ');
    detailTitle.textContent = path;
    detailTitle.title = path;
    const epoch = detailEpoch;
    detailBody.innerHTML = DOMPurify.sanitize(marked.parse(hit.node.detail));
    for (const link of detailBody.querySelectorAll('a')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    for (const img of detailBody.querySelectorAll('img[src^="assets/"]')) {
      const key = img.getAttribute('src');
      asset(key).then((file) => {
        if (!file || epoch !== detailEpoch || !img.isConnected) return;
        const url = URL.createObjectURL(file);
        detailUrls.push(url);
        img.src = url;
      }).catch(() => {});
    }
  }

  function revealDetail() {
    if (mode !== 'map' || !expandedNoteId || detail.hidden) return;
    requestAnimationFrame(() => {
      detail.scrollIntoView({
        block: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    });
  }

  detailClose.onclick = () => closeDetail();

  function fitScale() {
    const style = getComputedStyle(canvas);
    const available = canvas.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (!(available > 0)) return 1;
    return natural.width > available ? Math.max(MIN_ZOOM, available / natural.width) : 1;
  }

  function applyZoom() {
    syncDetailLayout();
    if (!natural) return;
    const svg = canvasInner.querySelector('svg');
    if (!svg) return;
    const scale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomMode === 'fit' ? fitScale() : zoomValue));
    if (zoomMode === 'fit') zoomValue = scale;
    const w = Math.round(natural.width * scale);
    const h = Math.round(natural.height * scale);
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
    canvasInner.style.width = `${w}px`;
    canvasInner.style.height = `${h + MAP_TOP_MARGIN}px`;
    currentScale = scale;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    updateFloatingToolbar();
  }

  function setZoom(next, persist = true) {
    zoomMode = 'manual';
    zoomValue = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
    if (persist) saveState();
    applyZoom();
  }

  function persistZoomSoon() {
    clearTimeout(zoomSaveTimer);
    zoomSaveTimer = setTimeout(() => { zoomSaveTimer = 0; saveState(); }, 200);
  }

  function zoomAt(next, clientX, clientY, persist) {
    const innerRect = canvasInner.getBoundingClientRect();
    const sx = (clientX - innerRect.left) / currentScale;
    const sy = (clientY - innerRect.top - MAP_TOP_MARGIN) / currentScale;
    setZoom(next, persist);
    const after = canvasInner.getBoundingClientRect();
    const pointX = after.left + sx * currentScale;
    const pointY = after.top + MAP_TOP_MARGIN + sy * currentScale;
    canvas.scrollLeft += pointX - clientX;
    canvas.scrollTop += pointY - clientY;
  }

  function updateFloatingToolbar() {
    if (mode !== 'map' || !selectedId || !currentNodeMap.has(selectedId)) {
      floatBar.hidden = true;
      return;
    }
    const target = currentNodeMap.get(selectedId);
    const isDisplayRoot = currentDisplayRoot && target.id === currentDisplayRoot.id;
    if (isDisplayRoot) {
      floatBar.hidden = true;
      return;
    }
    floatBar.hidden = false;
    const barWidth = floatBar.offsetWidth || 120;
    const barHeight = floatBar.offsetHeight || 30;
    const innerWidth = canvasInner.clientWidth || natural?.width * currentScale || 0;
    const center = (target.x + target.width / 2) * currentScale;
    const left = innerWidth >= barWidth ? Math.max(barWidth / 2, Math.min(innerWidth - barWidth / 2, center)) : center;
    floatBar.style.left = `${left}px`;
    floatBar.style.top = `${Math.max(4, MAP_TOP_MARGIN + target.y * currentScale - barHeight - 8)}px`;
  }

  floatEnter.onmousedown = (event) => event.preventDefault();
  floatEnter.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    enterSelectedNode();
  };

  function toggleCollapse(id) {
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    saveState();
    render();
  }

  function selectNode(id) {
    const hit = currentTree ? findNodePath(currentTree, id) : null;
    const target = hit ? hit[hit.length - 1] : null;
    selectedId = id;
    expandedNoteId = target && target.detail ? id : null;
    render();
  }

  function clearSelection() {
    if (selectedId === null && expandedNoteId === null) return;
    selectedId = null;
    expandedNoteId = null;
    render();
  }

  function enterSelectedNode() {
    if (!selectedId) return;
    focusId = selectedId;
    collapsed.delete(focusId);
    selectedId = null;
    expandedNoteId = null;
    saveState();
    render();
  }

  function goToFocus(id) {
    focusId = id || null;
    selectedId = null;
    expandedNoteId = null;
    render();
  }

  function renderBreadcrumb(path) {
    if (mode !== 'map' || !path || path.length <= 1) {
      breadcrumb.hidden = true;
      breadcrumb.textContent = '';
      return;
    }
    breadcrumb.hidden = false;
    breadcrumb.textContent = '';
    path.forEach((item, index) => {
      if (index > 0) {
        const sep = document.createElement('span');
        sep.className = 'mm-crumb-sep';
        sep.textContent = '/';
        breadcrumb.append(sep);
      }
      if (index === path.length - 1) {
        const current = document.createElement('span');
        current.className = 'mm-crumb-current';
        current.textContent = item.text || '未命名';
        breadcrumb.append(current);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = item.text || '未命名';
        button.title = '返回上一层';
        button.onclick = () => goToFocus(index === 0 ? null : item.id);
        breadcrumb.append(button);
      }
    });
  }

  function syncHeader() {
    const textMode = mode === 'text';
    dom.classList.toggle('is-text-mode', textMode);
    layoutButton.hidden = textMode;
    zoomGroup.hidden = textMode || !natural;
    expandButton.hidden = textMode || collapsed.size === 0;
    sourceButton.hidden = textMode;
    modeButton.textContent = textMode ? '思维导图' : '文本模式';
    modeButton.title = modeButton.ariaLabel = textMode ? '切换为思维导图模式' : '切换为文本模式';
  }

  function setMode(next) {
    if (next === mode) return;
    if (mode === 'text' && textPanel.contains(document.activeElement)) document.activeElement.blur();
    if (mode === 'text' && textTree) (function clear(item) {
      delete item._noteOpen;
      item.children.forEach(clear);
    })(textTree);
    mode = next;
    selectedId = null;
    expandedNoteId = null;
    activeTextNode = null;
    saveState();
    render();
  }

  function clearInlineNoteUrls() {
    for (const url of inlineNoteUrls) URL.revokeObjectURL(url);
    inlineNoteUrls = [];
  }

  function inlineNoteFor(node, boxWidth) {
    if (mode !== 'map' || node.id !== expandedNoteId || !node.detail) return null;
    return measureInlineNote(node, boxWidth);
  }

  function measureInlineNote(node, boxWidth) {
    const width = Math.max(boxWidth, 240);
    const html = DOMPurify.sanitize(marked.parse(node.detail));
    const key = `${node.id}|${width}|${node.detail}`;
    if (inlineNoteCache.has(key)) return { html, width, height: inlineNoteCache.get(key), gap: 6 };
    let height = 24;
    if (inlineNotePending.has(key)) {
      height = inlineNotePending.get(key).height;
    } else {
      const host = document.createElement('div');
      host.className = 'mm-inline-note';
      host.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;width:${width}px;box-sizing:border-box`;
      host.innerHTML = html;
      document.body.append(host);
      height = Math.max(24, Math.ceil(host.getBoundingClientRect().height)) + 4;
      const imgs = [...host.querySelectorAll('img')];
      if (!imgs.length) {
        host.remove();
        inlineNoteCache.set(key, height);
      } else {
        inlineNotePending.set(key, { height, host });
        const urls = [];
        let pending = imgs.length;
        const finish = () => {
          pending--;
          if (pending > 0) return;
          const finalHeight = Math.max(24, Math.ceil(host.getBoundingClientRect().height)) + 4;
          host.remove();
          for (const url of urls) URL.revokeObjectURL(url);
          inlineNotePending.delete(key);
          inlineNoteCache.set(key, finalHeight);
          if (finalHeight !== height && !view.isDestroyed && mode === 'map' && expandedNoteId === node.id) render();
        };
        for (const img of imgs) {
          const assetKey = img.getAttribute('src') || '';
          if (assetKey.startsWith('assets/')) {
            asset(assetKey).then((file) => {
              if (!file) { finish(); return; }
              const url = URL.createObjectURL(file);
              urls.push(url);
              img.onload = finish;
              img.onerror = finish;
              img.src = url;
            }).catch(finish);
          } else if (img.complete) {
            finish();
          } else {
            img.onload = finish;
            img.onerror = finish;
          }
        }
      }
    }
    return { html, width, height, gap: 6 };
  }

  function hydrateInlineNote() {
    for (const link of canvasInner.querySelectorAll('.mm-inline-note a')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    for (const img of canvasInner.querySelectorAll('.mm-inline-note img[src^="assets/"]')) {
      const key = img.getAttribute('src');
      asset(key).then((file) => {
        if (!file || !img.isConnected) return;
        const url = URL.createObjectURL(file);
        inlineNoteUrls.push(url);
        img.src = url;
      }).catch(() => {});
    }
  }

  function renderMap(tree) {
    textPanel.hidden = true;
    clearTextPreviewUrls();
    clearInlineNoteUrls();
    if (!tree) {
      canvasInner.textContent = '';
      canvas.hidden = true;
      status.hidden = false;
      status.textContent = '还没有大纲内容。点右上角「源码」写点什么吧。';
      natural = null;
      selectedId = null;
      expandedNoteId = null;
      currentTree = null;
      currentDisplayRoot = null;
      currentNodeMap = new Map();
      showDetail(null);
      renderBreadcrumb(null);
      floatBar.hidden = true;
      syncHeader();
      return;
    }
    status.hidden = true;
    canvas.hidden = false;
    currentTree = tree;
    let displayRoot = tree;
    let focusPath = null;
    if (focusId) {
      focusPath = findNodePath(tree, focusId);
      if (!focusPath) {
        focusId = null;
      } else {
        displayRoot = focusPath[focusPath.length - 1];
        rebaseDisplayRoot(displayRoot);
      }
    }
    currentDisplayRoot = displayRoot;
    if (!selectedId) expandedNoteId = null;
    if (expandedNoteId) {
      const hit = findVisibleNode(displayRoot, expandedNoteId, collapsed);
      if (!hit || !hit.node.detail) expandedNoteId = null;
    }
    const left = canvas.scrollLeft;
    const top = canvas.scrollTop;
    const result = renderTree(canvasInner, displayRoot, collapsed, layout, selectedId, selectNode, toggleCollapse, inlineNoteFor);
    natural = { width: result.width, height: result.height };
    currentNodeMap = result.nodes;
    if (selectedId && !result.nodes.has(selectedId)) {
      selectedId = null;
      expandedNoteId = null;
    }
    result.svg.addEventListener('click', () => clearSelection());
    canvasInner.append(floatBar);
    hydrateInlineNote();
    showDetail(null);
    renderBreadcrumb(focusPath);
    applyZoom();
    updateFloatingToolbar();
    canvas.scrollLeft = left;
    canvas.scrollTop = top;
    syncHeader();
  }

  function render() {
    if (mode === 'text') {
      renderTextMode();
      return;
    }
    renderMap(parseMindmap(node.attrs.source));
  }

  function createEmptyTextTree() {
    return { text: '', detail: '', children: [], id: '0', depth: 0, tone: -1 };
  }

  function reindexTextTree(root) {
    const wasCollapsed = new Set();
    (function collect(item) {
      if (collapsed.has(item.id)) wasCollapsed.add(item);
      item.children.forEach(collect);
    })(root);
    const assign = (item, id, depth) => {
      item.id = id;
      item.depth = depth;
      item.children.forEach((child, i) => assign(child, `${id}.${i}`, depth + 1));
    };
    assign(root, '0', 0);
    collapsed.clear();
    for (const item of wasCollapsed) collapsed.add(item.id);
  }

  function findParent(root, target) {
    function walk(item, parent, index) {
      if (item === target) return { parent, index };
      for (let i = 0; i < item.children.length; i++) {
        const hit = walk(item.children[i], item, i);
        if (hit) return hit;
      }
      return null;
    }
    return walk(root, null, -1);
  }

  function commitTextTree() {
    if (!textTree || view.isDestroyed || !view.editable) return;
    const nextSource = serializeMindmap(textTree);
    if (nextSource === textSource) return;
    textSource = nextSource;
    lastDispatchedSource = nextSource;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const current = view.state.doc.nodeAt(pos);
    if (!current || current.type !== node.type) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, source: nextSource }));
  }

  function indentNode(target) {
    if (!target || !textTree || target === textTree) return;
    const caret = textNodeEls.get(target.id)?.titleInput?.selectionStart ?? target.text.length;
    const info = findParent(textTree, target);
    if (!info || info.index <= 0) return;
    const prev = info.parent.children[info.index - 1];
    info.parent.children.splice(info.index, 1);
    prev.children.push(target);
    reindexTextTree(textTree);
    commitTextTree();
    renderTextMode({ focusNode: target, caret });
  }

  function outdentNode(target) {
    if (!target || !textTree || target === textTree) return;
    const caret = textNodeEls.get(target.id)?.titleInput?.selectionStart ?? target.text.length;
    const info = findParent(textTree, target);
    if (!info || !info.parent || info.parent === textTree) return;
    const parentInfo = findParent(textTree, info.parent);
    if (!parentInfo || !parentInfo.parent) return;
    info.parent.children.splice(info.index, 1);
    parentInfo.parent.children.splice(parentInfo.index + 1, 0, target);
    reindexTextTree(textTree);
    commitTextTree();
    renderTextMode({ focusNode: target, caret });
  }

  function updateTextToolbar() {
    const target = currentTextTarget();
    const indentInfo = target && textTree && target !== textTree ? findParent(textTree, target) : null;
    indentButton.disabled = !view.editable || !indentInfo || indentInfo.index <= 0;
    outdentButton.disabled = !view.editable || !indentInfo || !indentInfo.parent || indentInfo.parent === textTree;
    noteButton.disabled = !view.editable || !target;
  }

  function resizeTextarea(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }

  function clearTextPreviewUrls() {
    textPreviewEpoch++;
    for (const url of textPreviewUrls) URL.revokeObjectURL(url);
    textPreviewUrls = [];
  }

  function renderMarkdownPreview(container, text) {
    container.innerHTML = DOMPurify.sanitize(marked.parse(String(text || '')));
    for (const link of container.querySelectorAll('a')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    const epoch = textPreviewEpoch;
    for (const img of container.querySelectorAll('img[src^="assets/"]')) {
      const key = img.getAttribute('src');
      asset(key).then((file) => {
        if (!file || epoch !== textPreviewEpoch || !img.isConnected) return;
        const url = URL.createObjectURL(file);
        textPreviewUrls.push(url);
        img.src = url;
      }).catch(() => {});
    }
  }

  function currentTextTarget() {
    if (!activeTextNode || !textTree) return null;
    const hit = findNodePath(textTree, activeTextNode.id);
    return hit ? hit[hit.length - 1] : null;
  }

  function syncTextSelection() {
    for (const entry of textNodeEls.values()) {
      entry.row?.classList.toggle('is-active', entry.node === activeTextNode);
    }
  }

  function setActiveTextNode(target) {
    activeTextNode = target;
    syncTextSelection();
    updateTextToolbar();
  }

  function openNoteEditor(target, entry) {
    if (!view.editable || !entry || !entry.noteBlock) return;
    entry.noteBlock.hidden = false;
    entry.preview.hidden = true;
    entry.editor.hidden = false;
    entry.editor.value = target.detail || '';
    target._noteOpen = true;
    resizeTextarea(entry.editor);
    entry.editor.focus();
    setActiveTextNode(target);
  }

  function closeNoteEditor(target, entry) {
    if (!entry || !entry.noteBlock) return;
    const value = entry.editor.value;
    target.detail = value;
    target._noteOpen = false;
    if (value.trim()) {
      renderMarkdownPreview(entry.preview, value);
      entry.preview.hidden = false;
      entry.editor.hidden = true;
      entry.noteBlock.hidden = false;
    } else {
      entry.preview.hidden = true;
      entry.editor.hidden = true;
      entry.noteBlock.hidden = true;
      target.detail = '';
    }
    commitTextTree();
  }

  function renderTextNote(target, container) {
    const noteBlock = document.createElement('div');
    noteBlock.className = 'mm-text-note';
    const preview = document.createElement('div');
    preview.className = 'mm-text-note-preview';
    const editor = document.createElement('textarea');
    editor.className = 'mm-text-note-editor';
    editor.spellcheck = false;
    editor.placeholder = '写详情，支持 Markdown：换行、链接、图片…';
    editor.readOnly = !view.editable;
    editor.hidden = true;
    noteBlock.append(preview, editor);
    const entry = { noteBlock, preview, editor };
    textNodeEls.set(target.id, { ...(textNodeEls.get(target.id) || {}), ...entry });
    if (target.detail) renderMarkdownPreview(preview, target.detail);
    preview.hidden = !target.detail;
    if (target._noteOpen) {
      noteBlock.hidden = false;
      preview.hidden = true;
      editor.hidden = false;
      editor.value = target.detail || '';
    } else {
      noteBlock.hidden = !target.detail;
    }
    preview.addEventListener('click', (event) => {
      if (event.target.closest?.('a') || !view.editable) return;
      event.stopPropagation();
      openNoteEditor(target, entry);
    });
    editor.addEventListener('focus', () => {
      editor.readOnly = !view.editable;
      setActiveTextNode(target);
    });
    editor.addEventListener('input', () => {
      if (!view.editable) return;
      target.detail = editor.value;
      resizeTextarea(editor);
      commitTextTree();
    });
    editor.addEventListener('blur', () => { if (view.editable) closeNoteEditor(target, entry); });
    editor.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        editor.blur();
      }
    });
    editor.addEventListener('keydown', (event) => event.stopPropagation());
    editor.addEventListener('paste', async (event) => {
      if (!view.editable) return;
      const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'));
      if (!files.length) return;
      event.preventDefault();
      for (const file of files) {
        try {
          const ext = file.type.split('/')[1].replace(/[^a-z0-9]/gi, '') || 'img';
          const key = 'assets/' + crypto.randomUUID() + '.' + ext;
          await asset(key, file);
          const markdown = `![${file.name || '图片'}](${key})`;
          const start = editor.selectionStart;
          const end = editor.selectionEnd;
          editor.value = editor.value.slice(0, start) + markdown + editor.value.slice(end);
          editor.selectionStart = editor.selectionEnd = start + markdown.length;
          target.detail = editor.value;
          resizeTextarea(editor);
          commitTextTree();
        } catch {}
      }
    });
    if (target._noteOpen) requestAnimationFrame(() => resizeTextarea(editor));
    container.append(noteBlock);
  }

  function attachTitleEvents(input, target, isRoot) {
    input.readOnly = !view.editable;
    input.addEventListener('focus', () => {
      input.readOnly = !view.editable;
      setActiveTextNode(target);
    });
    input.addEventListener('input', () => {
      if (!view.editable) return;
      target.text = input.value;
      commitTextTree();
    });
    input.addEventListener('blur', () => {
      if (!view.editable) return;
      if (isRoot && !target.text.trim()) {
        target.text = '未命名';
        input.value = '未命名';
        commitTextTree();
      }
    });
    input.addEventListener('keydown', (event) => event.stopPropagation());
    input.addEventListener('keydown', (event) => {
      if (!view.editable || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (isRoot) {
          const child = { text: '', detail: '', children: [] };
          target.children.unshift(child);
          reindexTextTree(textTree);
          commitTextTree();
          renderTextMode({ focusNode: child, caret: 0 });
          return;
        }
        const info = findParent(textTree, target);
        if (!info) return;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const hasSelection = end > start;
        const text = input.value;
        if (!hasSelection && start === 0 && text.length > 0) {
          const newNode = { text: '', detail: '', children: [] };
          info.parent.children.splice(info.index, 0, newNode);
          reindexTextTree(textTree);
          commitTextTree();
          renderTextMode({ focusNode: newNode, caret: 0 });
          return;
        }
        if (!hasSelection && start === text.length) {
          const newNode = { text: '', detail: '', children: [] };
          info.parent.children.splice(info.index + 1, 0, newNode);
          reindexTextTree(textTree);
          commitTextTree();
          renderTextMode({ focusNode: newNode, caret: 0 });
          return;
        }
        const before = text.slice(0, start);
        const after = text.slice(end);
        target.text = before;
        const newNode = { text: after, detail: '', children: [] };
        info.parent.children.splice(info.index + 1, 0, newNode);
        reindexTextTree(textTree);
        commitTextTree();
        renderTextMode({ focusNode: newNode, caret: 0 });
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        if (event.shiftKey) outdentNode(target);
        else indentNode(target);
        return;
      }
      if (event.key === 'Backspace' && !input.value && !isRoot) {
        event.preventDefault();
        const info = findParent(textTree, target);
        if (!info) return;
        info.parent.children.splice(info.index, 1, ...target.children);
        const focusTarget = info.index > 0 ? info.parent.children[info.index - 1] : info.parent;
        reindexTextTree(textTree);
        commitTextTree();
        renderTextMode({ focusNode: focusTarget, caret: focusTarget.text.length });
      }
    });
  }

  function toggleActiveNote() {
    if (!view.editable) return;
    const target = currentTextTarget();
    if (!target) return;
    const entry = textNodeEls.get(target.id);
    if (!entry) return;
    if (!entry.noteBlock) {
      if (!entry.container) return;
      renderTextNote(target, entry.container);
    }
    const nextEntry = textNodeEls.get(target.id);
    if (nextEntry) openNoteEditor(target, nextEntry);
  }

  function renderTextMode(options = {}) {
    const previousActiveId = activeTextNode?.id || null;
    clearTextPreviewUrls();
    natural = null;
    canvas.hidden = true;
    status.hidden = true;
    breadcrumb.hidden = true;
    floatBar.hidden = true;
    showDetail(null);
    textPanel.hidden = false;
    textBody.textContent = '';
    textNodeEls = new Map();
    textSource = node.attrs.source;
    textTree = parseMindmap(textSource) || createEmptyTextTree();
    if (!textTree.id) reindexTextTree(textTree);

    const rootWrap = document.createElement('div');
    rootWrap.className = 'mm-text-root';
    const rootInput = document.createElement('input');
    rootInput.type = 'text';
    rootInput.className = 'mm-text-root-title';
    rootInput.placeholder = '中心主题';
    rootInput.value = textTree.text;
    rootInput.dataset.nodeId = textTree.id;
    rootWrap.append(rootInput);
    textBody.append(rootWrap);
    textNodeEls.set(textTree.id, { titleInput: rootInput, container: rootWrap, row: rootWrap, node: textTree });
    rootWrap.addEventListener('click', (event) => {
      if (event.target.closest('textarea, .mm-text-note, a, button')) return;
      rootInput.focus();
    });
    attachTitleEvents(rootInput, textTree, true);
    if (textTree.detail || textTree._noteOpen) renderTextNote(textTree, rootWrap);

    const renderChildren = (parent, level, ignoreCollapse = false) => {
      if (!ignoreCollapse && collapsed.has(parent.id)) return;
      for (const child of parent.children) {
        const item = document.createElement('div');
        item.className = 'mm-text-item';
        item.style.setProperty('--level', String(level));
        const row = document.createElement('div');
        row.className = 'mm-text-row';
        const bullet = document.createElement('span');
        bullet.className = 'mm-text-bullet';
        bullet.textContent = '•';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'mm-text-title';
        input.placeholder = '输入文字';
        input.value = child.text;
        input.dataset.nodeId = child.id;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'mm-text-toggle';
        if (child.children.length) {
          toggle.textContent = collapsed.has(child.id) ? '▸' : '▾';
          toggle.title = toggle.ariaLabel = collapsed.has(child.id) ? '展开' : '收起';
          toggle.onmousedown = (event) => event.preventDefault();
          toggle.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleCollapse(child.id);
          };
        } else {
          toggle.hidden = true;
        }
        row.append(bullet, input, toggle);
        row.addEventListener('click', (event) => {
          if (event.target.closest('button')) return;
          input.focus();
        });
        item.append(row);
        textNodeEls.set(child.id, { titleInput: input, container: item, row, node: child });
        attachTitleEvents(input, child, false);
        if (child.detail || child._noteOpen) renderTextNote(child, item);
        textBody.append(item);
        renderChildren(child, level + 1);
      }
    };
    renderChildren(textTree, 0, true);

    const targetId = options.focusNode?.id || options.focusNoteNode?.id || previousActiveId;
    const targetHit = targetId ? findNodePath(textTree, targetId) : null;
    activeTextNode = targetHit ? targetHit[targetHit.length - 1] : null;
    if (options.focusNode) {
      const entry = textNodeEls.get(options.focusNode.id);
      if (entry?.titleInput) {
        entry.titleInput.focus();
        if (typeof options.caret === 'number') {
          const pos = Math.max(0, Math.min(options.caret, entry.titleInput.value.length));
          entry.titleInput.setSelectionRange(pos, pos);
        }
      }
    } else if (options.focusNoteNode) {
      const entry = textNodeEls.get(options.focusNoteNode.id);
      if (entry && activeTextNode) openNoteEditor(activeTextNode, entry);
    }
    syncTextSelection();
    updateTextToolbar();
    syncHeader();
  }

  const expandButton = action('全部展开', '展开所有收起的节点', () => {
    collapsed.clear();
    saveState();
    render();
  }, 'jot-mindmap-expand');
  expandButton.hidden = true;

  const zoomGroup = document.createElement('div');
  zoomGroup.className = 'jot-mindmap-zoom';
  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.textContent = '−';
  zoomOut.title = zoomOut.ariaLabel = '缩小';
  const zoomLabel = document.createElement('button');
  zoomLabel.type = 'button';
  zoomLabel.textContent = '100%';
  zoomLabel.title = zoomLabel.ariaLabel = '重置为 100%';
  zoomLabel.className = 'mm-zoom-value';
  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.textContent = '+';
  zoomIn.title = zoomIn.ariaLabel = '放大';
  const zoomFit = document.createElement('button');
  zoomFit.type = 'button';
  zoomFit.textContent = '适应';
  zoomFit.title = zoomFit.ariaLabel = '适应宽度';
  zoomOut.onclick = () => setZoom(zoomValue / 1.15);
  zoomIn.onclick = () => setZoom(zoomValue * 1.15);
  zoomLabel.onclick = () => setZoom(1);
  zoomFit.onclick = () => { zoomMode = 'fit'; saveState(); applyZoom(); };
  zoomGroup.append(zoomOut, zoomLabel, zoomIn, zoomFit);

  const layoutButton = document.createElement('button');
  layoutButton.type = 'button';
  layoutButton.className = 'jot-mindmap-layout';
  function syncLayoutButton() {
    const balanced = layout === 'balanced';
    layoutButton.textContent = balanced ? '中心放射' : '左→右';
    layoutButton.title = balanced ? '切换为从左到右布局' : '切换为中心放射布局';
    layoutButton.ariaLabel = layoutButton.title;
  }
  layoutButton.onclick = () => {
    layout = layout === 'balanced' ? 'tree' : 'balanced';
    syncLayoutButton();
    saveState();
    render();
  };
  syncLayoutButton();

  const modeButton = document.createElement('button');
  modeButton.type = 'button';
  modeButton.className = 'jot-mindmap-mode';
  modeButton.onclick = () => setMode(mode === 'map' ? 'text' : 'map');

  const fullscreenButton = document.createElement('button');
  fullscreenButton.type = 'button';
  fullscreenButton.className = 'jot-mindmap-fullscreen';
  fullscreenButton.textContent = '全屏';

  const sourceButton = action('源码', '编辑思维导图大纲', () => openEditor(), 'jot-mindmap-edit');

  function openEditor() {
    if (!view.editable || view.isDestroyed) return;
    const pos = getPos();
    const current = typeof pos === 'number' ? view.state.doc.nodeAt(pos) : null;
    if (!current || current.type !== node.type) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'jot-view-dialog jot-mindmap-dialog';
    dialog.setAttribute('aria-labelledby', 'jot-mindmap-heading');
    dialog.innerHTML = `<header><small>思维笔记</small><h2 id="jot-mindmap-heading">编辑大纲</h2><p>第一行是中心主题，下面用缩进的「-」列出分支；节点下用「&gt;」写详情。</p></header>
      <div class="jot-view-field"><label for="jot-mindmap-source">大纲 <span>Markdown</span></label><textarea id="jot-mindmap-source" spellcheck="false" autocapitalize="off" autocomplete="off" aria-describedby="jot-mindmap-source-hint"></textarea><p class="jot-view-hint" id="jot-mindmap-source-hint">缩进一层就是下一级。详情写在节点下一行，每行用 <code>&gt;</code> 开头，支持 Markdown，例如 <code>&gt; **重点**</code>、<code>&gt; - 列表项</code>。</p></div>
      <footer><span role="status" aria-live="polite"></span><button type="button" data-cancel>取消</button><button type="button" data-save>保存修改</button></footer>`;

    const field = dialog.querySelector('#jot-mindmap-source');
    const message = dialog.querySelector('[role=status]');
    const save = dialog.querySelector('[data-save]');
    field.value = current.attrs.source;
    field.oninput = () => { message.textContent = ''; };

    function submit() {
      if (!parseMindmap(field.value)) {
        message.textContent = '至少写一个中心主题。';
        field.focus();
        return;
      }
      const at = getPos();
      const latest = typeof at === 'number' ? view.state.doc.nodeAt(at) : null;
      if (!view.editable || view.isDestroyed || !latest || latest.type !== node.type) {
        message.textContent = '思维导图已不在可编辑状态，未能保存。';
        return;
      }
      view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...latest.attrs, source: field.value }));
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
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  actions.append(layoutButton, zoomGroup, expandButton, sourceButton, modeButton, fullscreenButton);
  head.append(label, actions);
  dom.append(head, breadcrumb, canvas, status, detail, textPanel);
  const fullscreenControl = setupFullscreenButton(dom, fullscreenButton);

  dom.addEventListener('mousedown', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('input, textarea, .mm-inline-note, a')) return;
    event.preventDefault();
  });
  dom.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('input, textarea, .mm-inline-note, a')) return;
    if (document.activeElement === view.dom) view.dom.blur();
  });

  const touchDistance = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  canvas.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    zoomAt(zoomValue * Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY, false);
    persistZoomSoon();
  }, { passive: false });
  canvas.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 2) return;
    event.preventDefault();
    pinch = { distance: touchDistance(event.touches), zoom: zoomValue };
  }, { passive: false });
  canvas.addEventListener('touchmove', (event) => {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    const ratio = touchDistance(event.touches) / pinch.distance;
    const midX = (event.touches[0].clientX + event.touches[1].clientX) / 2;
    const midY = (event.touches[0].clientY + event.touches[1].clientY) / 2;
    zoomAt(pinch.zoom * ratio, midX, midY, false);
  }, { passive: false });
  const endPinch = () => {
    if (!pinch) return;
    pinch = null;
    saveState();
  };
  canvas.addEventListener('touchend', endPinch);
  canvas.addEventListener('touchcancel', endPinch);
  canvas.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    pinch = { distance: 1, zoom: zoomValue, gesture: true };
  }, { passive: false });
  canvas.addEventListener('gesturechange', (event) => {
    if (!pinch || !pinch.gesture) return;
    event.preventDefault();
    setZoom(pinch.zoom * event.scale, false);
  }, { passive: false });
  canvas.addEventListener('gestureend', () => {
    if (!pinch) return;
    pinch = null;
    saveState();
  });

  let resizeObserver = null;
  if (window.ResizeObserver) {
    resizeObserver = new ResizeObserver(() => applyZoom());
    resizeObserver.observe(canvas);
  } else {
    window.addEventListener('resize', applyZoom);
  }
  render();

  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      const changed = next.attrs.source !== node.attrs.source;
      const internal = changed && next.attrs.source === lastDispatchedSource;
      node = next;
      if (internal) {
        lastDispatchedSource = null;
        storageKey = computeStorageKey();
        saveState();
        return true;
      }
      if (changed) {
        lastDispatchedSource = null;
        collapsed.clear();
        storageKey = computeStorageKey();
        saveState();
        render();
      }
      return true;
    },
    stopEvent(event) {
      return Boolean(event.target.closest?.('button, .mm-node, .mm-chevron, .jot-mindmap-detail, .jot-mindmap-text, .jot-mindmap-breadcrumb, .jot-mindmap-float, .jot-mindmap-canvas'));
    },
    ignoreMutation: () => true,
    destroy() {
      saveState();
      fullscreenControl.destroy();
      if (activeMindmapDetailClose === closeDetail) activeMindmapDetailClose = null;
      setArticleDetail(false);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', applyZoom);
      openDialog?.close();
      clearTimeout(zoomSaveTimer);
      clearDetailUrls();
      clearTextPreviewUrls();
      clearInlineNoteUrls();
      for (const item of inlineNotePending.values()) item.host.remove();
      inlineNotePending.clear();
      inlineNoteCache.clear();
      detailBody.textContent = '';
      canvasInner.textContent = '';
      textBody.textContent = '';
    },
  };
}
