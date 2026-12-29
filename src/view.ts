// The view: one three scene, drawn only when something changed. The generator builds the right hand; the left is the same scene drawn
// a second time, mirrored about x = seam. How it is drawn (modes, light, section, measure) is display.ts / measure.ts; the eye is camera.ts.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { Mesh } from './geom';
import { $, S, parts, type Built, whole } from './state';
import { LOOKS, bind, camera, frame, orbit, resize, touched } from './camera';

export { camera };
export const canvas = $<HTMLCanvasElement>('#view');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.localClippingEnabled = true;
export const scene = new THREE.Scene();
/** Every surface paint, so a display mode or a section reaches all of them, the ones made later included (caps, parts). */
export const painted = new Set<THREE.MeshStandardMaterial>();
export const onPaint: ((m: THREE.MeshStandardMaterial) => void)[] = [];
export const paint = (color: number, o = {}) => {
  const m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...o });
  m.userData.color = color; painted.add(m); onPaint.forEach(f => f(m));
  return m;
};
/** A colour from the page's theme (index.html :root): the model wears the same flavor as the panels. */
export const themed = (v: string) => new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(v).trim()).getHex();
const body = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--case'))), bottom = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--bottom'))), btnCaps = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--accent-deep')));
// the left half's own case, for when a part sits in one half only: drawn in the mirror pass in place of the right one
const bodyL = new THREE.Mesh(new THREE.BufferGeometry(), body.material), bottomL = new THREE.Mesh(new THREE.BufferGeometry(), bottom.material);
// the hinged tenting base and its stand stay on the desk, the stand swung about its pivot in the base; an own pair for the left half too
const tentBase = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--print'))), flap = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--accent-deep')));
const tentBaseL = new THREE.Mesh(new THREE.BufferGeometry(), tentBase.material), flapL = new THREE.Mesh(new THREE.BufferGeometry(), flap.material);
for (const f of [flap, flapL]) f.matrixAutoUpdate = false;
const board = new THREE.Mesh(new THREE.BufferGeometry(), paint(themed('--pcb')));     // the board's own PCB, when it is built on one
/** plate: the plate frame, where keys and parts live. caps: the keycaps on it. */
export const plate = new THREE.Group(), caps = new THREE.Group();
plate.matrixAutoUpdate = false;
plate.add(caps);
/** Legend paints, one per hand: each is only visible in its own hand's pass, so the left hand reads the right way round. */
export const inkRight = new THREE.MeshBasicMaterial({ color: 0xf2efe6 }), inkLeft = new THREE.MeshBasicMaterial({ color: 0xf2efe6, side: THREE.DoubleSide, visible: false });
/** The crease lines on every printed piece: reads as a part, not a blob. */
export const ink = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 });
for (const m of [body, bottom, bodyL, bottomL, tentBase, tentBaseL, flap, flapL, board, btnCaps]) m.add(new THREE.LineSegments(new THREE.BufferGeometry(), ink));
/** The bodies the display panel lists: which meshes, which paint. Caps and parts paint themselves (caps.ts, parts.ts). */
export const BODIES = {
  case: { label: 'Case', meshes: [body, bodyL, btnCaps], paints: [body.material, btnCaps.material] },
  bottom: { label: 'Bottom plate', meshes: [bottom, bottomL], paints: [bottom.material] },
  base: { label: 'Tent base + stand', meshes: [tentBase, tentBaseL, flap, flapL], paints: [tentBase.material, flap.material] },
  pcb: { label: 'PCB', meshes: [board], paints: [board.material] },
  caps: { label: 'Keycaps', meshes: [caps], paints: [] as THREE.Material[] },
  parts: { label: 'Parts', meshes: [] as THREE.Object3D[], paints: [] as THREE.Material[] },
};
export type Body = keyof typeof BODIES;
/** What the person has switched on. */
export const shown: Record<Body, boolean> = { case: true, bottom: true, base: true, pcb: true, caps: true, parts: true };
export const grid = new THREE.GridHelper(600, 60, themed('--grid'), themed('--grid'));
grid.rotateX(Math.PI / 2); grid.position.z = -2;
Object.assign(grid.material, { transparent: true, opacity: 0.25 });
export const sun = new THREE.DirectionalLight(0xffffff, 2.2), under = new THREE.DirectionalLight(0xffffff, 0.9), sky = new THREE.HemisphereLight(0xffffff, 0x50525a, 1.6);
sun.position.set(-150, -250, 400);
under.position.set(100, 150, -400);                // a weak light from below: the Under view shows the bottom plate, base and stand, not a silhouette
const half = new THREE.Group(), lifted = new THREE.Group();      // one hand; what tents on the hinge
lifted.matrixAutoUpdate = false;
lifted.add(body, bottom, bodyL, bottomL, plate, board, btnCaps);
half.add(lifted, tentBase, tentBaseL, flap, flapL);
/** What is drawn but is not the model: the measure marks (measure.ts). Drawn once, un-mirrored. */
export const overlay = new THREE.Group();
let seam = 0;
/** The model as built (the right hand), and the x the left hand is mirrored about (none for a one-piece board). */
export const model = half, mirrorX = () => whole() ? undefined : seam;
scene.add(half, grid, sun, under, sky, overlay);

