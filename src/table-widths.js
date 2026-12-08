import { Plugin } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { TableMap } from '@milkdown/kit/prose/tables';

// Column widths are not part of the GFM table syntax, so they ride along as an
// HTML comment at the start of a header cell:
//   | <!--jot-cols:120,80-->表头 | ...
// The comment is hidden in the editor and read back whenever a note opens.
const markerPattern = /^<!--\s*jot-cols:([\d,\s]+)\s*-->$/;
const markerPrefix = /^<!--\s*jot-cols:/;
const breakPattern = /^<br\s*\/?>$/i;
const MIN_COLUMN = 40;
const HIT = 7;

export const WIDTH_META = 'jotTableWidths';

const markerValue = (widths) => `<!--jot-cols:${widths.map((w) => Math.round(w)).join(',')}-->`;

function parseWidths(value) {
  const match = markerPattern.exec(value);
  if (!match) return null;
  const widths = match[1].split(',').map(Number);
  return widths.length && widths.every((w) => Number.isFinite(w) && w >= MIN_COLUMN) ? widths : null;
}

// Positions from node.descendants are relative to the node's content, which
// starts one step after the node itself.
function markerIn(table, tableStart) {
  let hit = null;
  table.descendants((node, pos) => {
    if (hit) return false;
    if (node.type.name === 'html' && markerPrefix.test(node.attrs.value)) {
      hit = { pos: tableStart + 1 + pos, node };
      return false;
    }
  });
  return hit;
}

function applyWidths(tr, tableStart, table, widths) {
  const map = TableMap.get(table);
  if (map.width !== widths.length) return false;
  let changed = false;
  for (let row = 0; row < map.height; row++) {
    for (let col = 0; col < map.width; col++) {
      const rel = map.map[row * map.width + col];
      if (row && map.map[(row - 1) * map.width + col] === rel) continue;
      const cell = table.nodeAt(rel);
      if (!cell || (cell.attrs.colspan || 1) !== 1 || (cell.attrs.rowspan || 1) !== 1) continue;
      if (Array.isArray(cell.attrs.colwidth) && cell.attrs.colwidth[0] === widths[col]) continue;
      tr.setNodeMarkup(tableStart + 1 + rel, null, { ...cell.attrs, colwidth: [widths[col]] });
      changed = true;
    }
  }
  return changed;
}

function writeMarker(tr, tableStart, table, schema, widths) {
  const next = schema.nodes.html.create({ value: markerValue(widths) });
  const hit = markerIn(table, tableStart);
  if (hit) {
    if (hit.node.attrs.value !== next.attrs.value) tr.replaceWith(hit.pos, hit.pos + hit.node.nodeSize, next);
    return;
  }
  if (table.firstChild?.firstChild?.firstChild?.type.name !== 'paragraph') return;
  tr.insert(tableStart + 4, next);
}

// Inline HTML that the editor gives real meaning to: the width marker stays
// invisible and <br> becomes an actual line break (the only way to break a
// line inside a GFM table cell).
export function htmlView(node) {
  if (markerPrefix.test(node.attrs.value)) {
    const dom = document.createElement('span');
    dom.className = 'jot-cols-marker';
    return {
      dom,
      update(next) { return next.type.name === 'html' && markerPrefix.test(next.attrs.value) },
      ignoreMutation: () => true,
    };
  }
  if (breakPattern.test(node.attrs.value.trim())) {
    const dom = document.createElement('br');
    dom.className = 'jot-line-break';
    return {
      dom,
      update(next) { return next.type.name === 'html' && breakPattern.test(next.attrs.value.trim()) },
      ignoreMutation: () => true,
    };
  }
  return;
}

// Restore saved widths once the editor is mounted. The transaction is kept out
// of history and must not mark the note as edited.
export function applyTableWidths(view) {
  const tr = view.state.tr;
  let changed = false;
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return;
    const hit = markerIn(node, pos);
    const widths = hit && parseWidths(hit.node.attrs.value);
    if (widths) changed = applyWidths(tr, pos, node, widths) || changed;
  });
  if (changed) view.dispatch(tr.setMeta('addToHistory', false).setMeta(WIDTH_META, true));
  return changed;
}

export function tableStartIn(state) {
  const $from = state.selection.$from;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') return $from.before(depth);
  }
  return null;
}

// After a structural change (a column added, removed or moved) the stored
// widths no longer line up with the columns; rewrite them from what is on
// screen. The caller may pass the table position because deleting a column can
// move the selection out of the table.
export function commitTableWidths(view, start = tableStartIn(view.state)) {
  if (start == null) return;
  const table = view.state.doc.nodeAt(start);
  if (!table) return;
  // Widths belong to the table once a marker or a colwidth exists. Deleting the
  // first column takes the marker with it, so rebuild it from the cells that
  // are still there instead of giving up.
  let managed = Boolean(markerIn(table, start));
  table.firstChild?.forEach((cell) => { if (Array.isArray(cell.attrs.colwidth) && cell.attrs.colwidth.some(Boolean)) managed = true });
  if (!managed) return;
  const dom = view.nodeDOM(start)?.querySelector?.('table');
  const row = dom?.rows?.[0];
  if (!row) return;
  const widths = [...row.cells].map((cell) => Math.round(cell.getBoundingClientRect().width));
  if (widths.length !== TableMap.get(table).width) return;
  const tr = view.state.tr;
  applyWidths(tr, start, table, widths);
  writeMarker(tr, start, table, view.state.schema, widths);
  if (tr.docChanged) view.dispatch(tr);
}

