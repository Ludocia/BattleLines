export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }) as Record<string, string>)[c]);

/** localStorage that never throws (private mode, blocked storage, ...). */
export const store = {
  get<T>(key: string): T | null {
    try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
  },
  set(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

/**
 * A modal dialog (#44) over the page, outside #app so the header doesn't copy its buttons. It has a ×
 * in the corner; Escape and the × close it. Returns the dialog element, for wiring its buttons.
 */
export function openDialog(title: string, bodyHtml: string, onClose?: () => void): HTMLDialogElement {
  document.querySelectorAll('dialog.bl-dialog').forEach((d) => d.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'bl-dialog';
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(title)}</h2><button type="button" class="dlg-x" data-dialog-close aria-label="Close">×</button></div>
    <div class="dlg-body">${bodyHtml}</div>`;
  document.body.append(dlg);
  // #230: closing gives focus back to what had it, and the browser scrolls that into view (on a phone, the page
  // jumped to the top): the page goes back to where it was. #253: where it was just before closing, not when the
  // dialog opened: the page can move behind an open dialog (the map scrolling into place at the start of a turn),
  // and going back to the older place jumped it.
  let x = window.scrollX, y = window.scrollY;
  const keep = () => { x = window.scrollX; y = window.scrollY; };
  // Every way of closing it: the × and Close buttons, Escape, and the screens' own buttons that call close().
  const shut = dlg.close.bind(dlg);
  dlg.close = (value?: string) => { keep(); shut(value); };
  const close = () => { if (dlg.open) dlg.close(); };
  dlg.addEventListener('cancel', keep);
  // #239: unless the screen behind was replaced meanwhile (a card played from the dialog): the new screen has put
  // the page where it should be, and the close event comes after it, so going back would move the map.
  const behind = document.getElementById('mapwrap') ?? document.getElementById('app')?.firstElementChild ?? null;
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (behind && !behind.isConnected) { if (!dlg.dataset.dropped) onClose?.(); return; }
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
    if (!dlg.dataset.dropped) onClose?.();
  });
  dlg.addEventListener('click', (ev) => { if ((ev.target as Element).closest('[data-dialog-close]')) close(); });
  dlg.showModal();
  // #263: a dialog taller than the screen scrolls inside; until its end is in view, its foot says there is more.
  const cue = () => dlg.classList.toggle('more-below', dlg.scrollHeight - dlg.scrollTop - dlg.clientHeight > 4);
  dlg.addEventListener('scroll', cue, { passive: true });
  new MutationObserver(cue).observe(dlg, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', cue, { passive: true });
  dlg.addEventListener('close', () => window.removeEventListener('resize', cue));
  cue();
  return dlg;
}