const pose = $<HTMLSelectElement>('#pose');
bind(canvas, () => draw());
/** The handle on the part in hand: 1 mm and 15 degree steps. */
export const gizmo = new TransformControls(camera, canvas);
gizmo.setSpace('local'); gizmo.setSize(0.7); gizmo.setTranslationSnap(1); gizmo.setRotationSnap(Math.PI / 12);
const handle = gizmo.getHelper();
scene.add(handle);
/** Run before each frame (the measure label follows the model). */
export const onFrame: (() => void)[] = [];
/** Run as each hand's pass is set up (left: the mirror pass): what differs between the hands, such as a key held down in one (press.ts). */
export const onHand: ((left: boolean) => void)[] = [];

/** Lift the pieces apart, mm: the case and PCB up, the caps up twice as far, the tent base down. */
export function explode(e: number) {
  for (const m of [body, bodyL, board]) m.position.z = e;
  caps.position.z = btnCaps.position.z = 2 * e;
  for (const m of [tentBase, tentBaseL]) m.position.z = -e;
  draw();
}

/** Which case, plate and parts this pass shows. */
function hand(left: boolean) {
  const L = S.last?.left, own = !!(left && L);                          // this pass draws the left half's own build
  body.visible = !own && shown.case; bottom.visible = !own && shown.bottom; bodyL.visible = own && shown.case; bottomL.visible = own && shown.bottom;
  btnCaps.visible = !own && !!S.last?.caps && shown.case;
  board.visible = !!(own ? L : S.last)?.pcb && shown.pcb;
  caps.visible = shown.caps;
  for (const c of caps.children) c.visible = c.userData.left === undefined || c.userData.left === left;   // a hand's own caps (caps.ts) only in its own pass
  const h = (own ? L : S.last)?.hinge, at = h && pose.selectedIndex > 0 ? h.poses[pose.selectedIndex - 1] : [0, 0];   // the tent step on show: the case turned on the hinge, the stand swung out
  const base = shown.base && !!h;
  tentBase.visible = flap.visible = !own && base; tentBaseL.visible = flapL.visible = own && base;
  if (h) { lifted.matrix.copy(about(h.axis, at[0])); for (const f of [flap, flapL]) f.matrix.copy(about(h.pivot, at[1])); } else lifted.matrix.identity();
  lifted.matrixWorldNeedsUpdate = true;
  if (S.last) { plate.matrix.fromArray(left && L ? L.plate : S.last.plate); plate.matrixWorldNeedsUpdate = true; }
  for (const q of parts) q.mesh.visible = shown.parts && (left ? q.side !== 1 : q.side !== 2 || q === S.picked);   // a left-only part still shows on the right while it is in hand
  onHand.forEach(f => f(left));
}

/** Run fn on the scene as one hand's pass draws it (the left: its own case, caps, plate lift and parts, still unmirrored), then put it back
 *  as the last pass leaves it (the right). Anything that reads the scene for one hand (fit, picking, measuring) goes through here. */
export function posed<T>(left: boolean, fn: () => T): T {
  hand(left); half.updateMatrixWorld(true);
  const r = fn();
  hand(false); half.updateMatrixWorld(true);
  return r;
}
/** Everything shown, in the world: the right hand as built, and the left as its own pass mirrored about the seam. */
export function bounds() {
  const box = new THREE.Box3();
  for (const left of whole() ? [false] : [false, true]) posed(left, () => half.traverseVisible(o => {
    const g = (o as THREE.Mesh).geometry;
    if (!(o as THREE.Mesh).isMesh || !g?.attributes.position?.count) return;
    g.boundingBox ?? g.computeBoundingBox();
    const b = g.boundingBox!.clone().applyMatrix4(o.matrixWorld);
    box.union(left ? b.set(new THREE.Vector3(2 * seam - b.max.x, b.min.y, b.min.z), new THREE.Vector3(2 * seam - b.min.x, b.max.y, b.max.z)) : b);
  }));
  return box;
}

