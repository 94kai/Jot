import { Plugin } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';

// Notion-style block handle. First phase: an empty paragraph shows a "+" that
// opens a menu with the table action; other blocks show a neutral grip but no
// action yet. The menu and decorations are owned by this plugin and rebuilt
// with the document.
export function blockHandlePlugin({ insertTable, insertView, insertMindmap, editable }) {
  let menu = null;

  function closeMenu() {
    menu?.remove();
    menu = null;
  }

  function openMenu(anchor, pos, isEmpty) {
    closeMenu();
    const box = document.createElement('div');
    box.className = 'block-menu';
    if (isEmpty) {
      const table = document.createElement('button');
      table.type = 'button';
      table.className = 'block-menu-item';
      table.textContent = '插入表格';
      table.onmousedown = (e) => e.preventDefault();
      table.onclick = () => { closeMenu(); insertTable(pos); };
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'block-menu-item';
      view.textContent = '插入自定义视图';
      view.onmousedown = (e) => e.preventDefault();
      view.onclick = () => { closeMenu(); insertView(pos); };
      const map = document.createElement('button');
      map.type = 'button';
      map.className = 'block-menu-item';
      map.textContent = '插入思维导图';
      map.onmousedown = (e) => e.preventDefault();
      map.onclick = () => { closeMenu(); insertMindmap(pos); };
      box.append(table, view, map);
    } else {
      const hint = document.createElement('span');
      hint.className = 'block-menu-empty';
      hint.textContent = '暂无操作';
      box.append(hint);
    }
    document.body.append(box);
    const rect = anchor.getBoundingClientRect();
    box.style.left = `${Math.max(6, rect.left)}px`;
    box.style.top = `${rect.bottom + 4}px`;
    menu = box;
  }

  return new Plugin({
    props: {
      decorations(state) {
        if (!editable()) return DecorationSet.empty;
        const decos = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'paragraph') return;
          // Table cells have no free gutter to the left of their text; the
          // handle would land on the previous cell.
          const $pos = state.doc.resolve(pos + 1);
          for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === 'table') return;
          const empty = node.content.size === 0;
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.className = 'block-handle' + (empty ? ' is-empty' : '');
          handle.textContent = empty ? '+' : '\u2807';
          handle.setAttribute('aria-label', empty ? '在此插入' : '块操作');
          handle.dataset.pos = String(pos);
          handle.dataset.empty = String(empty);
          // Place the handle inside the paragraph (before its text) so CSS can
          // target it as a child of the hovered <p>.
          decos.push(Decoration.widget(pos + 1, handle, { side: -1, key: `block-handle-${pos}` }));
        });
        return DecorationSet.create(state.doc, decos);
      },
      handleDOMEvents: {
        mousedown(view, event) {
          const handle = event.target.closest?.('.block-handle');
          if (!handle) { closeMenu(); return false; }
          event.preventDefault();
          if (menu) { closeMenu(); return true; }
          openMenu(handle, Number(handle.dataset.pos), handle.dataset.empty === 'true');
          return true;
        },
      },
    },
    view(view) {
      const outside = (event) => {
        if (!event.target.closest?.('.block-menu, .block-handle')) closeMenu();
      };
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('scroll', closeMenu, true);
      let raf = 0;
      function positionHandles() {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          // Keep handles on a fixed left column even when a paragraph is
          // indented inside a list or blockquote. The handle is absolutely
          // positioned relative to its <p>, so subtract every ancestor's
          // horizontal padding/border. offsetLeft would not do: a task <li>
          // is positioned, so it swallows the list indent and leaves the
          // handle on top of the checkbox.
          const baseLeft = -28.5; // -1.9em at the handle's 15px font size
          const padding = new Map();
          for (const handle of view.dom.querySelectorAll('.block-handle')) {
            const p = handle.closest('p');
            if (!p) continue;
            let indent = 0;
            for (let el = p.parentElement; el && el !== view.dom; el = el.parentElement) {
              let value = padding.get(el);
              if (value === undefined) {
                const style = getComputedStyle(el);
                value = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
                padding.set(el, value);
              }
              indent += value;
            }
            handle.style.left = `${baseLeft - indent}px`;
          }
        });
      }
      positionHandles();
      const observer = new MutationObserver(() => positionHandles());
      observer.observe(view.dom, { subtree: true, childList: true });
      return {
        update() { positionHandles(); },
        destroy() {
          cancelAnimationFrame(raf);
          observer.disconnect();
          document.removeEventListener('mousedown', outside, true);
          document.removeEventListener('scroll', closeMenu, true);
          closeMenu();
        },
      };
    },
  });
}
