// The view: one three scene, drawn only when something changed. The generator builds the right hand; the left is the same scene drawn
// a second time, mirrored about x = seam.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { Mesh } from './geom';
import { $, S, parts, type Built, whole } from './state';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
export const canvas = $<HTMLCanvasElement>('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
camera.position.set(0, -330, 270);                         // square on from the front: the two halves sit even about the middle
export const paint = (color: number, o = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...o });
const body = new THREE.Mesh(new THREE.BufferGeometry(), paint(0xd9d3c6)), bottom = new THREE.Mesh(new THREE.BufferGeometry(), paint(0x7d838c));
// the left half's own case, for when a part sits in one half only: drawn in the mirror pass in place of the right one
const bodyL = new THREE.Mesh(new THREE.BufferGeometry(), body.material), bottomL = new THREE.Mesh(new THREE.BufferGeometry(), bottom.material);
// the hinged tenting base and its stand stay on the desk, the stand swung about its pivot in the base; an own pair for the left half too
const tentBase = new THREE.Mesh(new THREE.BufferGeometry(), paint(0x55606b)), flap = new THREE.Mesh(new THREE.BufferGeometry(), paint(0xb4531a));
const tentBaseL = new THREE.Mesh(new THREE.BufferGeometry(), tentBase.material), flapL = new THREE.Mesh(new THREE.BufferGeometry(), flap.material);
for (const f of [flap, flapL]) f.matrixAutoUpdate = false;
const board = new THREE.Mesh(new THREE.BufferGeometry(), paint(0x2f6f3a));     // the board's own PCB, when it is built on one
let baseOn = true, caseOn = true;
/** plate: the plate frame, where keys and parts live. caps: the keycaps on it. */
export const plate = new THREE.Group(), caps = new THREE.Group();
plate.matrixAutoUpdate = false;
plate.add(caps);
/** Legend paints, one per hand: each is only visible in its own hand's pass, so the left hand reads the right way round. */
export const inkRight = new THREE.MeshBasicMaterial({ color: 0xf2efe6 }), inkLeft = new THREE.MeshBasicMaterial({ color: 0xf2efe6, side: THREE.DoubleSide, visible: false });
const ink = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 });
for (const m of [body, bottom, bodyL, bottomL, tentBase, tentBaseL, flap, flapL, board]) m.add(new THREE.LineSegments(new THREE.BufferGeometry(), ink));        // crease lines: reads as a part, not a blob
const grid = new THREE.GridHelper(600, 60, 0x888888, 0x888888);
grid.rotateX(Math.PI / 2); grid.position.z = -2;
Object.assign(grid.material, { transparent: true, opacity: 0.25 });
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-150, -250, 400);
const half = new THREE.Group(), lifted = new THREE.Group();      // one hand; what tents on the hinge
lifted.matrixAutoUpdate = false;
lifted.add(body, bottom, bodyL, bottomL, plate, board);
half.add(lifted, tentBase, tentBaseL, flap, flapL);
let seam = 0;
const under = new THREE.DirectionalLight(0xffffff, 0.9);           // a weak light from below: the Under view shows the bottom plate, base and stand, not a silhouette
under.position.set(100, 150, -400);
scene.add(half, grid, sun, under, new THREE.HemisphereLight(0xffffff, 0x50525a, 1.6));

const pose = $<HTMLSelectElement>('#pose'), xray = $<HTMLInputElement>('#xray'), orbit = new OrbitControls(camera, canvas);
/** The handle on the part in hand: 1 mm and 15 degree steps. */
export const gizmo = new TransformControls(camera, canvas);
gizmo.setSpace('local'); gizmo.setSize(0.7); gizmo.setTranslationSnap(1); gizmo.setRotationSnap(Math.PI / 12);
const handle = gizmo.getHelper();
scene.add(handle);

let queued = false;
export function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * devicePixelRatio) || canvas.height !== Math.round(h * devicePixelRatio)) {
      renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    const L = S.last?.left, hand = (left: boolean) => {             // which case, plate and parts this pass shows
      const own = !!(left && L);                                     // this pass draws the left half's own build
      body.visible = !own && caseOn; bottom.visible = !own && baseOn; bodyL.visible = own && caseOn; bottomL.visible = own && baseOn;
      board.visible = !!(own ? L : S.last)?.pcb;
      const h = (own ? L : S.last)?.hinge, at = h && pose.selectedIndex > 0 ? h.poses[pose.selectedIndex - 1] : [0, 0];   // the tent step on show: the case turned on the hinge, the stand swung out
      tentBase.visible = !own && !!h && baseOn; tentBaseL.visible = own && !!h && baseOn; flap.visible = !own && !!h && baseOn; flapL.visible = own && !!h && baseOn;
      if (h) { lifted.matrix.copy(about(h.axis, at[0])); for (const f of [flap, flapL]) f.matrix.copy(about(h.pivot, at[1])); } else lifted.matrix.identity();
      lifted.matrixWorldNeedsUpdate = true;
      if (S.last) { plate.matrix.fromArray(left && L ? L.plate : S.last.plate); plate.matrixWorldNeedsUpdate = true; }
      for (const q of parts) q.mesh.visible = left ? q.side !== 1 : q.side !== 2 || q === S.picked;       // a left-only part still shows on the right while it is in hand
    };
    if (!whole()) {                                                             // the left hand first, so the world is left un-mirrored for picking
      const shown = handle.visible;
      hand(true);
      half.scale.x = -1; half.position.x = 2 * seam; inkRight.visible = grid.visible = handle.visible = false; inkLeft.visible = true;
      renderer.render(scene, camera);
      half.scale.x = 1; half.position.x = 0; inkRight.visible = grid.visible = true; inkLeft.visible = false; handle.visible = shown;
      renderer.autoClear = false;
    }
    hand(false);
    renderer.render(scene, camera);
    renderer.autoClear = true;
  });
}
orbit.addEventListener('change', draw);
gizmo.addEventListener('change', draw);
gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });
new ResizeObserver(draw).observe(canvas);

