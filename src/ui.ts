// The page's own controls, beyond what native inputs give: built from plain elements, styled by index.html's soft-UI rules.
export const button = (text: string, cls = '', title = '') => Object.assign(document.createElement('button'), { textContent: text, className: cls, title });
/** A choice among a few, as a row of buttons laid over a select. The select stays the truth (hidden in index.html), so its onchange runs
 *  as before. Returns what to call when the select changed from elsewhere. */
export function segment(sel: HTMLSelectElement) {
  const row = Object.assign(document.createElement('div'), { className: 'seg' });
  row.setAttribute('role', 'radiogroup'); row.setAttribute('aria-label', sel.previousElementSibling?.textContent ?? '');
  const buttons = [...sel.options].map(o => {                                   // the options are fixed once the page has started
    const b = button(o.text.replace(/ \(.*\)| screws$/, ''), '', o.text);       // the short name; the whole one on hover
    b.setAttribute('role', 'radio');
    b.onclick = e => { e.preventDefault(); if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change')); } show(); };
    return b;
  });
  // one stop on the tab path, the chosen one; the arrows move the choice (the radio group pattern)
  const show = () => buttons.forEach((b, i) => { const on = sel.options[i].value === sel.value; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; b.disabled = sel.disabled; });
  row.onkeydown = e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const b = buttons[(sel.selectedIndex + d + buttons.length) % buttons.length];
    b.click(); b.focus();
  };
  row.append(...buttons); sel.after(row); show();
  return show;
}

/** A select's own chrome, soft-UI: a field-like button and a listbox in the top layer (a popover: never clipped by a scrolling panel, Esc and
 *  a click away close it). The select stays the truth and keeps its place, hidden, so every onchange runs as before; its options are read
 *  each time the list opens (some fill in later). Returns what to call when the select changed from elsewhere. */
export function dropdown(sel: HTMLSelectElement) {
  const btn = button('', 'dd'), list = Object.assign(document.createElement('div'), { className: 'dd-list', popover: 'auto', id: `dd-${++dds}` });
  const name = sel.getAttribute('aria-label') ?? sel.previousElementSibling?.textContent ?? '';
  btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', list.id);
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', name); list.tabIndex = -1;
  let rows: HTMLElement[] = [], active = -1;
  const show = () => { const o = sel.selectedOptions[0]; btn.replaceChildren(Object.assign(document.createElement('span'), { textContent: o?.text ?? '' })); btn.setAttribute('aria-label', `${name}: ${o?.text ?? ''}`); btn.title = o?.text ?? ''; btn.disabled = sel.disabled; };
  const mark = (i: number) => {
    active = i; rows.forEach((r, k) => r.classList.toggle('active', k === i));
    if (rows[i]) { list.setAttribute('aria-activedescendant', rows[i].id); rows[i].scrollIntoView({ block: 'nearest' }); }
  };
  const choose = (o: HTMLOptionElement) => {
    list.hidePopover();
    if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    show(); btn.focus();
  };
  const open = () => {
    rows = []; list.replaceChildren();
    for (const node of sel.children) {
      const opts = node instanceof HTMLOptGroupElement ? (list.append(Object.assign(document.createElement('div'), { className: 'dd-group', textContent: node.label })), [...node.children]) : [node];
      for (const o of opts as HTMLOptionElement[]) {
        const r = Object.assign(document.createElement('div'), { className: 'dd-opt', textContent: o.text, id: `${list.id}-${rows.length}` });
        r.setAttribute('role', 'option'); r.setAttribute('aria-selected', String(o.selected));
        if (o.disabled) r.setAttribute('aria-disabled', 'true'); else { r.onclick = () => choose(o); r.onpointermove = () => mark(rows.indexOf(r)); }
        list.append(r); rows.push(r);
      }
    }
    // under the button, as wide as it; above it when the room is there and not below
    const b = btn.getBoundingClientRect(), room = innerHeight - b.bottom - 12, up = room < 220 && b.top > room;
    Object.assign(list.style, { left: `${Math.min(b.left, innerWidth - Math.max(b.width, 200) - 8)}px`, minWidth: `${b.width}px`, maxHeight: `${Math.min(420, (up ? b.top : room) - 12)}px`, top: up ? '' : `${b.bottom + 6}px`, bottom: up ? `${innerHeight - b.top + 6}px` : '' });
    document.body.append(list); list.showPopover(); list.focus(); mark(sel.selectedIndex);
  };
  let shut = 0;                                                               // a click on the button that just closed it (a click away) is not an open
  btn.onclick = () => list.isConnected ? list.hidePopover() : performance.now() - shut > 250 && open();
  btn.onkeydown = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } };
  list.addEventListener('toggle', e => { const on = (e as ToggleEvent).newState === 'open'; btn.setAttribute('aria-expanded', String(on)); if (!on) { shut = performance.now(); if (document.activeElement === list || document.activeElement === document.body) btn.focus(); list.remove(); } });   // in the page only while open
  let typed = '', since = 0;
  list.onkeydown = e => {
    const live = (from: number, d: number) => { for (let i = from + d; i >= 0 && i < rows.length; i += d) if (!rows[i].hasAttribute('aria-disabled')) return i; return active; };
    const go = { ArrowDown: live(active, 1), ArrowUp: live(active, -1), Home: live(-1, 1), End: live(rows.length, -1), PageDown: live(Math.min(active + 9, rows.length - 1), 1), PageUp: live(Math.max(active - 9, 0), -1) }[e.key];
    if (go !== undefined) { e.preventDefault(); mark(go); return; }
    if (e.key === 'Enter' || e.key === ' ' && !typed) { e.preventDefault(); if (rows[active] && !rows[active].hasAttribute('aria-disabled')) choose(sel.options[active]); return; }
    if (e.key === 'Tab') { list.hidePopover(); return; }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {                 // type the start of a name to jump to it
      typed = (performance.now() - since > 700 ? '' : typed) + e.key.toLowerCase(); since = performance.now();
      const i = rows.findIndex(r => !r.hasAttribute('aria-disabled') && r.textContent!.toLowerCase().startsWith(typed));
      if (i >= 0) mark(i);
    }
  };
  for (const c of sel.classList) btn.classList.add(c);                        // what hides or places the select (data-only, .side) goes with it
  if (sel.dataset.only) btn.dataset.only = sel.dataset.only;
  sel.hidden = true;
  sel.addEventListener('change', show);
  btn.addEventListener('click', e => e.stopPropagation());                  // a list row (parts.ts) picks its part on a click
  sel.after(btn); show();
  return show;
}
let dds = 0;
