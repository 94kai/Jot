import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { isInTable, addRowAfter, addColumnAfter, deleteRow, deleteColumn, moveTableColumn, selectedRect, TableMap } from '@milkdown/kit/prose/tables';
import { commitTableWidths, tableStartIn } from './table-widths.js';

// Move the selected column one slot left or right, then keep the caret inside
// the moved column instead of leaving a whole column selected.
function shiftColumn(delta) {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const rect = selectedRect(state);
    const to = rect.left + delta;
    if (to < 0 || to >= rect.map.width) return false;
    return moveTableColumn({ from: rect.left, to, pos: state.selection.from })(state, (tr) => {
      const table = tr.doc.nodeAt(rect.tableStart - 1);
      if (table) {
        const map = TableMap.get(table);
        const rel = map.positionAt(rect.top, to, table);
        tr.setSelection(TextSelection.near(tr.doc.resolve(rect.tableStart + rel + 2)));
      }
      dispatch?.(tr);
    });
  };
}

// A small floating toolbar for the table around the cursor. It only edits the
// document through the table commands, so the selection and the cell keep
// working while the menu is used.
const actions = [
  ['＋行', addRowAfter, '在下方插入一行'],
  ['＋列', addColumnAfter, '在右侧插入一列'],
  ['删行', deleteRow, '删除当前行'],
  ['删列', deleteColumn, '删除当前列'],
  ['←列', shiftColumn(-1), '当前列左移一位'],
  ['→列', shiftColumn(1), '当前列右移一位'],
];

export const tableTools = $prose(() => new Plugin({
  view(view) {
    const bar = document.createElement('div');
    bar.className = 'table-tools';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '表格操作');
    bar.hidden = true;
    for (const [label, command, hint] of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = hint;
      button.setAttribute('aria-label', hint);
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        if (!view.editable || !isInTable(view.state)) return;
        const start = tableStartIn(view.state);
        command(view.state, view.dispatch);
        commitTableWidths(view, start);
        view.focus();
        schedule();
      };
      bar.append(button);
    }
    document.body.append(bar);
    const events = new AbortController();
    const opts = { signal: events.signal };
    let frame = 0;

    function tableDOM() {
      const { $from } = view.state.selection;
      for (let depth = $from.depth; depth > 0; depth--) {
        if ($from.node(depth).type.name !== 'table') continue;
        const dom = view.nodeDOM($from.before(depth));
        return dom?.isConnected ? dom : null;
      }
      return null;
    }

    function draw() {
      frame = 0;
      bar.hidden = true;
      if (!view.editable || !isInTable(view.state) || !view.hasFocus()) return;
      const dom = tableDOM();
      if (!dom) return;
      const rect = dom.getBoundingClientRect();
      const detail = view.dom.closest('.detail');
      const clip = detail ? detail.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      const top = Math.max(0, clip.top), bottom = Math.min(innerHeight, clip.bottom);
      if (rect.bottom < top || rect.top > bottom) return;
      bar.hidden = false;
      const height = bar.offsetHeight, width = bar.offsetWidth;
      bar.style.left = Math.max(6, Math.min(innerWidth - width - 6, rect.left)) + 'px';
      bar.style.top = Math.max(top + 4, Math.min(bottom - height - 4, rect.top - height - 7)) + 'px';
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }

    for (const name of ['selectionchange', 'focusin', 'focusout']) document.addEventListener(name, schedule, opts);
    window.addEventListener('scroll', schedule, { ...opts, capture: true });
    window.addEventListener('resize', schedule, opts);
    return {
      update: schedule,
      destroy() {
        events.abort();
        cancelAnimationFrame(frame);
        bar.remove();
      },
    };
  },
}));