/** The crease lines of a mesh: every edge whose two faces meet at more than 25 degrees. Not three's EdgesGeometry, because the booleans leave
 *  steps a millionth of a mm tall between tiles that should be one face, and it draws each as a line. Here vertices within a micron count
 *  as one, the triangles that collapse are dropped, and an edge left with a face on one side only (what those steps leave) is not drawn. */
function creases(m: Mesh, tol = 1e-3) {
  const n = m.pos.length / 3, to = Uint32Array.from({ length: n }, (_, i) => i), byX = [...to].sort((a, b) => m.pos[a * 3] - m.pos[b * 3]);
  const root = (i: number) => { while (to[i] !== i) i = to[i] = to[to[i]]; return i; };
  byX.forEach((a, at) => {
    for (let k = at + 1; k < n && m.pos[byX[k] * 3] - m.pos[a * 3] <= tol; k++) {
      const b = byX[k];
      if (Math.abs(m.pos[a * 3 + 1] - m.pos[b * 3 + 1]) <= tol && Math.abs(m.pos[a * 3 + 2] - m.pos[b * 3 + 2]) <= tol) to[root(b)] = root(a);
    }
  });
  const P = (i: number) => new THREE.Vector3().fromArray(m.pos, i * 3), first = new Map<number, THREE.Vector3>(), lines: number[] = [], cos = Math.cos(25 * Math.PI / 180);
  for (let t = 0; t < m.idx.length; t += 3) {
    const v = [root(m.idx[t]), root(m.idx[t + 1]), root(m.idx[t + 2])];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    const normal = P(v[1]).sub(P(v[0])).cross(P(v[2]).sub(P(v[0])));
    if (normal.length() < 1e-4) continue;                                                             // a sliver: its normal means nothing
    normal.normalize();
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3], key = Math.min(a, b) * n + Math.max(a, b), other = first.get(key);
      if (!other) first.set(key, normal);
      else if (other.dot(normal) < cos) lines.push(...m.pos.subarray(a * 3, a * 3 + 3), ...m.pos.subarray(b * 3, b * 3 + 3));
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
}

function show(target: THREE.Mesh, m: Mesh) {
  target.geometry.dispose();
  target.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(m.pos, 3)).setIndex(new THREE.BufferAttribute(m.idx, 1));
  const lines = target.children[0] as THREE.LineSegments;
  lines.geometry.dispose();
  lines.geometry = creases(m);
}

/** Look at the middle of what is shown, far enough to see it all: from the same side as now, or from a given one. */
function aim(from?: number[]) {
  const to = body.geometry.boundingBox!.getCenter(new THREE.Vector3());
  if (!whole()) to.x = seam;
  if (from) camera.position.copy(orbit.target).add(new THREE.Vector3(...from));
  const reach = body.geometry.boundingBox!.getSize(new THREE.Vector3()).length();   // far enough to see it all: both hands of a keyboard, or one small enclosure up close
  camera.position.sub(orbit.target).setLength(whole() ? Math.max(180, 2.6 * reach) : 640).add(to);
  orbit.target.copy(to); orbit.update();
  S.reframe = false;
}
const LOOKS: Record<string, number[]> = { top: [0, -0.02, 1], front: [0, -1, 0.45], back: [0, 1, 0.45], side: [1, 0, 0.3], under: [0, -0.3, -1] };
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-look]')) b.onclick = () => { if (S.last) aim(LOOKS[b.dataset.look!]); draw(); };

/** A new build on screen. */
export function showBuilt(r: Built) {
  show(body, r.body); show(bottom, r.bottom);
  if (r.left) { show(bodyL, r.left.body); show(bottomL, r.left.bottom); }
  if (r.pcb) show(board, r.pcb);
  if (r.tentBase) { show(tentBase, r.tentBase); show(flap, r.flap!); }
  if (r.left?.tentBase) { show(tentBaseL, r.left.tentBase); show(flapL, r.left.flap!); }
  const was = pose.value;                                          // the tent steps on offer: flat, then each of this build's
  pose.replaceChildren(new Option('Flat'), ...(r.hinge?.poses ?? []).map(([t]) => new Option(`${t}°`)));
  pose.value = [...pose.options].some(o => o.value === was) ? was : 'Flat';
  pose.disabled = !r.hinge;
  grid.position.z = -S.p.floor;
  body.geometry.computeBoundingBox();
  seam = body.geometry.boundingBox!.min.x - 12;
  if (S.reframe) aim();
}

/** The case is glass while a part is held, or when asked. */
export function glass() { const v = xray.checked || !!S.picked; Object.assign(body.material, { transparent: v, opacity: v ? 0.22 : 1, depthWrite: !v, needsUpdate: true }); }
const toggle = (id: string, on: (v: boolean) => void) => { const box = $<HTMLInputElement>(id); box.onchange = () => { on(box.checked); draw(); }; on(box.checked); };
toggle('#xray', glass);
toggle('#caps', v => { caps.visible = v; });
toggle('#base', v => { baseOn = v; });
toggle('#shell', v => { caseOn = v; });                          // case off: the bottom plate with the parts on it, as it is on the bench before the case goes over
pose.onchange = draw;
/** Turn about a line along y through (x, z). */
function about([x, z]: number[], deg: number) { return new THREE.Matrix4().makeTranslation(x, 0, z).multiply(new THREE.Matrix4().makeRotationY(deg * Math.PI / 180)).multiply(new THREE.Matrix4().makeTranslation(-x, 0, -z)); }
