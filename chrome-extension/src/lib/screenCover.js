// A cover over the whole page, for the teacher's lock and for a page that isn't
// allowed right now. It is a modal dialog, because Chrome then keeps it above
// everything on the page, also a full-screen game, and no click or key reaches
// what is under it. If the page or a bookmarklet takes it away, it comes back.
// Like any page-level mechanism it can't stop the browser itself from closing.
const STYLE = {
  all: 'initial', position: 'fixed', inset: '0', width: '100vw', height: '100vh',
  'max-width': 'none', 'max-height': 'none', margin: '0', border: '0', padding: '32px', 'box-sizing': 'border-box',
  background: '#0f1a2e', color: '#fff', display: 'flex', 'flex-direction': 'column',
  'align-items': 'center', 'justify-content': 'center', 'z-index': '2147483647',
  font: '600 20px/1.5 system-ui,sans-serif', 'text-align': 'center',
  'pointer-events': 'auto', 'user-select': 'none',
};
const CSS = Object.entries(STYLE).map(([k, v]) => `${k}:${v} !important`).join(';');
const html = (tag) => document.createElementNS('http://www.w3.org/1999/xhtml', tag);

// page: one of the extension's own pages, shown in a frame so that the website
// can't read a code typed there. Until it has loaded, or on a website that
// won't let it, there is plain text.
export function screenCover(id, { title }) {
  let box = null, paused = false, text, frame, watch, timer, src, scroll;

  const raise = () => {
    if (!box || paused) return;
    watch.disconnect();
    if (!box.isConnected) {
      box.removeAttribute('open');
      frame.style.visibility = 'hidden';
      text.style.visibility = '';
      document.documentElement?.append(box);
    }
    if (box.style.cssText !== box.cgStyle) { box.style.cssText = CSS; box.cgStyle = box.style.cssText; }
    if (box.id !== id) box.id = id;
    if (!box.matches(':modal')) {
      box.removeAttribute('open');
      try { box.showModal(); } catch { /* not in the page yet */ }
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    watch.observe(box, { attributes: true });
    if (document.documentElement) watch.observe(document.documentElement, { childList: true });
  };
  // Something newer may be on top, such as a dialog of the page.
  const onTop = () => {
    if (!paused && box?.matches(':modal') && !box.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))) box.close();
    raise();
  };
  const ready = (e) => {
    if (!box || e.source !== frame.contentWindow || e.data !== 'cg-cover-ready') return;
    frame.style.visibility = 'visible';
    text.style.visibility = 'hidden';
    if (document.hasFocus()) frame.focus(); // so that typing no longer reaches the website
  };

  return {
    isOn: () => !!box,
    // While another cover is above this one, so that they don't fight for the top.
    pause(on) { paused = on; if (!on) onTop(); },
    show(page, words) {
      if (!box) {
        box = html('dialog');
        text = html('div');
        frame = html('iframe');
        frame.title = title;
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;visibility:hidden';
        box.append(text, frame);
        box.addEventListener('cancel', e => e.preventDefault());
        box.addEventListener('close', () => raise());
        ['click', 'mousedown', 'keydown', 'wheel'].forEach(type => box.addEventListener(type, e => e.stopPropagation(), true));
        window.addEventListener('message', ready);
        document.addEventListener('fullscreenchange', raise);
        watch = new MutationObserver(raise);
        timer = setInterval(onTop, 500);
        scroll = document.documentElement?.style.overflow;
        if (document.documentElement) document.documentElement.style.overflow = 'hidden';
        src = null;
      }
      text.textContent = words;
      if (src !== page) { src = page; frame.src = page; }
      raise();
    },
    hide() {
      if (!box) return;
      const gone = box;
      box = null;
      watch.disconnect();
      clearInterval(timer);
      window.removeEventListener('message', ready);
      document.removeEventListener('fullscreenchange', raise);
      gone.remove();
      if (document.documentElement) document.documentElement.style.overflow = scroll || '';
    },
  };
}
