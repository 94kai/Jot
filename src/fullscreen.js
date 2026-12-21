export function setupFullscreenButton(element, button) {
  let open = false;

  function sync() {
    button.textContent = open ? '退出全屏' : '全屏';
    button.title = button.ariaLabel = open ? '退出全屏' : '全屏查看';
    button.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  function onKey(event) {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function close() {
    if (!open) return;
    open = false;
    element.classList.remove('jot-fullscreen');
    document.body.classList.remove('jot-fullscreen-open');
    document.removeEventListener('keydown', onKey, true);
    sync();
  }

  function toggle() {
    open = !open;
    element.classList.toggle('jot-fullscreen', open);
    document.body.classList.toggle('jot-fullscreen-open', open);
    if (open) document.addEventListener('keydown', onKey, true);
    else document.removeEventListener('keydown', onKey, true);
    sync();
  }

  button.onmousedown = (event) => event.preventDefault();
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    toggle();
  };
  sync();

  return {
    destroy() {
      document.removeEventListener('keydown', onKey, true);
      if (open) {
        open = false;
        element.classList.remove('jot-fullscreen');
        document.body.classList.remove('jot-fullscreen-open');
      }
    },
  };
}
