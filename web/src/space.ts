// 3D view: sessions as planets in clusters by state, subagents as moons, an auto-framing camera.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = (s: string): any => document.querySelector(s);
const MODEL = { opus: '#7F77DD', sonnet: '#1D9E75', haiku: '#D85A30', fable: '#D4537E', unknown: '#888780' };
const CAT = { read: 0x378ADD, edit: 0xF0A92C, run: 0x6BC22F, web: 0xE0559F, agent: 0xd8d6cf, other: 0xa5a39c, think: 0x77756f, text: 0x5DCAA5 };
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const ENTRY = { 'claude-desktop': 'Застосунок Claude', cli: 'Термінал', 'claude-vscode': 'VS Code', 'sdk-cli': 'Headless', 'sdk-ts': 'Agent SDK', 'sdk-py': 'Agent SDK' };
// session states -> look and zone
const ST = {
  perm: { sym: '!', color: '#E24B4A', text: 'чекає дозволу', zone: 'urgent' },
  ask: { sym: '?', color: '#378ADD', text: 'ставить запитання', zone: 'urgent' },
  reply: { sym: '…', color: '#D9971C', text: 'чекає відповіді в панелі', zone: 'urgent' },
  busy: { color: '#2f9e5b', text: 'працює', zone: 'busy' },
  wait: { sym: '…', color: '#B98A2E', text: 'чекає на повідомлення', zone: 'wait' },
  gone: { color: '#6a6964', text: 'процес закрито', zone: 'gone' },
};
const ZONES = [
  { key: 'urgent', title: 'Потрібна твоя відповідь', color: '#E24B4A' },
  { key: 'busy', title: 'Працюють', color: '#2f9e5b' },
  { key: 'wait', title: 'Чекають на повідомлення', color: '#B98A2E' },
  { key: 'gone', title: 'Нещодавно закриті', color: '#6a6964' },
];
const family = (m: string | null | undefined): string => { m = (m || '').toLowerCase(); return ['opus', 'sonnet', 'haiku', 'fable'].find(f => m.includes(f)) || 'unknown'; };
const mcss = (m: string | null | undefined): string => MODEL[family(m)];
const mname = (m: string | null | undefined): string => m ? m.replace(/^claude-/, '') : 'модель ?';
function el(tag: string, cls?: string | null, text?: unknown): any { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; }
function actionText(a: any): string { return a && a.action ? a.action.tool + (a.action.detail ? ' · ' + a.action.detail : '') : ''; }
function stateOf(s: any): string { const h = s.hooks; if (s.live && h && h.perm) return 'perm'; if (s.live && h && h.ask) return 'ask'; if (h && h.awaiting) return 'reply'; return s.busy ? 'busy' : s.live ? 'wait' : 'gone'; }
function attnText(s: any, st: string): string {
  const h = s.hooks;
  if (st === 'perm') return ((h.perm.tool || '') + ' ' + (h.perm.input || h.perm.message || '')).trim();
  if (st === 'ask') return h.ask.questions.map(q => q.question).join(' · ');
  if (st === 'reply') return 'Claude закінчив хід і чекає відповіді в панелі';
  if (st === 'wait') return s.lastPrompt ? 'Завершив хід. Останнє: ' + s.lastPrompt : 'Завершив хід';
  return '';
}
function open2d(id: string): void { location.href = '/?s=' + encodeURIComponent(id); }
function effortBars(e: string | null | undefined): any { const w = el('span', 'eff'); const n = EFFORTS.indexOf(e) + 1; for (let i = 1; i <= 5; i++) w.append(el('i', i <= n ? 'f' : '')); return w; }
const TAU = Math.PI * 2;
const lerpAngle = (a: number, b: number, k: number): number => a + ((((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI) * k;

// ---------- renderer ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
catch (e) { $('#err').style.display = 'flex'; $('#err').textContent = 'WebGL недоступний у цьому браузері. Відкрий 2D вигляд.'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
$('#stage').append(renderer.domElement);
const labels = new CSS2DRenderer({ element: $('#labels') });
labels.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060d);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 3000);
camera.position.set(0, 50, 45);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.minDistance = 8; controls.maxDistance = 600; controls.maxPolarAngle = Math.PI * 0.47;

scene.add(new THREE.HemisphereLight(0xc8d0ff, 0x2a2238, 1.2));
scene.add(new THREE.AmbientLight(0xffffff, 0.25));
const key = new THREE.DirectionalLight(0xffffff, 1.3); key.position.set(12, 30, 24); scene.add(key);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.62, 0.55, 0.36));
composer.addPass(new OutputPass());

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
  measureSafe(); layout();
});

