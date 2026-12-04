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
