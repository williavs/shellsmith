// Keys moved or removed by hand on the model: pick a cap, nudge or remove it. Moves (S.p.edits) and removals (S.p.gone) live in the design
// (applied in geom.ts layout()), so they are in the link, in undo and in the print. Moves change both hands (the left is the mirror); a removal
// can be one hand's only (S.p.goneL, the left's list; the worker then builds the left half on its own).
import * as THREE from 'three';
import { onBuilt, rebuild, syncLink } from './build';
import { onPcb } from './geom';
import { capAt } from './press';
import { $, S, UNKEYED, leftGone, whole } from './state';
import { measuring } from './measure';
import { canvas, caps, draw, gizmo, onHand, paint, themed } from './view';

const btn = $<HTMLButtonElement>('#editKeys'), both = $<HTMLInputElement>('#editBoth'), hint = $('#editHint'), del = $<HTMLButtonElement>('#editRemove'), note = $('#editNote'), lit = paint(themed('--accent')), tried = new Set<number>();
let on = false, key: number | undefined, left = false, down = [0, 0];
const say = (msg = '') => { note.textContent = msg; note.hidden = !msg; if (msg) note.scrollIntoView({ block: 'nearest' }); };

const keysOf = (isLeft: boolean) => (isLeft && S.last!.left || S.last!).keys;
const canRemove = () => {
  if (key === undefined || !S.last) return false;
  const keys = keysOf(left), k = keys.find(q => q.id === key);
  return !!k && (!!k.thumb || keys.filter(q => !q.thumb).length > 1);
};
const pad = [...hint.querySelectorAll<HTMLButtonElement>('[data-nudge]')];
const syncPad = () => { for (const b of pad) b.disabled = key === undefined; del.disabled = !canRemove(); };
export function editKeys(now = !on) {
  on = now && !onPcb(S.p); if (!on) { key = undefined; say(); }
  btn.setAttribute('aria-pressed', String(on)); hint.hidden = !on; syncPad(); draw();
}
export function pick(k?: number, isLeft = false) { key = k; left = isLeft; say(); syncPad(); draw(); }
export function remove() {
  if (!canRemove()) return;
  tried.add(key!); say();
  const add = (list: number[]) => [...list.filter(i => i !== key), key!], L = S.p.goneL ?? S.p.gone, two = both.checked || whole();   // new arrays: S.p.gone starts as DEFAULTS' own. A one-piece board has one list
  const right = two || !left ? add(S.p.gone) : S.p.gone, gl = leftGone(right, two || left ? add(L) : L);
  if (gl) S.p.goneL = gl; else delete S.p.goneL;
  S.p.gone = right;
  key = undefined; syncPad(); draw(); rebuild();
}
btn.onclick = () => editKeys();
del.onclick = () => remove();
$('#editReset').onclick = () => { Object.assign(S.p, UNKEYED); delete S.p.goneL; key = undefined; tried.clear(); say(); rebuild(); };
for (const b of hint.querySelectorAll<HTMLButtonElement>('[data-nudge]')) b.onclick = () => { const [x, y, r] = b.dataset.nudge!.split(',').map(Number); nudge(x, y, r); };   // the same moves as the keys, for a touch screen
onBuilt.push(r => {
  btn.disabled = onPcb(S.p); if (on && btn.disabled) editKeys(false);                                  // on its own PCB the board puts the keys
  if (key !== undefined && !(left && r.left || r).keys.some(k => k.id === key)) key = undefined;                 // the hand it was picked in: a key only the left has stays picked
  if (document.body.classList.contains('building')) return;                                            // wait for the newest build before dropping skipped removals
  say();
  if (!onPcb(S.p) && S.p.mode === 'kb') {
    const L = r.left ?? r, keptR = new Set(r.keys.map(k => k.id)), keptL = new Set(L.keys.map(k => k.id)), known = new Set((L.all ?? L.keys).map(k => k.id));
    const next = S.p.gone.filter(i => !keptR.has(i)), nextL = S.p.goneL?.filter(i => !keptL.has(i) && known.has(i));   // the left's list also loses ids its layout does not have
    if (next.length !== S.p.gone.length || nextL?.length !== S.p.goneL?.length) {
      if ([...tried].some(i => S.p.gone.includes(i) && keptR.has(i) || S.p.goneL?.includes(i) && keptL.has(i))) say('That key holds the board together: it stays.');
      const gl = leftGone(next, nextL); if (gl) S.p.goneL = gl; else delete S.p.goneL;
      S.p.gone = next; syncLink();                                                                     // drop skipped removals from the link without adding an undo step or rebuilding
    }
  }
  tried.clear();
});

canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!on || measuring.on || S.picked || gizmo.axis || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;   // a drag is an orbit; a part or the measure took the click
  const hit = capAt(e);
  pick(hit?.cap.userData.key, !!hit?.left);
});

/** Move the picked key by this much in its own frame (mm, deg). A key back where the layout put it keeps no edit. */
function nudge(dx: number, dy: number, dr: number) {
  if (key === undefined) return;
  say();
  const s = left ? -1 : 1, [, x, y, r] = S.p.edits.find(e => e[0] === key) ?? [key, 0, 0, 0], round = (v: number) => Math.round(v * 100) / 100;
  const lim = (v: number, m: number) => Math.max(-m, Math.min(m, round(v)));   // the link keeps a key within 40 mm and 90 degrees (state.ts fromLink): so does the hand, or a reload moves it back
  const next = [key, lim(x + s * dx, 40), lim(y + dy, 40), lim(r + s * dr, 90)];
  S.p.edits = [...S.p.edits.filter(e => e[0] !== key), ...(next.slice(1).some(v => v) ? [next] : [])];   // a new array: S.p.edits starts as DEFAULTS' own
  rebuild();
}
// keys only when nothing else has them: a field or dialog in use, a part in hand (parts.ts) and the measure (viewbar.ts) come first
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || S.picked || measuring.on || document.querySelector('dialog[open]') || e.target instanceof Element && e.target.closest('input, textarea, select')) return;
  if (e.key === 'e') { editKeys(); e.preventDefault(); return; }
  if (!on) return;
  const step = e.shiftKey ? 5 : 0.5, move = { ArrowLeft: [-step, 0, 0], ArrowRight: [step, 0, 0], ArrowUp: [0, step, 0], ArrowDown: [0, -step, 0], '[': [0, 0, 1], ']': [0, 0, -1] }[e.key];
  if (e.key === 'Escape') { if (key === undefined) editKeys(false); else { key = undefined; draw(); } }   // first the key, then the mode
  else if ((e.key === 'Delete' || e.key === 'Backspace') && key !== undefined) remove();
  else if (move && key !== undefined) nudge(move[0], move[1], move[2]);
  else return;
  e.preventDefault(); e.stopImmediatePropagation();                                            // the view's own keys (viewbar.ts) wait
}, { capture: true });
// the picked key lit in the hand it was picked in, every pass: caps are made anew on every build, so this asks nothing of them
onHand.push(hand => {
  syncPad();
  for (const c of caps.children as THREE.Mesh[]) {
    c.userData.was ??= c.material;
    c.material = on && c.userData.key === key && hand === left ? lit : c.userData.was;
  }
});