export const tableWidths = $prose(() => new Plugin({
  view(view) {
    const dom = view.dom;
    const guide = document.createElement('div');
    guide.className = 'col-guide';
    guide.hidden = true;
    document.body.append(guide);
    let drag = null;

    const cellAt = (target) => target?.closest?.('td,th');
    const headerCells = (table) => {
      const row = table.tHead?.rows?.[0] || table.rows?.[0];
      return row ? [...row.cells] : [];
    };
    const tableStartAt = (x, y) => {
      const hit = view.posAtCoords({ left: x, top: y });
      if (!hit) return null;
      const $pos = view.state.doc.resolve(hit.pos);
      for (let depth = $pos.depth; depth > 0; depth--) {
        if ($pos.node(depth).type.name === 'table') return $pos.before(depth);
      }
      return null;
    };
    // The border between two columns is grabbable from either side: compare
    // against the header cells' right edges wherever the pointer happens to be
    // inside the table.
    const borderAt = (event) => {
      const cell = cellAt(event.target);
      const table = cell?.closest?.('table');
      if (!table) return null;
      const cells = headerCells(table);
      for (let index = 0; index < cells.length; index++) {
        const right = cells[index].getBoundingClientRect().right;
        if (Math.abs(event.clientX - right) <= HIT) return { table, cells, index, x: right };
      }
      return null;
    };

    function guideAt(table, x) {
      const rect = table.getBoundingClientRect();
      const detail = view.dom.closest('.detail');
      const clip = detail ? detail.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      const from = Math.max(0, clip.top, rect.top);
      const to = Math.min(innerHeight, clip.bottom, rect.bottom);
      if (to - from < 4) { guide.hidden = true; return }
      guide.hidden = false;
      guide.style.left = Math.round(x) - 1 + 'px';
      guide.style.top = from + 'px';
      guide.style.height = to - from + 'px';
    }

    function park() {
      if (drag) return;
      guide.hidden = true;
      if (document.body.style.cursor === 'col-resize') document.body.style.cursor = '';
    }

    function paint(widths) {
      const total = widths.reduce((a, b) => a + b, 0);
      drag.table.style.width = total + 'px';
      drag.table.style.minWidth = total + 'px';
      drag.cols.forEach((col, i) => { if (col) col.style.width = Math.round(widths[i]) + 'px' });
    }

    function onMove(e) {
      if (drag) return;
      const hit = borderAt(e);
      if (!hit) { park(); return }
      guideAt(hit.table, hit.x);
      document.body.style.cursor = 'col-resize';
    }

    function onDown(e) {
      if (drag || e.button !== 0 || !view.editable) return;
      const hit = borderAt(e);
      if (!hit) return;
      const colgroup = hit.table.querySelector('colgroup');
      const tablePos = tableStartAt(hit.x - 2, e.clientY);
      if (!colgroup || tablePos == null) return;
      e.preventDefault();
      e.stopPropagation();
      const widths = hit.cells.map((cell) => cell.getBoundingClientRect().width);
      drag = { table: hit.table, cols: [...colgroup.children], index: hit.index, tablePos, startX: e.clientX, borderX: hit.x, widths };
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onDrag, true);
      document.addEventListener('mouseup', onUp, true);
    }

    function onDrag(e) {
      if (!drag) return;
      drag.live = drag.widths.slice();
      drag.live[drag.index] = Math.max(MIN_COLUMN, drag.widths[drag.index] + e.clientX - drag.startX);
      paint(drag.live);
      guideAt(drag.table, drag.borderX + e.clientX - drag.startX);
    }

    function stopDrag() {
      document.removeEventListener('mousemove', onDrag, true);
      document.removeEventListener('mouseup', onUp, true);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    function onUp() {
      if (!drag) return;
      const current = drag;
      drag = null;
      stopDrag();
      guide.hidden = true;
      if (!current.live) return;
      const table = view.state.doc.nodeAt(current.tablePos);
      if (!table || table.type.name !== 'table') return;
      const widths = current.live.map((w) => Math.max(MIN_COLUMN, Math.round(w)));
      const tr = view.state.tr;
      applyWidths(tr, current.tablePos, table, widths);
      writeMarker(tr, current.tablePos, table, view.state.schema, widths);
      if (tr.docChanged) view.dispatch(tr.scrollIntoView());
    }

    function onBlur() {
      if (!drag) return;
      drag = null;
      stopDrag();
      guide.hidden = true;
      for (const col of dom.querySelectorAll('colgroup col')) col.style.width = '';
      for (const table of dom.querySelectorAll('table')) { table.style.width = ''; table.style.minWidth = '' }
    }

    dom.addEventListener('mousemove', onMove);
    dom.addEventListener('mousedown', onDown, true);
    dom.addEventListener('mouseleave', park);
    window.addEventListener('blur', onBlur);
    return {
      destroy() {
        dom.removeEventListener('mousemove', onMove);
        dom.removeEventListener('mousedown', onDown, true);
        dom.removeEventListener('mouseleave', park);
        window.removeEventListener('blur', onBlur);
        stopDrag();
        guide.remove();
      },
    };
  },
}));