// ---------- shared resources ----------
const CORE_R = 1.8, H = 2.3, R0 = 4.5, DR = 1.5, MIN_FR = 3.5, MOON_GAP = 1.55;
const GEO = {
  core: new THREE.SphereGeometry(CORE_R, 48, 32),
  moon: new THREE.SphereGeometry(0.42, 24, 16),
  kid: new THREE.SphereGeometry(0.2, 16, 12),
  ring: new THREE.RingGeometry(0.94, 1, 96),
  disk: new THREE.CircleGeometry(1, 64),
  column: new THREE.CylinderGeometry(0.3, 1.0, 16, 32, 1, true),
  plate: new THREE.PlaneGeometry(1, 1),
  circle: new THREE.BufferGeometry().setFromPoints(Array.from({ length: 128 }, (_, i) => new THREE.Vector3(Math.cos(i / 128 * TAU), 0, Math.sin(i / 128 * TAU)))),
  square: new THREE.BufferGeometry().setFromPoints([[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([x, z]) => new THREE.Vector3(x, 0, z))),
};
for (const g of Object.values(GEO)) g.userData.shared = true;

const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
function glow(color: THREE.ColorRepresentation, scale: number, opacity = 1): THREE.Sprite {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity }));
  s.scale.setScalar(scale); return s;
}
// backdrop: stars in every direction (the camera looks down, so also below) and far nebulae
{
  const stars = (n: number, size: number, opacity: number, r0: number, r1: number, flat = false) => {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      if (flat) v.set((Math.random() - 0.5) * 900, -25 - Math.random() * 130, (Math.random() - 0.5) * 900);
      else v.randomDirection().multiplyScalar(r0 + Math.random() * (r1 - r0));
      pos.set([v.x, v.y, v.z], i * 3);
      c.setHSL(Math.random() < 0.7 ? 0.58 + Math.random() * 0.1 : 0.07 + Math.random() * 0.07, 0.55, 0.72 + Math.random() * 0.28); col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size, map: glowTex, vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })));
  };
  stars(5000, 2.6, 0.9, 300, 800); stars(500, 6.5, 1, 350, 800); stars(1800, 1.0, 0.8, 0, 0, true);
  for (const [color, x, y, z, sc, op] of [[0x4a2f9a, -260, -190, -180, 620, 0.34], [0x0f5f78, 300, -220, -60, 560, 0.3], [0x7a2360, 40, -240, 280, 520, 0.24], [0x24408f, -120, -200, 320, 480, 0.26], [0x5a2a8a, 380, -160, -340, 420, 0.22]]) {
    const n = glow(color, sc, op); n.position.set(x, y, z); scene.add(n);
  }
}
// greyscale band textures give the planets a gas-giant look; the model colour tints them
const bandTex = [0, 1, 2, 3].map((k) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  let y = 0, seed = 11 + k * 97; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  while (y < 128) { const h = 3 + rnd() * 15; g.fillStyle = `hsl(0,0%,${58 + rnd() * 42}%)`; g.fillRect(0, y, 256, h + 1); y += h; }
  for (let i = 0; i < 420; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.07})`; g.fillRect(rnd() * 256, rnd() * 128, 12 + rnd() * 60, 1 + rnd() * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
});
const badgeTex = new Map();
function badgeTexture(kind: string): THREE.CanvasTexture {
  if (badgeTex.has(kind)) return badgeTex.get(kind);
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = ST[kind].color; g.beginPath(); g.arc(64, 64, 58, 0, TAU); g.fill();
  g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,.9)'; g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 76px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ST[kind].sym, 64, ST[kind].sym === '…' ? 52 : 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; badgeTex.set(kind, t); return t;
}
function disposeTree(obj: any): void {
  obj.traverse((c) => { if (c.element) c.element.remove(); if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose(); if (c.material) c.material.dispose(); });
  if (obj.parent) obj.parent.remove(obj);
}

// ---------- islands: one per session ----------
const islands = new Map();
let seq = 0;

function createIsland(s: any): any {
  const group = new THREE.Group(); group.scale.setScalar(0.01); scene.add(group);
  const color = new THREE.Color(mcss(s.main.model));
  const tex = bandTex[Math.abs([...s.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)) % bandTex.length];
  const coreMat = new THREE.MeshStandardMaterial({ color, map: tex, emissive: color, emissiveMap: tex, emissiveIntensity: 0.3, roughness: 0.55, metalness: 0.05, transparent: true });
  const core = new THREE.Mesh(GEO.core, coreMat); core.position.y = H; core.rotation.z = 0.25; group.add(core);
  const atmo = new THREE.Mesh(GEO.core, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false }));
  atmo.position.y = H; atmo.scale.setScalar(1.16); group.add(atmo);
  const halo = glow(color, 9, 0.3); halo.position.y = H; group.add(halo);
  const rings = new THREE.Group(); rings.position.y = H; rings.rotation.z = 0.18; group.add(rings);
  const pulse = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  pulse.position.y = H; pulse.visible = false; group.add(pulse); // shock wave around a planet that needs an answer
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  badge.position.y = H + 3; badge.renderOrder = 10; badge.visible = false; group.add(badge);
  const guides = new THREE.Group(); guides.position.y = H; group.add(guides);

  const d = el('div', 'isl lod-mid');
  const parts = { d, n: el('div', 'n'), st: el('span', 'st'), m: el('div', 'm'), a: el('div', 'a'), sb: el('div', 'sb') };
  d.append(parts.n, parts.st, parts.m, parts.a, parts.sb);
  const label = new CSS2DObject(d); label.center.set(0.5, 0); group.add(label);

  const I = { id: s.id, group, core, coreMat, atmo, halo, rings, pulse, badge, guides, label, parts,
    moons: new Map(), fr: MIN_FR, ringCount: 0, ringRot: [], target: new THREE.Vector3(), fresh: true, order: s.startedAt || s.main.firstAt || (Date.now() + seq++),
    data: s, state: null, lastSeen: new Map(), lod: 'mid', labelKey: '', runCount: 0, moonLabels: null };
  islands.set(s.id, I);
  return I;
}

function setEffortRings(I: any, effort: string | null, css: string): void {
  if (I.effort === effort && I.ringsCss === css) return;
  I.effort = effort; I.ringsCss = css;
  for (const r of [...I.rings.children]) disposeTree(r);
  const n = EFFORTS.indexOf(effort) + 1;
  for (let k = 0; k < n; k++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(CORE_R + 0.5 + k * 0.3, 0.045, 8, 96), new THREE.MeshBasicMaterial({ color: css, transparent: true, opacity: 0.9 - k * 0.08 }));
    t.rotation.x = Math.PI / 2; I.rings.add(t);
  }
}

function createMoon(I: any, sub: any, parentKey: string | null): any {
  const top = parentKey == null;
  const color = new THREE.Color(mcss(sub.model));
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, roughness: 0.5, transparent: true });
  const mesh = new THREE.Mesh(top ? GEO.moon : GEO.kid, mat);
  (top ? I.group : I.moons.get(parentKey).mesh).add(mesh);
  if (top) mesh.position.set(0, H, 0);
  const halo = glow(color, top ? 2.1 : 1.0, 0.4); mesh.add(halo);
  const m: any = { id: sub.id, parentKey, top, mesh, mat, halo, angle: null, radius: 0, tAngle: 0, tRadius: 0, ring: 0, data: sub };
  if (top) {
    m.beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, H, 0), new THREE.Vector3(0, H, 0)]), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.4 }));
    m.beam.frustumCulled = false; I.group.add(m.beam);
    const d = el('div', 'moonl'); m.lp = { n: el('div', 'n'), a: el('div', 'a') }; d.append(m.lp.n, m.lp.a);
    m.label = new CSS2DObject(d); m.label.center.set(0.5, 0); m.label.visible = false; mesh.add(m.label);
  }
  I.moons.set(sub.id, m);
  return m;
}
function removeMoon(I: any, m: any): void {
  for (const k of [...I.moons.values()]) if (k.parentKey === m.id) removeMoon(I, k);
  if (m.beam) disposeTree(m.beam);
  disposeTree(m.mesh); I.moons.delete(m.id);
}

const ringCap = (r: number): number => Math.floor(TAU * (R0 + r * DR) / MOON_GAP);
function assignSlots(I: any): void {
  const all = [...I.moons.values()];
  const kidsOf = new Map();
  for (const m of all) if (!m.top) { if (!kidsOf.has(m.parentKey)) kidsOf.set(m.parentKey, []); kidsOf.get(m.parentKey).push(m); }
  const tops = all.filter(m => m.top).sort((a, b) => (a.data.firstAt || 0) - (b.data.firstAt || 0) || (a.id < b.id ? -1 : 1));
  const rings = []; let used = 0;
  for (const m of tops) {
    const w = kidsOf.has(m.id) ? 2 : 1;
    if (!rings.length || used + w > ringCap(rings.length - 1)) { rings.push([]); used = 0; }
    rings[rings.length - 1].push([m, w]); used += w;
  }
  rings.forEach((list, r) => {
    const total = list.reduce((n, [, w]) => n + w, 0); let cum = 0;
    for (const [m, w] of list) { m.ring = r; m.tRadius = R0 + r * DR; m.tAngle = (cum + w / 2) / total * TAU + r * 0.4; cum += w; if (m.angle == null) m.angle = m.tAngle; }
  });
  for (const [, kids] of kidsOf) kids.forEach((k, i) => { k.tRadius = 0.85 + Math.min(0.6, kids.length * 0.05); k.tAngle = i / kids.length * TAU; if (k.angle == null) k.angle = k.tAngle; });
  if (I.ringCount !== rings.length) {
    I.ringCount = rings.length;
    for (const g of [...I.guides.children]) disposeTree(g);
    for (let r = 0; r < rings.length; r++) { const c = new THREE.LineLoop(GEO.circle, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.09 })); c.scale.setScalar(R0 + r * DR); I.guides.add(c); }
  }
  I.fr = rings.length ? R0 + (rings.length - 1) * DR + 1.1 : MIN_FR;
}

function updateIsland(I: any, s: any, st: string): void {
  I.data = s;
  const css = mcss(s.main.model), meta = ST[st];
  if (I.model !== s.main.model) { I.model = s.main.model; I.coreMat.color.set(css); I.coreMat.emissive.set(css); I.halo.material.color.set(css); I.atmo.material.color.set(css); }
  setEffortRings(I, s.main.effort, css);
  if (I.state !== st) {
    I.state = st;
    const urgent = meta.zone === 'urgent';
    I.pulse.material.color.set(meta.color);
    I.badge.visible = I.pulse.visible = urgent;
    if (urgent) { I.badge.material.map = badgeTexture(st); I.badge.material.needsUpdate = true; }
    I.coreMat.opacity = st === 'gone' ? 0.35 : 1; I.atmo.visible = st !== 'gone';
    I.parts.d.classList.toggle('gone', st === 'gone');
  }

  // subagents -> moons (children of hidden parents attach to the nearest visible ancestor)
  const want = [], visited = new Set();
  (function walk(parentId, parentKey) {
    for (const x of s.subagents) {
      if (x.parent !== parentId || visited.has(x.id)) continue;
      visited.add(x.id);
      if (x.running || showDone) { want.push([x, parentKey]); walk(x.id, x.id); } else walk(x.id, parentKey);
    }
  })('main', null);
  for (const x of s.subagents) if (!visited.has(x.id) && (x.running || showDone)) want.push([x, null]);
  const keep = new Set(); let run = 0; const byModel = {};
  for (const [x, parentKey] of want) {
    let m = I.moons.get(x.id);
    if (m && m.parentKey !== parentKey) { removeMoon(I, m); m = null; }
    if (!m) m = createMoon(I, x, parentKey);
    m.data = x; keep.add(x.id);
    const c = x.running ? mcss(x.model) : '#55544f';
    m.mat.color.set(c); m.mat.emissive.set(c); m.mat.emissiveIntensity = x.running ? 0.8 : 0.1; m.mat.opacity = x.running ? 1 : 0.5;
    m.halo.visible = x.running;
    if (m.beam) { m.beam.visible = x.running; m.beam.material.color.set(c); }
    if (m.lp) { m.lp.n.textContent = x.type + (x.description ? ' · ' + x.description : ''); m.lp.a.textContent = x.running ? (actionText(x) || 'запускається…') : 'завершено'; }
    if (x.running) { run++; const f = family(x.model); byModel[f] = (byModel[f] || 0) + 1; }
    spawnForNew(I, x.id, x, m.mesh);
  }
  for (const m of [...I.moons.values()]) if (!keep.has(m.id) && I.moons.has(m.id)) removeMoon(I, m);
  I.runCount = run; I.moonLabels = null;
  assignSlots(I);
  I.label.position.set(0, 0, (I.ringCount ? I.fr : CORE_R + 1.2) + 0.3);
  spawnForNew(I, 'main', s.main, I.core);

  // label
  const action = meta.zone === 'urgent' ? attnText(s, st) : st === 'busy' ? actionText(s.main) : '';
  const subs = run ? `субагентів у роботі: ${run} (${Object.entries(byModel).map(([f, n]) => f + '×' + n).join(', ')})` : '';
  const keyStr = [s.name, st, s.main.model, s.main.effort, action, subs].join('|');
  if (keyStr !== I.labelKey) {
    I.labelKey = keyStr; const P = I.parts;
    P.n.textContent = s.name; P.st.textContent = meta.text; P.st.style.background = meta.color;
    P.m.replaceChildren(); const mm = el('span', null, mname(s.main.model)); mm.style.color = css; mm.style.fontWeight = '600';
    P.m.append(mm, effortBars(s.main.effort), document.createTextNode(s.main.effort || '?'));
    P.a.textContent = action; P.a.style.display = action ? '' : 'none';
    P.sb.textContent = subs; P.sb.style.display = subs ? '' : 'none';
  }
}

// ---------- zones and layout ----------
const zoneObj = new Map();
for (const z of ZONES) {
  // a soft cloud in the state's colour under each cluster of sessions
  const plate = new THREE.Mesh(GEO.plate, new THREE.MeshBasicMaterial({ map: glowTex, color: z.color, transparent: true, opacity: z.key === 'gone' ? 0.1 : 0.2, depthWrite: false, blending: THREE.AdditiveBlending }));
  plate.rotation.x = -Math.PI / 2; plate.position.y = -1.2; plate.visible = false; scene.add(plate);
  const border = new THREE.Object3D();
  const d = el('div', 'zonel'); d.style.color = z.color;
  const label = new CSS2DObject(d); label.center.set(0.5, 1); label.visible = false; scene.add(label);
  zoneObj.set(z.key, { plate, border, label, d, rect: null });
}
let bounds = { w: 24, d: 24 };

const hash01 = (str: string, salt: number): number => { let h = 2166136261 ^ salt; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10000) / 10000; };
let layoutMode = null; // 'stack' (zones front to back) or 'side' (zones left to right)
function layout() {
  const all = [...islands.values()];
  const GAPX = 2.2, LABEL = 5.6, PAD = 1.6, ZGAP = 2.4, TITLE = 7.5;
  const groups = ZONES.map(zn => all.filter(I => ST[I.state].zone === zn.key).sort((a, b) => a.order - b.order));
  const cellW = (I) => 2 * I.fr + GAPX, cellA = (I) => cellW(I) * (2 * I.fr + LABEL);
  // one zone -> an organic cluster: each planet takes the first free spot on a spiral that starts at its own angle,
  // so the cluster is compact but has no rows. Offsets are relative to the cluster's front-centre.
  const block = (items: any[], maxW: number) => {
    const A = items.reduce((n, I) => n + cellA(I), 0), ax = Math.min(1.8, Math.max(0.7, maxW * maxW / A)), sx = Math.sqrt(ax), sz = 1 / sx, J = 1.1; // J: free jitter around each spot
    const placed = [];
    for (const I of items) {
      const hw = I.fr + GAPX / 2 + J, zb = I.fr + 0.5 + J, zf = (I.ringCount ? I.fr : CORE_R + 1.2) + 4.2 + J; // half width, back and front (label) extents
      const a0 = hash01(I.id, 1) * TAU; let spot = null;
      for (let rho = placed.length ? 1 : 0; !spot && rho < 600; rho += 0.7) {
        const n = Math.max(1, Math.round(rho * 2.2));
        for (let j = 0; j < n && !spot; j++) {
          const th = a0 + j / n * TAU, x = Math.cos(th) * rho * sx, z = Math.sin(th) * rho * sz;
          if (placed.every(q => Math.abs(x - q.x) >= hw + q.hw || z - zb >= q.z + q.zf || z + zf <= q.z - q.zb)) spot = { I, x, z, hw, zb, zf };
        }
      }
      placed.push(spot || { I, x: 0, z: 0, hw, zb, zf });
    }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of placed) { x0 = Math.min(x0, q.x - q.hw); x1 = Math.max(x1, q.x + q.hw); z0 = Math.min(z0, q.z - q.zb); z1 = Math.max(z1, q.z + q.zf); }
    const ox = -(x0 + x1) / 2, oz = -z1 - PAD * 0.4;
    return { pos: placed.map(q => [q.I, q.x + ox + (hash01(q.I.id, 3) - 0.5) * 2 * J, q.z + oz + (hash01(q.I.id, 4) - 0.5) * 2 * J]), w: x1 - x0 + 2 * PAD, d: z1 - z0 + PAD * 0.4 + TITLE };
  };
  const arrange = (stack: boolean) => {
    const out = { place: [], rects: [], w: 16, d: 14 };
    if (!all.length) { out.rects = ZONES.map(() => null); return out; }
    const widest = (g) => Math.max(...g.map(cellW)), areaOf = (g) => g.reduce((n, I) => n + cellA(I), 0);
    const maxW = stack ? Math.max(widest(all), Math.sqrt(areaOf(all) * (safe.w / safe.h) * 1.7)) : 0;
    const blocks = groups.map(g => g.length ? block(g, stack ? maxW : Math.max(widest(g), Math.sqrt(areaOf(g) * 1.15))) : null);
    const live = blocks.filter(Boolean);
    if (stack) {
      const wall = Math.max(...live.map(b => b.w)); let z = 0;
      blocks.forEach((b, i) => { if (!b) return out.rects.push(null); for (const [I, x, zz] of b.pos) out.place.push([I, x, z + zz]); out.rects.push({ x: 0, w: wall, z0: z - b.d, z1: z, n: groups[i].length }); z -= b.d + ZGAP; });
      out.w = wall; out.d = -(z + ZGAP);
    } else {
      const depth = Math.max(...live.map(b => b.d)), total = live.reduce((n, b) => n + b.w, 0) + ZGAP * (live.length - 1); let x = -total / 2;
      blocks.forEach((b, i) => { if (!b) return out.rects.push(null); const cx = x + b.w / 2; for (const [I, px, zz] of b.pos) out.place.push([I, cx + px, zz]); out.rects.push({ x: cx, w: b.w, z0: -b.d, z1: 0, n: groups[i].length }); x += b.w + ZGAP; });
      out.w = total; out.d = depth;
    }
    return out;
  };
  const score = (o) => fit(boxPts(0, 0, o.w + 1, -o.d / 2 - 0.5, o.d / 2 + 0.5), 0, 0, 0.93).D;
  const A = arrange(true), B = arrange(false), dA = score(A), dB = score(B);
  // keep the current arrangement unless the other one is clearly better, so the scene does not flip back and forth
  if (layoutMode === 'stack') { if (dB < dA * 0.88) layoutMode = 'side'; }
  else if (layoutMode === 'side') { if (dA < dB * 0.88) layoutMode = 'stack'; }
  else layoutMode = dA <= dB ? 'stack' : 'side';
  const best = layoutMode === 'stack' ? A : B, sh = best.d / 2;
  for (const [I, x, z] of best.place) { I.target.set(x, (hash01(I.id, 2) - 0.5) * 1.8, z + sh); if (I.fresh) { I.group.position.copy(I.target); I.fresh = false; } }
  ZONES.forEach((zn, i) => {
    const o = zoneObj.get(zn.key), r = best.rects[i];
    o.plate.visible = o.border.visible = o.label.visible = !!r;
    if (!r) { o.rect = null; return; }
    o.rect = { x: r.x, w: r.w, d: r.z1 - r.z0, c: (r.z0 + r.z1) / 2 + sh };
    o.label.position.set(r.x, 0, r.z0 + sh + 2.6);
    o.d.textContent = `${zn.title} · ${r.n}`;
  });
  bounds = { w: Math.max(best.w, 16), d: Math.max(best.d, 14) };
}

// ---------- activity sparks ----------
const particles = [], tmp = new THREE.Vector3();
let firstLoad = true;
function spawnForNew(I: any, key: string, agent: any, obj: THREE.Object3D): void {
  const evs = agent.events || [];
  const last = evs.length ? evs[evs.length - 1].s : 0;
  const prev = I.lastSeen.get(key);
  I.lastSeen.set(key, last);
  if (firstLoad || prev == null) return;
  for (const e of evs.filter(e => e.s > prev).slice(-4)) {
    if (e.c === 'prompt') continue;
    obj.getWorldPosition(tmp);
    if (particles.length > 400) disposeTree(particles.shift().s);
    const k = obj === I.core ? 1 : 0.6;
    const sp = glow(CAT[e.c] ?? CAT.other, 1.1 * k, 1); sp.position.copy(tmp); scene.add(sp);
    const v = new THREE.Vector3().randomDirection().multiplyScalar(1.6 + Math.random() * 1.6); v.y = Math.abs(v.y) + 1.6;
    particles.push({ s: sp, v, life: 0, max: 1.6 + Math.random() * 0.7, k });
  }
}

// ---------- data ----------
const store = (k: string, v?: boolean): any => v === undefined ? localStorage.getItem('cm3d.' + k) : localStorage.setItem('cm3d.' + k, v ? '1' : '');
let data = null, showDone = !!store('done'), showGone = store('gone') !== '', hoverId = null;

function apply() {
  if (!data) return;
  const seen = new Set();
  for (const s of data.sessions) {
    const st = stateOf(s);
    if (st === 'gone' && !showGone) continue;
    seen.add(s.id);
    updateIsland(islands.get(s.id) || createIsland(s), s, st);
  }
  for (const [id, I] of islands) if (!seen.has(id)) { disposeTree(I.group); islands.delete(id); if (hoverId === id) hoverId = null; }
  firstLoad = false;
  renderHud();
  layout();
}

function renderHud() {
  const ss = data.sessions;
  $('#sLive').textContent = ss.filter(s => s.live).length;
  $('#sBusy').textContent = ss.filter(s => s.busy).length;
  $('#sSubs').textContent = ss.reduce((n, s) => n + s.subagents.filter(x => x.running).length, 0);
  const rank = ['perm', 'ask', 'reply'];
  const needs = ss.map(s => [s, stateOf(s)]).filter(([, st]) => rank.includes(st)).sort((a, b) => rank.indexOf(a[1]) - rank.indexOf(b[1]));
  const urgent = needs.length;
  $('#sAttn').textContent = urgent;
  document.title = (urgent ? `(${urgent}) ` : '') + 'Claude Monitor 3D';
  const L = $('#lim'), lim = data.limits; L.replaceChildren();
  if (lim && (lim.fiveHour || lim.sevenDay)) {
    if (lim.fiveHour) L.append(document.createTextNode('5 год '), el('b', null, Math.round(lim.fiveHour.used) + '%'));
    if (lim.sevenDay) L.append(document.createTextNode((lim.fiveHour ? ' · ' : '') + 'тиждень '), el('b', null, Math.round(lim.sevenDay.used) + '%'));
    L.style.display = '';
  } else L.style.display = 'none';

  const box = $('#attn'), top = box.scrollTop; box.replaceChildren();
  box.style.display = needs.length ? 'block' : 'none';
  if (needs.length) box.append(el('h3', null, 'Потрібна твоя відповідь'));
  for (const [s, st] of needs) {
    const it = el('div', 'ai');
    const ic = el('span', 'ic', ST[st].sym); ic.style.background = ST[st].color;
    const tx = el('div', 'tx'); tx.append(el('div', 'nm', s.name), el('div', 'ds', ST[st].text + (attnText(s, st) ? ': ' + attnText(s, st) : '')));
    it.append(ic, tx, el('span', 'go', 'відкрити →'));
    it.title = 'Відкрити цю сесію в 2D, щоб відповісти';
    it.onclick = () => open2d(s.id);
    box.append(it);
  }
  box.scrollTop = top;
  measureSafe();
  renderCard();
}

function renderCard() {
  const box = $('#card'), I = hoverId && islands.get(hoverId);
  if (!I) { box.style.display = 'none'; return; }
  const s = I.data, st = I.state; box.replaceChildren(); box.style.display = 'block';
  box.append(el('h2', null, s.name));
  const sub = el('div', 'sub'); const chip = el('span', null, ST[st].text); chip.style.color = ST[st].color; chip.style.fontWeight = '600';
  sub.append(chip, document.createTextNode(' · ' + [s.project, ENTRY[s.entrypoint] || s.entrypoint].filter(Boolean).join(' · '))); box.append(sub);
  if (ST[st].zone === 'urgent') box.append(el('div', 'sub', attnText(s, st)));
  const agent = (title, a, extra, depth) => {
    const d = el('div', 'ag'); d.style.paddingLeft = depth * 12 + 'px';
    const n = el('div', 'n', title); n.style.color = mcss(a.model);
    d.append(n, el('div', 'm', `${mname(a.model)} · effort ${a.effort || '?'}${extra ? ' · ' + extra : ''}`), el('div', 'a', actionText(a) || '—'));
    box.append(d);
  };
  agent('Основний агент', s.main, '', 0);
  const list = [];
  (function walk(p, d) { for (const x of s.subagents) if (x.parent === p) { if (x.running || showDone) list.push([x, d]); walk(x.id, d + 1); } })('main', 1);
  for (const [x, d] of list.slice(0, 9)) agent('↳ ' + x.type + (x.description ? ' · ' + x.description : ''), x, x.running ? 'працює' : 'завершено', Math.min(d, 4));
  if (list.length > 9) box.append(el('div', 'sub', `…і ще ${list.length - 9} субагентів`));
  box.append(el('div', 'hint', 'Клік — відкрити цю сесію в 2D'));
}

// ---------- camera director ----------
let autoFrame = true, tour = false, motion = store('motion') !== '';
const cur = { target: new THREE.Vector3(0, 1.2, 0), dist: 70, az: 0, el: 0.93 };
const goalT = new THREE.Vector3();
let tourAt = -99, tourIdx = -1, tourId = null;

// free screen area between the HUD panels; the view is re-centred on it
const safe = { w: innerWidth, h: innerHeight };
function measureSafe() {
  const W = innerWidth, Hh = innerHeight, off = document.body.classList.contains('ui-off');
  let l = 10, t = 10, r = 10, b = 34;
  if (!off) {
    t = $('#top').getBoundingClientRect().bottom + 10;
    b = Hh - $('#ctrl').getBoundingClientRect().top + 30;
    const a = $('#attn');
    if (a.style.display !== 'none') { const q = a.getBoundingClientRect(); if (q.width > W * 0.6) b = Math.max(b, Hh - q.top + 30); else l = q.right + 10; }
  }
  safe.w = Math.max(120, W - l - r); safe.h = Math.max(120, Hh - t - b);
  camera.setViewOffset(W, Hh, W / 2 - (l + safe.w / 2), Hh / 2 - (t + safe.h / 2), W, Hh);
}
// smallest camera distance (and target shift) at which every point lands inside the safe area
function fit(pts: number[][], cx: number, cz: number, elev: number): { D: number; tz: number } {
  const vT = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), hT = vT * camera.aspect;
  const sx = safe.w / innerWidth * 0.93, sy = safe.h / innerHeight * 0.93, se = Math.sin(elev), ce = Math.cos(elev);
  let tz = cz, D = 60;
  const test = (D: number): [boolean, number] => {
    let ok = true, lo = Infinity, hi = -Infinity;
    for (const [x, y, z] of pts) {
      const vx = x - cx, vy = y - (1.2 + D * se), vz = z - (tz + D * ce);
      const zc = -(vy * se + vz * ce), yc = vy * ce - vz * se;
      if (zc <= 0.1) { ok = false; continue; }
      const nx = vx / (zc * hT), ny = yc / (zc * vT);
      if (Math.abs(nx) > sx || Math.abs(ny) > sy) ok = false;
      lo = Math.min(lo, ny); hi = Math.max(hi, ny);
    }
    return [ok, (lo + hi) / 2];
  };
  for (let it = 0; it < 6; it++) {
    let a = 5, b = 4000;
    for (let i = 0; i < 28; i++) { const m = (a + b) / 2; if (test(m)[0]) b = m; else a = m; }
    D = b;
    const mid = test(D)[1];
    if (!isFinite(mid) || Math.abs(mid) < 0.01) break;
    tz -= mid * D * vT / se * 0.9;
  }
  return { D, tz };
}
function boxPts(cx: number, cz: number, w: number, zBack: number, zFront: number): number[][] {
  const x0 = cx - w / 2, x1 = cx + w / 2;
  return [[x0, 0, zFront], [x1, 0, zFront], [x0, 0, zBack], [x1, 0, zBack], [x0, H + 4, zBack], [x1, H + 4, zBack], [x0, H + 2, zFront], [x1, H + 2, zFront]];
}
let snap = true;
function setAuto(on: boolean): void {
  autoFrame = on; $('#bAuto').classList.toggle('on', on);
  if (!on && tour) setTour(false);
  if (on) { // continue from where the camera is now
    const v = camera.position.clone().sub(controls.target);
    cur.dist = v.length(); cur.el = Math.asin(THREE.MathUtils.clamp(v.y / cur.dist, -1, 1)); cur.az = Math.atan2(v.x, v.z); cur.target.copy(controls.target);
  }
}
function setTour(on: boolean): void { tour = on; $('#bTour').classList.toggle('on', on); tourId = null; tourIdx = -1; tourAt = -99; if (on && !autoFrame) setAuto(true); }
controls.addEventListener('start', () => { if (autoFrame) setAuto(false); });

function direct(dt: number, t: number): void {
  if (!autoFrame) return;
  if (tour && t - tourAt > 9) {
    const stops = [null, ...[...islands.values()].filter(I => ['urgent', 'busy'].includes(ST[I.state].zone)).sort((a, b) => a.order - b.order).map(I => I.id)];
    tourIdx = (tourIdx + 1) % stops.length; tourId = stops[tourIdx]; tourAt = t;
  }
  const F = tour && tourId && islands.get(tourId);
  let gd, gaz, gel;
  if (F) {
    const c = F.group.position; gel = 0.74;
    const g = fit(boxPts(c.x, c.z, 2 * F.fr + 5, c.z - F.fr - 2, c.z + F.fr + 6), c.x, c.z, gel);
    goalT.set(c.x, 1.2, g.tz); gd = g.D * 1.12; gaz = motion ? Math.sin(t * 0.2) * 0.35 : 0;
  } else {
    gel = 0.93;
    const g = fit(boxPts(0, 0, bounds.w + 1, -bounds.d / 2 - 0.5, bounds.d / 2 + 0.5), 0, 0, gel);
    goalT.set(0, 1.2, g.tz); gd = g.D; gaz = motion ? Math.sin(t * 0.09) * 0.09 : 0;
  }
  const k = snap ? 1 : 1 - Math.exp(-dt * 2.2); if (islands.size) snap = false;
  cur.target.lerp(goalT, k); cur.dist += (gd - cur.dist) * k; cur.az += (gaz - cur.az) * k; cur.el += (gel - cur.el) * k;
  const ce = Math.cos(cur.el);
  camera.position.set(cur.target.x + cur.dist * Math.sin(cur.az) * ce, cur.target.y + cur.dist * Math.sin(cur.el), cur.target.z + cur.dist * Math.cos(cur.az) * ce);
  controls.target.copy(cur.target); camera.lookAt(cur.target);
}

// ---------- pointer: hover card, click opens 2D ----------
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
function pick(ev: PointerEvent): string | null {
  ptr.set(ev.clientX / innerWidth * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const o = ray.ray.origin, d = ray.ray.direction;
  if (d.y >= -1e-4) return null;
  const k = -(o.y - 1) / d.y, x = o.x + d.x * k, z = o.z + d.z * k; // plane a little above the floor
  let best = null, bd = Infinity;
  for (const I of islands.values()) { const dd = Math.hypot(x - I.group.position.x, z - I.group.position.z); if (dd < I.fr + 0.4 && dd < bd) { bd = dd; best = I.id; } }
  return best;
}
function setHover(id: string | null): void {
  if (id === hoverId) return;
  if (hoverId && islands.get(hoverId)) islands.get(hoverId).parts.d.classList.remove('hov');
  hoverId = id;
  if (id) islands.get(id).parts.d.classList.add('hov');
  renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
  renderCard();
}
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointermove', (e) => { if (!e.buttons && e.pointerType !== 'touch') setHover(pick(e)); });
renderer.domElement.addEventListener('pointerleave', () => setHover(null));
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 8) return;
  const id = pick(e); if (id) open2d(id);
});

// ---------- buttons and keys ----------
function toggleFull() { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('#bFull').classList.toggle('on', on); $('#bFull').firstChild.textContent = on ? 'вийти з повного екрана' : 'на весь екран'; });
function toggleUi() { const off = document.body.classList.toggle('ui-off'); $('#bUi').firstChild.textContent = off ? 'показати інтерфейс' : 'сховати інтерфейс'; store('uiOff', off); measureSafe(); layout(); }
function setMotion(on: boolean): void { motion = on; $('#bMotion').classList.toggle('on', on); store('motion', on); }
$('#bFull').onclick = toggleFull; $('#bUi').onclick = toggleUi;
$('#bAuto').onclick = () => setAuto(!autoFrame);
$('#bTour').onclick = () => setTour(!tour);
$('#bMotion').onclick = () => setMotion(!motion);
$('#bDone').onclick = () => { showDone = !showDone; $('#bDone').classList.toggle('on', showDone); store('done', showDone); apply(); };
$('#bGone').onclick = () => { showGone = !showGone; $('#bGone').classList.toggle('on', showGone); store('gone', showGone); apply(); };
$('#bDone').classList.toggle('on', showDone); $('#bGone').classList.toggle('on', showGone); $('#bMotion').classList.toggle('on', motion);
if (store('uiOff')) toggleUi();
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'f' || k === 'а') toggleFull();
  else if (k === 'h' || k === 'р') toggleUi();
  else if (k === 'a' || k === 'ф') setAuto(!autoFrame);
  else if (k === 't' || k === 'е') setTour(!tour);
  else if (k === 'r' || k === 'к') setMotion(!motion);
});

// legend
{
  const lg = $('#legend');
  const row = (title, items) => { const r = el('div', 'row'); r.append(el('span', 't', title)); for (const [c, n] of items) { const i = el('span'); const b = el('b'); b.style.background = c; i.append(b, document.createTextNode(n)); r.append(i); } lg.append(r); };
  row('Модель:', ['opus', 'sonnet', 'haiku', 'fable'].map(f => [MODEL[f], f]));
  row('Стан:', [[ST.perm.color, 'дозвіл'], [ST.ask.color, 'запитання'], [ST.busy.color, 'працює'], [ST.wait.color, 'чекає'], [ST.gone.color, 'закрито']]);
  lg.append(el('div', 'row', 'Планета — сесія, кільця навколо неї — effort. Супутники — субагенти, дрібні біля них — вкладені. Наведи на планету для деталей, клік відкриває сесію в 2D.'));
}

// ---------- animation ----------
const clock = new THREE.Clock();
const pxK = () => innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime, k = 1 - Math.exp(-dt * 5), K = pxK();
  direct(dt, t);
  if (!autoFrame) controls.update();
  for (const I of islands.values()) {
    const st = I.state, busy = st === 'busy', urgent = ST[st].zone === 'urgent';
    I.group.position.lerp(I.target, 1 - Math.exp(-dt * 3));
    const sc = I.group.scale.x; if (sc < 0.999) I.group.scale.setScalar(sc + (1 - sc) * k);
    I.core.rotation.y += dt * (busy ? 0.5 : 0.06); I.rings.rotation.y += dt * (busy ? 0.4 : 0.03);
    const hov = I.id === hoverId ? 1.5 : 1;
    I.coreMat.emissiveIntensity = (busy ? 0.55 + Math.sin(t * 3) * 0.14 : st === 'gone' ? 0.05 : 0.3) * hov;
    I.halo.material.opacity = Math.min(0.7, (busy ? 0.4 + Math.sin(t * 3) * 0.1 : st === 'gone' ? 0.04 : 0.17) * hov);
    I.halo.scale.setScalar(busy ? 10.5 + Math.sin(t * 3) * 0.8 : 8.5);
    if (urgent) {
      const p = (t * 0.8) % 1, ps = CORE_R * (1.25 + p * 2.3);
      I.pulse.scale.set(ps, ps, 1); I.pulse.material.opacity = 0.85 * (1 - p); I.pulse.quaternion.copy(camera.quaternion);
      I.badge.position.y = H + CORE_R + 1.7 + Math.sin(t * 4) * 0.2; I.badge.scale.setScalar(1.9 * (1 + Math.max(0, Math.sin(t * 4)) * 0.12));
    }
    const moving = busy || I.runCount > 0;
    for (let r = 0; r < I.ringCount; r++) I.ringRot[r] = (I.ringRot[r] || 0) + dt * (moving ? 0.2 / (1 + r * 0.5) * (r % 2 ? -1 : 1) : 0);
    for (const m of I.moons.values()) {
      m.angle = lerpAngle(m.angle, m.tAngle, k); m.radius += (m.tRadius - m.radius) * k;
      if (m.top) {
        const a = m.angle + (I.ringRot[m.ring] || 0), x = Math.cos(a) * m.radius, z = Math.sin(a) * m.radius;
        m.mesh.position.set(x, H, z);
        if (m.beam.visible) { const p = m.beam.geometry.attributes.position; p.setXYZ(1, x, H, z); p.needsUpdate = true; }
      } else { const a = m.angle + t * (m.data.running ? 0.9 : 0.05); m.mesh.position.set(Math.cos(a) * m.radius, 0, Math.sin(a) * m.radius); }
    }
    // level of detail by on-screen size
    const ppu = K / camera.position.distanceTo(I.group.position); // screen pixels per world unit at this island
    const lod = ppu < 9 ? 'tiny' : ppu < 19 ? 'far' : 'mid';
    if (lod !== I.lod) { I.parts.d.classList.remove('lod-' + I.lod); I.parts.d.classList.add('lod-' + lod); I.lod = lod; }
    const mw = Math.round(Math.max(56, Math.min(240, (2 * I.fr + 1.2) * ppu)) / 8) * 8;
    if (mw !== I.mw) { I.mw = mw; I.parts.d.style.maxWidth = I.parts.a.style.maxWidth = mw + 'px'; }
    const ml = ppu >= 30 && (I.runCount <= 8 || ppu > 60);
    if (ml !== I.moonLabels) { I.moonLabels = ml; for (const m of I.moons.values()) if (m.label) m.label.visible = ml && m.data.running; }
  }
  for (const o of zoneObj.values()) if (o.rect) {
    o.plate.position.z += (o.rect.c - o.plate.position.z) * k; o.border.position.z = o.plate.position.z;
    o.plate.position.x += (o.rect.x - o.plate.position.x) * k; o.border.position.x = o.plate.position.x;
    o.plate.scale.x += (o.rect.w * 1.75 - o.plate.scale.x) * k; o.plate.scale.y += (o.rect.d * 1.75 - o.plate.scale.y) * k;
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life += dt;
    p.s.position.addScaledVector(p.v, dt); p.v.multiplyScalar(0.985);
    const q = 1 - p.life / p.max; p.s.material.opacity = Math.max(0, q); p.s.scale.setScalar(1.1 * p.k * (0.4 + q));
    if (p.life >= p.max) { disposeTree(p.s); particles.splice(i, 1); }
  }
  composer.render();
  labels.render(scene, camera);
  requestAnimationFrame(tick);
}
tick();

// ---------- data source: live stream, or ?demo=N for a synthetic fleet ----------
const demoN = Number(new URLSearchParams(location.search).get('demo'));
if (demoN) startDemo(Math.min(60, demoN)); else connect();

function connect() {
  const es = new EventSource('/events');
  es.onopen = () => $('#live').classList.add('on');
  es.onmessage = (e) => { data = JSON.parse(e.data); apply(); };
  es.onerror = () => $('#live').classList.remove('on');
}

function startDemo(n: number): void {
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick1 = (a) => a[Math.floor(rnd() * a.length)];
  const models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
  const types = ['Explore', 'general-purpose', 'Plan', 'web-fetch', 'code-review'];
  const acts = [['Bash', 'npm test -- --watch=false', 'run'], ['Read', 'server.js', 'read'], ['Grep', 'handleRequest in src', 'read'], ['Edit', 'index.html', 'edit'], ['WebFetch', 'docs.example.com/api', 'web'], ['думає', 'порівнюю два підходи', 'think']];
  const names = ['Рефакторинг платіжного модуля', 'Міграція бази на PostgreSQL', 'Дослідження ринку', 'CI для монорепо', 'Виправлення нестабільних тестів', 'Документація API', 'Оптимізація запитів', 'Аудит залежностей', 'Новий онбординг', 'Перенесення на TypeScript'];
  const subCounts = [0, 0, 1, 2, 3, 5, 8, 12, 18, 26, 40];
  const now = Date.now(), sessions = [];
  const act = () => { const [tool, detail] = pick1(acts); return { tool, detail }; };
  for (let i = 0; i < n; i++) {
    const kind = i < Math.ceil(n * 0.12) ? pick1(['perm', 'ask']) : i < Math.ceil(n * 0.6) ? 'busy' : i < Math.ceil(n * 0.88) ? 'wait' : 'gone';
    const busy = kind === 'busy', subs = [], cnt = busy ? pick1(subCounts) : 0;
    for (let j = 0; j < cnt; j++) {
      const nest = j > 0 && rnd() < 0.22 ? subs[Math.floor(rnd() * j)] : null, ok = nest && nest.depth < 3;
      subs.push({ id: `d${i}-${j}`, parent: ok ? nest.id : 'main', depth: ok ? nest.depth + 1 : 1, type: pick1(types), description: 'частина ' + (j + 1), model: pick1(models), effort: pick1(EFFORTS), running: rnd() < 0.85, action: act(), events: [], firstAt: now + j, lastAt: now });
    }
    sessions.push({ id: 'demo-' + i, live: kind !== 'gone', busy, name: names[i % names.length] + (i >= names.length ? ' ' + (Math.floor(i / names.length) + 1) : ''), project: 'demo', cwd: '', entrypoint: pick1(['cli', 'claude-desktop', 'claude-vscode']), startedAt: now + i, lastPrompt: 'продовжуй',
      main: { model: pick1(models), effort: pick1(EFFORTS), action: act(), events: [], firstAt: now, lastAt: now }, subagents: subs,
      hooks: kind === 'perm' ? { perm: { tool: 'Bash', input: 'git push --force origin main' } } : kind === 'ask' ? { ask: { questions: [{ question: 'Яку базу даних взяти для демо?' }] } } : null });
  }
  data = { sessions, limits: { fiveHour: { used: 41 }, sevenDay: { used: 19 } } };
  $('#live').classList.add('on'); apply();
  setInterval(() => { // fake activity so sparks and actions change
    const working = sessions.filter(s => s.busy); if (!working.length) return;
    for (let q = 0; q < 6; q++) {
      const s = pick1(working), a = pick1([s.main, ...s.subagents.filter(x => x.running)]), [tool, detail, c] = pick1(acts);
      a.action = { tool, detail }; a.events.push({ s: Date.now() + q, c }); if (a.events.length > 20) a.events.shift();
    }
    apply();
  }, 700);
}
