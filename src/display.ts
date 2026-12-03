// How the model is drawn: display mode, which bodies show and how see-through, light, backdrop, grid, section planes, exploded view,
// turntable. The lasting choices are kept in this browser (not in the design link); a section and the explode are for the moment.
import * as THREE from 'three';
import { S, parts } from './state';
import { BODIES, type Body, caps, draw, explode, grid, ink, inkLeft, inkRight, onPaint, render, renderer, restyle, shown, sky, sun, under } from './view';
import { orbit, project } from './camera';

export const MODES = { edges: 'Shaded + edges', shaded: 'Shaded', xray: 'X-ray', hidden: 'Hidden line', lines: 'Edges only', wire: 'Wireframe' };
export const LIGHTS = { studio: 'Studio', soft: 'Soft', raking: 'Raking (shows relief)', top: 'Overhead' };
export const BACKDROPS = { page: 'Page', dark: 'Dark', light: 'Light', white: 'White' };
/** [sun intensity, sun position, light from below, sky] per light. */
const RIGS: Record<keyof typeof LIGHTS, [number, number[], number, number]> = {
  studio: [2.2, [-150, -250, 400], 0.9, 1.6], soft: [0.9, [-150, -250, 400], 0.6, 2.6], raking: [3.2, [-400, -60, 90], 0.4, 0.9], top: [2.4, [0, -1, 500], 0.5, 1.4],
};
const DEFAULT = {
  mode: 'edges' as keyof typeof MODES, ortho: false, light: 'studio' as keyof typeof LIGHTS, bright: 1, backdrop: 'page' as keyof typeof BACKDROPS, grid: true, spin: false,
  show: { ...shown }, alpha: { case: 1, bottom: 1, base: 1, pcb: 1, caps: 1, parts: 1 } as Record<Body, number>,
};
export type View = typeof DEFAULT;
const KEY = 'kbgen.view';
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();
/** The lasting settings, this browser's. */
export const V: View = { ...DEFAULT, ...kept, show: { ...DEFAULT.show, ...kept.show }, alpha: { ...DEFAULT.alpha, ...kept.alpha } };
/** For the moment only: section planes per axis (on, where in mm, keep the other side) and how far the pieces are pulled apart. */
export const cut = { x: { on: false, at: 0, flip: false }, y: { on: false, at: 0, flip: false }, z: { on: false, at: 0, flip: false } }, pulled = { mm: 0 };
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

const backdrop = () => ({ page: getComputedStyle(document.body).backgroundColor, dark: '#17181a', light: '#e9e7e2', white: '#ffffff' })[V.backdrop];
/** The paints of one body as it is now: caps and parts come and go. */
function paintsOf(b: Body): THREE.Material[] {
  if (b === 'caps') { const out = new Set<THREE.Material>(); caps.traverse(o => { const m = (o as THREE.Mesh).material; if (m && o !== caps) out.add(m as THREE.Material); }); return [...out]; }
  if (b === 'parts') return [...new Set(parts.map(q => q.mesh.material as THREE.Material))];
  return BODIES[b].paints;
}

/** One paint as the mode and its body's see-through say. Its own colour, glow and opacity are remembered the first time. */
function style(m: THREE.Material, alpha: number, planes: THREE.Plane[], face: THREE.Color) {
  const u = m.userData;
  u.base ??= { opacity: m.opacity, transparent: m.transparent, emissive: (m as THREE.MeshStandardMaterial).emissive?.getHex(), glow: (m as THREE.MeshStandardMaterial).emissiveIntensity };
  const a = u.base.opacity * alpha * (V.mode === 'xray' ? 0.28 : 1);
  Object.assign(m, { opacity: a, transparent: u.base.transparent || a < 1, depthWrite: a >= 1, clippingPlanes: planes, side: planes.length ? THREE.DoubleSide : m.userData.side ?? THREE.FrontSide, visible: V.mode !== 'lines', needsUpdate: true });
  if (m instanceof THREE.MeshStandardMaterial) {
    m.wireframe = V.mode === 'wire';
    const flat = V.mode === 'hidden';                                     // hidden line: every face the backdrop's colour, unlit, so only the edges read
    m.color.set(flat ? 0x000000 : u.color); m.emissive.set(flat ? face : u.base.emissive ?? 0); m.emissiveIntensity = flat ? 1 : u.base.glow ?? 1;
  }
}

/** Put every setting on the scene, and draw. */
export function apply() {
  Object.assign(shown, V.show);
  // which side stays by default: the one the usual look sees the cut from (x from the right, y from the front, z from above)
  const planes = (Object.keys(cut) as (keyof typeof cut)[]).filter(k => cut[k].on).map(k => { const keep = (k === 'y' ? 1 : -1) * (cut[k].flip ? -1 : 1); return new THREE.Plane(AXES[k].clone().multiplyScalar(keep), -keep * cut[k].at); });
  const face = new THREE.Color(backdrop());
  for (const b of Object.keys(BODIES) as Body[]) {
    const held = b === 'case' && !!S.picked;                             // the case is glass while a part is in hand
    for (const m of paintsOf(b)) style(m, held ? Math.min(V.alpha[b], 0.22) : V.alpha[b], planes, face);
  }
  for (const m of [ink, inkRight, inkLeft]) Object.assign(m, { clippingPlanes: planes });
  ink.visible = V.mode !== 'shaded' && V.mode !== 'wire';
  ink.opacity = V.mode === 'hidden' || V.mode === 'lines' ? 0.85 : 0.4;
  ink.color.set((V.mode === 'lines' || V.mode === 'hidden') && face.getHSL({ h: 0, s: 0, l: 0 }).l < 0.5 ? 0xd8d6d0 : 0x000000);   // line drawings on a dark backdrop: light lines
  const [s, at, u, k] = RIGS[V.light];
  sun.intensity = s * V.bright; sun.position.fromArray(at); under.intensity = u * V.bright; sky.intensity = k * V.bright;
  renderer.setClearColor(face, V.backdrop === 'page' ? 0 : 1);
  grid.visible = V.grid;
  project(V.ortho);
  explode(pulled.mm);
  spin();
  localStorage.setItem(KEY, JSON.stringify(V));
  draw();
}
/** A paint made later (a cap, a part) starts out styled like the rest. */
onPaint.push(() => queueMicrotask(apply));
restyle.now = apply;

// turntable: turns while asked, and never for someone whose system asks for less motion
const still = matchMedia('(prefers-reduced-motion: reduce)');
let turning = false;
function spin() {
  orbit.autoRotate = V.spin && !still.matches;
  if (!orbit.autoRotate || turning) return;
  turning = true;
  const step = () => { if (!orbit.autoRotate) { turning = false; return; } orbit.update(); render(); requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
still.addEventListener('change', spin);

export function reset() { Object.assign(V, structuredClone(DEFAULT)); for (const c of Object.values(cut)) c.on = false; pulled.mm = 0; apply(); }