// framing: a new layout is framed once; until the person first touches the page every build is framed again (parts and caps arrive late)
let fit: number[] | undefined | null = null, fresh = true;
for (const e of ['pointerdown', 'keydown', 'wheel'] as const) addEventListener(e, () => { fresh = false; }, { once: true, capture: true });
/** Frame everything at the next frame, from a look (or from where the camera is). */
export const aim = (from?: number[]) => { fit = from; draw(); };

/** Draw now (a screenshot needs the picture in the buffer when it reads it). */
export function render() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * devicePixelRatio) || canvas.height !== Math.round(h * devicePixelRatio)) {
    renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h, false);
    resize(w, h);
    if (fresh && S.last) fit ??= undefined;
  }
  if (fit !== null && S.last) { frame(bounds(), fit); fit = null; }
  gizmo.camera = camera;
  onFrame.forEach(f => f());
  if (!whole()) {                                                             // the left hand first, so the world is left un-mirrored for picking
    const was = [handle.visible, overlay.visible, grid.visible];
    hand(true);
    half.scale.x = -1; half.position.x = 2 * seam; inkRight.visible = grid.visible = handle.visible = overlay.visible = false; inkLeft.visible = true;
    renderer.render(scene, camera);
    half.scale.x = 1; half.position.x = 0; inkRight.visible = true; inkLeft.visible = false; [handle.visible, overlay.visible, grid.visible] = was;
    renderer.autoClear = false;
  }
  hand(false);
  renderer.render(scene, camera);
  renderer.autoClear = true;
}
let queued = false;
export function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}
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

function show(target: THREE.Mesh, m: Mesh, smooth = false) {
  target.geometry.dispose();
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(m.pos, 3)).setIndex(new THREE.BufferAttribute(m.idx, 1));
  // a curve is shaded as a curve: faces that meet at under 25 degrees share a normal (poly's facets stay flat)
  if (smooth) { target.geometry = toCreasedNormals(g, 25 * Math.PI / 180); g.dispose(); } else target.geometry = g;
  const mat = target.material as THREE.MeshStandardMaterial, flat = !smooth;
  if (mat.flatShading !== undefined && mat.flatShading !== flat) { mat.flatShading = flat; mat.needsUpdate = true; }
  const lines = target.children[0] as THREE.LineSegments;
  lines.geometry.dispose();
  lines.geometry = creases(m);
}

/** A new build on screen. */
export function showBuilt(r: Built) {
  const sm = !!r.smooth;
  show(body, r.body, sm); show(bottom, r.bottom, sm);
  if (r.caps) show(btnCaps, r.caps);
  if (r.left) { show(bodyL, r.left.body, sm); show(bottomL, r.left.bottom, sm); }
  if (r.pcb) show(board, r.pcb);
  if (r.tentBase) { show(tentBase, r.tentBase, sm); show(flap, r.flap!, sm); }
  if (r.left?.tentBase) { show(tentBaseL, r.left.tentBase, sm); show(flapL, r.left.flap!, sm); }
  const poses = (r.hinge ?? r.left?.hinge)?.poses ?? [], was = pose.value;   // the tent steps on offer: flat, then each of this build's
  pose.replaceChildren(new Option('Flat'), ...poses.map(([t]) => new Option(`${t}°`)));
  pose.value = [...pose.options].some(o => o.value === was) ? was : 'Flat';
  pose.disabled = !poses.length;
  body.geometry.computeBoundingBox();
  const b = body.geometry.boundingBox!;
  bodyL.geometry.computeBoundingBox();
  seam = Math.min(b.min.x, r.left ? bodyL.geometry.boundingBox!.min.x : b.min.x) - 12;   // the left hand is the right mirrored about here, clear of both halves' inner edges
  grid.position.set(whole() ? (b.min.x + b.max.x) / 2 : seam, (b.min.y + b.max.y) / 2, -S.p.floor);   // the desk centred under the board: a split one about its seam
  if (S.reframe) { aim(LOOKS.iso); S.reframe = false; } else if (fresh && !touched) aim();
}

/** Restyle after the part in hand changed: display.ts sets it (the case turns to glass while a part is held). */
export const restyle = { now: () => {} };
export const glass = () => restyle.now();
pose.onchange = draw;
/** Turn about a line along y through (x, z). */
function about([x, z]: number[], deg: number) { return new THREE.Matrix4().makeTranslation(x, 0, z).multiply(new THREE.Matrix4().makeRotationY(deg * Math.PI / 180)).multiply(new THREE.Matrix4().makeTranslation(-x, 0, -z)); }
