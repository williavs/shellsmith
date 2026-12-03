// The eye: a perspective and an orthographic camera sharing one orbit, and framing what is shown so all of it fits the canvas.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const persp = new THREE.PerspectiveCamera(35, 1, 1, 8000), ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -8000, 8000);
persp.position.set(0, -330, 270);
/** The camera in use: a live binding, it changes when the projection does. */
export let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = persp;
export let orbit: OrbitControls;
/** Where each look comes from, as a direction from the target. iso: the opening view, square on from the front so the halves sit even. */
export const LOOKS: Record<string, number[]> = { iso: [0, -1, 0.82], top: [0, -0.001, 1], front: [0, -1, 0.05], back: [0, 1, 0.05], left: [-1, 0, 0.05], right: [1, 0, 0.05], under: [0, -0.001, -1] };
/** Set by the person moving the camera: until then every new build is framed again (late parts, the canvas settling). */
export let touched = false;

export function bind(canvas: HTMLCanvasElement, changed: () => void) {
  orbit = new OrbitControls(camera, canvas);
  orbit.addEventListener('change', changed);
  orbit.addEventListener('start', () => { touched = true; });
}

/** Match the canvas: the perspective's aspect, the orthographic frustum (its height kept). */
export function resize(w: number, h: number) {
  persp.aspect = w / h; persp.updateProjectionMatrix();
  const half = (ortho.top - ortho.bottom) / 2;
  Object.assign(ortho, { left: -half * w / h, right: half * w / h }); ortho.updateProjectionMatrix();
}

/** Switch projection, keeping the view: the orthographic height is what the perspective saw at the target. */
export function project(orthographic: boolean) {
  if (orthographic === (camera === ortho)) return;
  const d = persp.position.distanceTo(orbit.target), aspect = persp.aspect;
  if (orthographic) {
    const half = d * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)) / persp.zoom;
    Object.assign(ortho, { top: half, bottom: -half, left: -half * aspect, right: half * aspect, zoom: 1 });
    ortho.position.copy(persp.position); ortho.quaternion.copy(persp.quaternion); ortho.updateProjectionMatrix();
    camera = ortho;
  } else {
    const half = (ortho.top / ortho.zoom), dist = half / Math.tan(THREE.MathUtils.degToRad(persp.fov / 2));
    persp.position.copy(ortho.position).sub(orbit.target).setLength(dist).add(orbit.target);
    camera = persp;
  }
  orbit.object = camera; orbit.update();
}

/** Frame a box: look at its middle from `from` (or from where the camera is now) at the distance (or zoom) where every corner is in view. */
export function frame(box: THREE.Box3, from?: number[], margin = 1.12) {
  if (box.isEmpty()) return;
  const to = box.getCenter(new THREE.Vector3()), dir = from ? new THREE.Vector3(...from).normalize() : camera.position.clone().sub(orbit.target).normalize();
  // the camera's own axes looking along -dir, then each corner in them: across, up, and toward the camera
  const back = dir.clone(), up = Math.abs(dir.z) > 0.999 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const across = up.clone().cross(back).normalize(), upward = back.clone().cross(across);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(to))
    .map(c => [c.dot(across), c.dot(upward), c.dot(back)]);
  const aspect = persp.aspect, tanV = Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)), tanH = tanV * aspect;
  // perspective: far enough that each corner, nearer or farther than the middle, still falls inside the frustum
  const dist = Math.max(...corners.map(([x, y, z]) => z + margin * Math.max(Math.abs(x) / tanH, Math.abs(y) / tanV)));
  orbit.target.copy(to);
  persp.position.copy(to).addScaledVector(dir, dist); persp.zoom = 1; persp.updateProjectionMatrix();
  const half = margin * Math.max(...corners.map(([x, y]) => Math.max(Math.abs(y), Math.abs(x) / aspect)));
  Object.assign(ortho, { top: half, bottom: -half, left: -half * aspect, right: half * aspect, zoom: 1 });
  ortho.position.copy(to).addScaledVector(dir, Math.max(dist, 1000)); ortho.updateProjectionMatrix();
  orbit.update();
  touched = false;
}
