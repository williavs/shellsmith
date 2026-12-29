// Measure: two clicks on the model, the straight distance between them in mm (and along each axis). A click near a corner takes the corner.
// Either hand: the left is only drawn (a mirror pass), so a click is also tried against the mirror of the right.
import * as THREE from 'three';
import { $ } from './state';
import { camera, canvas, draw, mirrorX, model, onFrame, overlay, posed, themed } from './view';

export const measuring = { on: false };
const label = $('#readout'), ray = new THREE.Raycaster(), points: THREE.Vector3[] = [];
// transparent, so they are drawn in the last list, after the grid, and on top of everything
const mark = new THREE.MeshBasicMaterial({ color: themed('--accent-deep'), depthTest: false, transparent: true }), dot = new THREE.SphereGeometry(1, 16, 8);
const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: themed('--accent-deep'), depthTest: false, transparent: true }));
line.renderOrder = 10;
overlay.add(line);

const showing = (o: THREE.Object3D | null): boolean => !o || o.visible && showing(o.parent);
/** The nearest shown surface under a screen point, in the world; snapped to a corner of the hit triangle within 10 px. */
function under(at: THREE.Vector2): THREE.Vector3 | undefined {
  ray.setFromCamera(at, camera);
  const seam = mirrorX(), tries: [THREE.Ray, boolean][] = [[ray.ray.clone(), false]];
  if (seam !== undefined) { const r = ray.ray.clone(); r.origin.x = 2 * seam - r.origin.x; r.direction.x *= -1; tries.push([r, true]); }   // the left hand, as the mirror of the right
  let best: { d: number; p: THREE.Vector3; corners: THREE.Vector3[] } | undefined;
  for (const [r, flip] of tries) {
    ray.ray.copy(r);
    const got = posed(flip, () => {                                             // as this hand's pass shows it: the left half's own case and caps
      const hit = ray.intersectObject(model, true).find(h => (h.object as THREE.Mesh).isMesh && showing(h.object) && ((h.object as THREE.Mesh).material as THREE.Material).visible);
      if (!hit) return;
      const pos = (hit.object as THREE.Mesh).geometry.attributes.position, f = hit.face!, back = (p: THREE.Vector3) => flip ? p.setX(2 * seam! - p.x) : p;
      return { d: hit.distance, p: back(hit.point.clone()), corners: [f.a, f.b, f.c].map(i => back(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld))) };
    });
    if (got && (!best || got.d < best.d)) best = got;
  }
  if (!best) return;
  const px = (p: THREE.Vector3) => { const s = p.clone().project(camera); return new THREE.Vector2(s.x * canvas.clientWidth / 2, s.y * canvas.clientHeight / 2); };
  const me = px(best.p), corner = best.corners.sort((a, b) => px(a).distanceTo(me) - px(b).distanceTo(me))[0];
  return px(corner).distanceTo(me) < 10 ? corner : best.p;
}

function redraw() {
  overlay.children.filter(o => o !== line).forEach(o => overlay.remove(o));
  for (const p of points) { const m = new THREE.Mesh(dot, mark); m.position.copy(p); m.renderOrder = 10; overlay.add(m); }
  line.geometry.dispose();
  line.geometry = new THREE.BufferGeometry().setFromPoints(points.length === 2 ? points : []);
  label.hidden = points.length < 2;
  if (points.length === 2) {
    const d = points[1].clone().sub(points[0]), abs = [d.x, d.y, d.z].map(v => Math.abs(v).toFixed(1));
    label.innerHTML = `<b>${d.length().toFixed(1)} mm</b><span>x ${abs[0]} · y ${abs[1]} · z ${abs[2]}</span>`;
  }
  draw();
}
// the label rides the middle of the line; the marks keep the same size on screen
onFrame.push(() => {
  const size = camera instanceof THREE.PerspectiveCamera ? camera.position.distanceTo(points[0] ?? camera.position) * 0.004 : (camera.top - camera.bottom) / camera.zoom * 0.004;
  overlay.children.forEach(o => { if (o !== line) o.scale.setScalar(Math.max(size, 0.3)); });
  if (points.length < 2) return;
  const s = points[0].clone().add(points[1]).multiplyScalar(0.5).project(camera);
  Object.assign(label.style, { left: `${(s.x + 1) / 2 * canvas.clientWidth}px`, top: `${(1 - s.y) / 2 * canvas.clientHeight}px` });
});

export function clear() { points.length = 0; redraw(); }
/** A click on the canvas while measuring: a first point, a second, then a new pair. */
export function pick(e: PointerEvent) {
  const box = canvas.getBoundingClientRect(), p = under(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2));
  if (!p) return;
  if (points.length === 2) points.length = 0;
  points.push(p); redraw();
}
