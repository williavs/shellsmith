// A key on the model goes down under the pointer as far as its switch travels, and springs back on release. One hand only: the left is the
// mirror pass of the same caps (view.ts), so the cap held is moved in its own hand's pass and put back in the other.
import * as THREE from 'three';
import { SWITCHES } from './geom';
import { measuring } from './measure';
import { S } from './state';
import { camera, canvas, caps, draw, gizmo, mirrorX, onFrame, onHand, posed } from './view';

const DOWN = 60, UP = 140, still = matchMedia('(prefers-reduced-motion: reduce)'), ray = new THREE.Raycaster();
/** cap: the one held; base: where dress() put it; left: which hand; at / from / to: when this move began, and the depth from and to (0 up, 1 down). */
let held: { cap: THREE.Object3D; base: THREE.Matrix4; left: boolean; at: number; from: number; to: number } | undefined;
const depth = () => { if (!held) return 0; const t = still.matches ? 1 : Math.min(1, (performance.now() - held.at) / (held.to ? DOWN : UP)); return held.from + (held.to - held.from) * (1 - (1 - t) ** 3); };

/** The cap under a screen point, either hand: the left is tried as the mirror of the right, as measure.ts does. */
export function capAt(e: PointerEvent) {
  const box = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2), camera);
  const seam = mirrorX(), tries: [THREE.Ray, boolean][] = [[ray.ray.clone(), false]];
  if (seam !== undefined) { const r = ray.ray.clone(); r.origin.x = 2 * seam - r.origin.x; r.direction.x *= -1; tries.push([r, true]); }
  let best: { cap: THREE.Object3D; d: number; left: boolean } | undefined;
  for (const [r, left] of tries) {
    ray.ray.copy(r);
    const hit = posed(left, () => caps.visible ? ray.intersectObjects(caps.children.filter(c => c.visible), false)[0] : undefined);   // legends are the cap's children: the cap itself is what moves. The raycaster ignores visibility
    if (hit && (!best || hit.distance < best.d)) best = { cap: hit.object, d: hit.distance, left };
  }
  return best;
}
const move = (to: number) => { if (held) { Object.assign(held, { from: depth(), to, at: performance.now() }); draw(); } };
let start = [0, 0];
canvas.addEventListener('pointerdown', e => {
  if (measuring.on || gizmo.axis || e.button !== 0) return;                                     // the measure and the part's handle own the click
  const hit = capAt(e);
  if (!hit) return;
  if (held && held.cap !== hit.cap) held.cap.matrix.copy(held.base);
  held = { cap: hit.cap, base: held?.cap === hit.cap ? held.base : hit.cap.matrix.clone(), left: hit.left, at: performance.now(), from: 0, to: 1 };
  start = [e.clientX, e.clientY]; draw();
});
addEventListener('pointerup', () => move(0));
addEventListener('pointercancel', () => move(0));
canvas.addEventListener('pointermove', e => { if (held?.to && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4) move(0); });   // a drag is an orbit: the key lets go
// each pass: the held cap down in its own hand, at rest in the other; keep drawing until it settles, then let go of it
onHand.push(left => {
  if (!held) return;
  if (!caps.children.includes(held.cap)) { held = undefined; return; }                    // dress() made new caps
  const d = left === held.left ? depth() : 0, tall = new THREE.Vector3().setFromMatrixColumn(held.base, 2).length();   // a stand-in is scaled to its height
  held.cap.matrix.copy(held.base).multiply(new THREE.Matrix4().makeTranslation(0, 0, -d * SWITCHES[S.p.sw].travel / tall));
  held.cap.matrixWorldNeedsUpdate = true;
});
onFrame.push(() => {
  if (!held) return;
  if (depth() !== held.to) draw();
  else if (!held.to) { const h = held; held = undefined; h.cap.matrix.copy(h.base); h.cap.matrixWorldNeedsUpdate = true; }
});
