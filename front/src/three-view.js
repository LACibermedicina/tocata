// Tocata — dedilhado 3D animado (modelos procedurais em Three.js)
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { INSTRUMENTS, RECORDER_HOLES, FLUTE_KEYS, SAX_KEYS, CLAR_KEYS, windFingering } from './instruments.js';
import { pcColor, midiName } from './music.js';

const STAGE = 0x17122b;
const isBlackKey = m => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);

function label(text, opts = {}) {
  const size = opts.size || 64, pad = 14;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `700 ${size}px Outfit, Inter, system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2, h = size + pad * 2;
  c.width = w; c.height = h;
  ctx.font = `700 ${size}px Outfit, Inter, system-ui, sans-serif`;
  if (opts.bg) { ctx.fillStyle = opts.bg; const r = h / 2; ctx.beginPath(); ctx.roundRect(0, 0, w, h, r); ctx.fill(); }
  ctx.fillStyle = opts.color || '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + size * 0.04);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const scale = opts.scale || 0.18;
  sp.scale.set(scale * w / h, scale, 1);
  sp.renderOrder = 10;
  return sp;
}

export class Fingering3D {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(STAGE);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1.2; this.controls.maxDistance = 14; this.controls.enablePan = false;
    this.scene.add(new THREE.HemisphereLight(0xfff6ee, 0x2a2140, 1.25));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(3, 6, 5); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.7); rim.position.set(-4, 2, -4); this.scene.add(rim);
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.anim = []; // {obj, prop, target, k}
    this.pulses = [];
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.resize();
    const loop = () => { this.raf = requestAnimationFrame(loop); if (!document.hidden) this.frame(); };
    loop();
  }
  resize() {
    const w = Math.max(10, this.el.clientWidth), h = Math.max(10, this.el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%'; this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.narrow = w / h < 1.1;
    if (this.view) this.placeCamera(true);
  }
  frame() {
    const t = performance.now() / 1000;
    for (const a of this.anim) { const cur = a.get(); const nv = cur + (a.target - cur) * 0.22; a.set(Math.abs(a.target - nv) < 1e-4 ? a.target : nv); }
    for (const p of this.pulses) { const s = 1 + 0.12 * Math.sin(t * 7); p.scale.setScalar(s * (p.userData.base || 1)); }
    if (this.ball) {
      const ty = this.ballTarget ?? this.ball.position.y;
      this.ball.position.y += (ty - this.ball.position.y) * 0.3;
      this.ball.visible = this.ballTarget != null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
  clear() {
    this.scene.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose?.(); } });
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.anim = []; this.pulses = []; this.parts = {}; this.ball = null; this.ballTarget = null;
    this.dyn = new THREE.Group(); this.group.add(this.dyn);
  }
  clearDyn() {
    this.group.remove(this.dyn);
    this.dyn.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose?.(); } });
    this.dyn = new THREE.Group(); this.group.add(this.dyn);
    this.pulses = [];
  }
  placeCamera(keep) {
    const v = this.view;
    // enquadra o modelo inteiro: projeta os cantos da caixa envolvente nos eixos da câmera
    this.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.group);
    const centre = box.getCenter(new THREE.Vector3());
    const dir = (keep && this._placed ? this.camera.position.clone().sub(this.controls.target) : new THREE.Vector3(...v.cam)).normalize();
    const fwd = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    let ex = 0, ey = 0, ez = 0;
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre);
      ex = Math.max(ex, Math.abs(c.dot(right))); ey = Math.max(ey, Math.abs(c.dot(up))); ez = Math.max(ez, c.dot(dir));
    }
    const tf = Math.tan(this.camera.fov * Math.PI / 360);
    const d = Math.max(ey / tf, ex / (tf * this.camera.aspect)) * (v.pad || 1.1) + ez;
    this.camera.position.copy(centre).add(dir.multiplyScalar(d));
    this._placed = true;
    this.controls.target.copy(centre);
    this.controls.maxDistance = d * 2.5; this.controls.minDistance = d * 0.3;
    this.controls.update();
  }
  setInstrument(id, range) {
    this.inst = INSTRUMENTS[id];
    this.range = range;
    this.clear();
    this._placed = false;
    const v = this.inst.view;
    if (v === 'piano') this.buildPiano(range);
    else if (v === 'recorder') this.buildRecorder();
    else if (v === 'flute') this.buildFlute();
    else if (v === 'sax') this.buildSax();
    else if (v === 'clarinet') this.buildClarinet();
    else if (v === 'frets') this.buildFrets();
    else if (v === 'violin') this.buildViolin();
    else this.buildVoice(range);
    this.placeCamera();
  }
  mat(color, o = {}) { return new THREE.MeshStandardMaterial({ color, roughness: o.r ?? 0.45, metalness: o.m ?? 0.05, emissive: o.e ?? 0x000000, emissiveIntensity: o.ei ?? 0 }); }
  tween(get, set, target) { let a = this.anim.find(x => x.get === get); if (!a) { a = { get, set, target }; this.anim.push(a); } a.target = target; }

  // ---------- Piano ----------
  buildPiano(range) {
    let lo = Math.floor((range[0] - 0) / 12) * 12, hi = Math.ceil((range[1] + 1) / 12) * 12 - 1;
    if (hi - lo < 23) hi = lo + 23;
    if (hi - lo > 47) hi = lo + 47;
    this.pianoLo = lo; this.pianoHi = hi;
    const W = 0.235, keys = {};
    let wx = 0;
    const whitePos = {};
    for (let m = lo; m <= hi; m++) if (!isBlackKey(m)) { whitePos[m] = wx; wx += W; }
    const total = wx;
    const off = -total / 2 + W / 2;
    for (let m = lo; m <= hi; m++) {
      let mesh;
      if (!isBlackKey(m)) {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(W * 0.94, 0.16, 1.45), this.mat(0xf6f2e8, { r: 0.35 }));
        mesh.position.set(whitePos[m] + off, 0, 0);
      } else {
        const x = whitePos[m - 1] + off + W / 2;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(W * 0.58, 0.16, 0.9), this.mat(0x141419, { r: 0.3 }));
        mesh.position.set(x, 0.11, -0.28);
      }
      mesh.userData.base = mesh.position.y;
      this.group.add(mesh);
      keys[m] = mesh;
      if (m % 12 === 0) { const l = label(midiName(m), { size: 40, color: '#9b93b8', scale: 0.11 }); l.position.set(mesh.position.x, -0.02, 0.86); this.group.add(l); }
    }
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(total + 0.5, 0.42, 0.5), this.mat(0x2a2233, { r: 0.6 }));
    cheek.position.set(0, 0.12, -0.95); this.group.add(cheek);
    this.parts.keys = keys;
    this.view = { cam: [0, 0.9, 1.05], dist: Math.max(3.2, total * 0.95), target: [0, 0, 0.1] };
  }
  // ---------- Flauta doce ----------
  buildRecorder() {
    const wood = this.mat(0xd8ae74, { r: 0.55 });
    const prof = [];
    const L = 3.3;
    for (let i = 0; i <= 20; i++) { const y = i / 20 * L; const r = 0.13 - 0.035 * (i / 20) + (i > 17 ? 0.02 * (i - 17) : 0); prof.push(new THREE.Vector2(r, y)); }
    const body = new THREE.Mesh(new THREE.LatheGeometry(prof.reverse(), 40), wood);
    body.position.y = -L / 2; this.group.add(body);
    const beak = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.135, 0.5, 32), this.mat(0xc99a5e, { r: 0.5 }));
    beak.position.y = L / 2 + 0.2; this.group.add(beak);
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.04), this.mat(0x2b1c10));
    win.position.set(0, L / 2 - 0.15, 0.125); this.group.add(win);
    const holesY = [1.1, 0.95, 0.72, 0.49, 0.12, -0.11, -0.34, -0.6].map(y => y + 0.05);
    this.parts.holes = holesY.map((y, i) => {
      const g = new THREE.Group();
      g.position.set(0, y, i === 0 ? -0.125 : 0.122 - (i >= 6 ? 0.004 : 0));
      if (i === 0) g.rotation.y = Math.PI;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.042, 24), this.mat(0x3a2412));
      g.add(ring);
      if (i >= 6) { ring.position.x = -0.03; const r2 = ring.clone(); r2.position.x = 0.03; r2.scale.setScalar(0.75); g.add(r2); }
      this.group.add(g);
      return g;
    });
    // indicador do polegar (furo de trás) ao lado do corpo
    const thumbTag = label('polegar', { size: 34, color: '#cbbfe6', scale: 0.1 });
    thumbTag.position.set(-0.42, holesY[0], 0); this.group.add(thumbTag);
    this.thumbX = -0.25;
    this.group.rotation.z = Math.PI / 2 - 0.22;
    this.view = { cam: [0.15, 0.35, 1] };
  }
  // ---------- Flauta transversal ----------
  buildFlute() {
    const silver = this.mat(0xd3d7de, { r: 0.22, m: 0.9 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 4.4, 36), silver);
    body.rotation.z = Math.PI / 2; this.group.add(body);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 0.16), silver); lip.position.set(-1.75, 0.1, 0.03); this.group.add(lip);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 12), silver); cap.position.x = -2.2; this.group.add(cap);
    const pos = { Lth: [-0.62, -0.08, -0.06], L1: [-0.72, 0.1, 0.03], L2: [-0.44, 0.1, 0.03], L3: [-0.18, 0.1, 0.03], Gs: [-0.04, 0.03, 0.13], R1: [0.42, 0.1, 0.03], R2: [0.66, 0.1, 0.03], R3: [0.9, 0.1, 0.03], Ds: [1.13, 0.03, 0.13], Cs: [1.55, 0.06, 0.1], C: [1.78, 0.06, 0.1] };
    this.parts.keys = {};
    for (const k of FLUTE_KEYS) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 28), this.mat(0xe6e9ee, { r: 0.25, m: 0.85 }));
      m.position.set(...pos[k]);
      if (k === 'Lth') m.rotation.x = Math.PI / 2.6;
      if (['Gs', 'Ds', 'Cs', 'C'].includes(k)) { m.scale.set(0.8, 1, 1.25); m.rotation.x = 0.7; }
      this.group.add(m); this.parts.keys[k] = m;
    }
    const lt = label('polegar', { size: 30, color: '#cbbfe6', scale: 0.09 }); lt.position.set(-0.62, -0.26, 0.05); this.group.add(lt);
    this.view = { cam: [0, 0.55, 1], dist: 4.2, target: [0, 0, 0] };
  }
  // ---------- Saxofone ----------
  buildSax() {
    const brass = this.mat(0xd2a44a, { r: 0.3, m: 0.85 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 2.8, 36, 1, true), brass);
    body.position.y = 0.2; this.group.add(body);
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.26, 20, 36, Math.PI), brass);
    bow.rotation.z = Math.PI; bow.position.set(0.38, -1.2, 0); this.group.add(bow);
    const up = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.26, 1.2, 36, 1, true), brass); up.position.set(0.76, -0.6, 0); this.group.add(up);
    const bellPts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; bellPts.push(new THREE.Vector2(0.33 + 0.32 * t * t, t * 0.45)); }
    const bell = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 40), new THREE.MeshStandardMaterial({ color: 0xd2a44a, roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide }));
    bell.position.set(0.76, 0, 0); this.group.add(bell);
    const neckCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 1.95, 0.02), new THREE.Vector3(-0.12, 2.15, 0.15), new THREE.Vector3(-0.38, 2.22, 0.3)]);
    this.group.add(new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 24, 0.075, 16), brass));
    const mp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.085, 0.36, 20), this.mat(0x1a1a1a, { r: 0.3 }));
    mp.position.set(-0.5, 2.25, 0.36); mp.rotation.z = Math.PI / 2.3; this.group.add(mp);
    const pos = { Oct: [-0.17, 1.2, -0.05], PalmD: [-0.18, 1.48, 0.08], PalmEb: [-0.2, 1.36, 0.1], PalmF: [-0.06, 1.42, 0.17], L1: [0, 1.05, 0.19], Bis: [0, 0.93, 0.2], L2: [0, 0.8, 0.2], L3: [0, 0.57, 0.21], Gs: [-0.22, 0.5, 0.12], LowCs: [-0.25, 0.36, 0.13], LowB: [-0.27, 0.24, 0.13], LowBb: [-0.29, 0.12, 0.13], R1: [0, 0.0, 0.22], R2: [0, -0.24, 0.23], R3: [0, -0.48, 0.24], SideE: [0.2, 0.95, 0.1], LowEb: [0.26, -0.72, 0.15], LowC: [0.22, -0.86, 0.17] };
    this.parts.keys = {};
    for (const k of SAX_KEYS) {
      const small = !['L1', 'L2', 'L3', 'R1', 'R2', 'R3'].includes(k);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(small ? 0.05 : 0.07, small ? 0.05 : 0.07, 0.035, 24), this.mat(small ? 0xe0bd6a : 0xf2ece0, { r: 0.35, m: small ? 0.7 : 0.1 }));
      m.position.set(...pos[k]); m.rotation.x = Math.PI / 2;
      this.group.add(m); this.parts.keys[k] = m;
    }
    const ot = label('oitava (polegar)', { size: 28, color: '#cbbfe6', scale: 0.085 }); ot.position.set(-0.62, 1.2, 0); this.group.add(ot);
    this.view = { cam: [0.25, 0.1, 1], dist: 5.6, target: [0.2, 0.45, 0] };
  }
  // ---------- Clarinete ----------
  buildClarinet() {
    const ebony = this.mat(0x221c1c, { r: 0.35 });
    const silver = this.mat(0xcfd3da, { r: 0.25, m: 0.9 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 3.2, 32), ebony); this.group.add(body);
    const bellPts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; bellPts.push(new THREE.Vector2(0.12 + 0.2 * t * t, -t * 0.5)); }
    const bell = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 32), new THREE.MeshStandardMaterial({ color: 0x221c1c, roughness: 0.35, side: THREE.DoubleSide })); bell.position.y = -1.6; this.group.add(bell);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.12, 0.3, 32), ebony); barrel.position.y = 1.75; this.group.add(barrel);
    const mp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.11, 0.45, 24), this.mat(0x111111, { r: 0.25 })); mp.position.y = 2.12; this.group.add(mp);
    [1.6, 0.25, -1.55].forEach(y => { const r = new THREE.Mesh(new THREE.TorusGeometry(0.122, 0.015, 8, 32), silver); r.rotation.x = Math.PI / 2; r.position.y = y; this.group.add(r); });
    const pos = { Reg: [-0.06, 1.18, -0.1], Th: [0.03, 1.02, -0.11], A: [0.02, 1.38, 0.12], Gs: [0.1, 1.3, 0.08], L1: [0, 1.02, 0.115], L2: [0, 0.8, 0.118], L3: [0, 0.58, 0.12], LE: [-0.16, 0.42, 0.06], LF: [-0.17, 0.3, 0.06], R1: [0, 0.0, 0.122], R2: [0, -0.24, 0.123], R3: [0, -0.48, 0.124], RFs: [0.15, -0.66, 0.07], RGs: [0.16, -0.78, 0.07], Side: [0.13, 0.12, 0.07] };
    this.parts.keys = {};
    for (const k of CLAR_KEYS) {
      const ring = ['Th', 'L1', 'L2', 'L3', 'R1', 'R2', 'R3'].includes(k);
      const m = ring ? new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 8, 24), silver.clone()) : new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.03), silver.clone());
      m.position.set(...pos[k]);
      if (k === 'Th' || k === 'Reg') m.rotation.y = Math.PI;
      this.group.add(m); this.parts.keys[k] = m;
    }
    const tt = label('polegar + registro', { size: 28, color: '#cbbfe6', scale: 0.085 }); tt.position.set(-0.52, 1.1, 0); this.group.add(tt);
    this.group.rotation.z = Math.PI / 2 - 0.22;
    this.view = { cam: [0.15, 0.35, 1] };
  }
  // ---------- Violão / ukulele ----------
  fretX(n, scale) { return scale * (1 - Math.pow(2, -n / 12)); }
  buildFrets() {
    const inst = this.inst, S = inst.strings.length, F = inst.frets;
    const scale = 4.6 / (1 - Math.pow(2, -(F + 0.6) / 12));
    const len = this.fretX(F + 0.6, scale), gap = S === 6 ? 0.17 : 0.2, wid = gap * (S - 1) + 0.22;
    this.fscale = scale; this.fgap = gap; this.fS = S;
    const board = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, wid), this.mat(0x3b2518, { r: 0.7 }));
    board.position.set(len / 2 - 2.3, -0.05, 0); this.group.add(board);
    this.x0 = -2.3;
    const nut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, wid), this.mat(0xefe7d6)); nut.position.set(this.x0, 0, 0); this.group.add(nut);
    for (let n = 1; n <= F; n++) {
      const fr = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.04, wid), this.mat(0xc9ccd3, { r: 0.25, m: 0.9 }));
      fr.position.set(this.x0 + this.fretX(n, scale), 0.01, 0); this.group.add(fr);
      const mid = this.x0 + (this.fretX(n, scale) + this.fretX(n - 1, scale)) / 2;
      if ([3, 5, 7, 9, 15].includes(n)) { const d = new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), this.mat(0xe9e2d0)); d.rotation.x = -Math.PI / 2; d.position.set(mid, 0.0, 0); this.group.add(d); }
      if (n === 12) [-1, 1].forEach(s => { const d = new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), this.mat(0xe9e2d0)); d.rotation.x = -Math.PI / 2; d.position.set(mid, 0.0, s * gap); this.group.add(d); });
      const nl = label(String(n), { size: 34, color: '#8f86ad', scale: 0.08 }); nl.position.set(mid, -0.06, wid / 2 + 0.12); this.group.add(nl);
    }
    this.parts.strings = inst.strings.map((open, s) => {
      const z = this.stringZ(s);
      const th = S === 6 ? 0.006 + (5 - s) * 0.0022 : 0.008;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(th, th, len + 0.4, 8), this.mat(0xd9d4c8, { r: 0.3, m: 0.8 }));
      st.rotation.z = Math.PI / 2; st.position.set(this.x0 + len / 2, 0.05, z); this.group.add(st);
      const nm = label(inst.stringNames[s], { size: 34, color: '#cbbfe6', scale: 0.085 }); nm.position.set(this.x0 - 0.22, 0.05, z); this.group.add(nm);
      return st;
    });
    this.view = { cam: [0, 1.1, 0.75], pad: 0.92 };
  }
  stringZ(s) { return (s - (this.fS - 1) / 2) * this.fgap * -1; } // grave mais perto de quem olha
  // ---------- Violino ----------
  buildViolin() {
    this.fS = 4; this.fgap = 0.11;
    const scale = 6.2; this.fscale = scale; this.x0 = -1.6;
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.12); shape.lineTo(2.7, -0.21); shape.lineTo(2.7, 0.21); shape.lineTo(0, 0.12); shape.closePath();
    const fb = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false }), this.mat(0x16120f, { r: 0.4 }));
    fb.rotation.x = -Math.PI / 2; fb.position.set(this.x0, -0.06, 0); this.group.add(fb);
    const bodyM = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), this.mat(0x8a3f16, { r: 0.35 }));
    bodyM.scale.set(0.75, 0.12, 0.5); bodyM.position.set(this.x0 + 3.25, -0.2, 0); this.group.add(bodyM);
    const nut = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.26), this.mat(0xefe7d6)); nut.position.set(this.x0, 0, 0); this.group.add(nut);
    [2, 4, 5, 7].forEach((n, i) => {
      const x = this.x0 + this.fretX(n, scale);
      const tape = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.005, 0.32), this.mat(0xffffff, { e: 0xffffff, ei: 0.15 }));
      tape.position.set(x, 0.005, 0); this.group.add(tape);
      const tl = label(`dedo ${i + 1}`, { size: 28, color: '#8f86ad', scale: 0.07 }); tl.position.set(x, -0.05, 0.3); this.group.add(tl);
    });
    this.parts.strings = this.inst.strings.map((open, s) => {
      const z = this.stringZ(s);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 3.6, 8), this.mat(0xd9d4c8, { r: 0.3, m: 0.8 }));
      st.rotation.z = Math.PI / 2; st.position.set(this.x0 + 1.8, 0.04, z); this.group.add(st);
      const nm = label(this.inst.stringNames[s], { size: 32, color: '#cbbfe6', scale: 0.08 }); nm.position.set(this.x0 - 0.2, 0.04, z); this.group.add(nm);
      return st;
    });
    this.view = { cam: [0, 1.1, 0.7], pad: 0.95 };
  }
  // ---------- Voz ----------
  buildVoice(range) {
    const lo = range[0] - 2, hi = range[1] + 2;
    this.vlo = lo; this.vhi = hi;
    const H = 3.2, step = H / (hi - lo);
    this.vstep = step;
    this.parts.bars = {};
    for (let m = lo; m <= hi; m++) {
      const y = (m - lo) * step - H / 2;
      const black = isBlackKey(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(black ? 0.9 : 1.6, Math.min(0.06, step * 0.5), 0.1), this.mat(black ? 0x3a3152 : 0x5a4f78, { r: 0.6 }));
      bar.position.set(0, y, 0); this.group.add(bar);
      this.parts.bars[m] = bar;
      if (!black) { const l = label(midiName(m, 'solf'), { size: 30, color: '#b9afd6', scale: 0.08 }); l.position.set(-1.05, y, 0); this.group.add(l); }
    }
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 16), this.mat(0xffffff, { e: 0xffffff, ei: 0.6 }));
    this.ball.position.set(0.95, 0, 0.05); this.group.add(this.ball);
    this.view = { cam: [0.2, 0.05, 1], dist: 5, target: [0, 0, 0] };
  }
  voiceY(m) { return (m - this.vlo) * this.vstep - 3.2 / 2; }
  setLivePitch(midiFloat) {
    if (!this.ball) return;
    this.ballTarget = midiFloat ? Math.max(-1.8, Math.min(1.8, this.voiceY(midiFloat))) : null;
  }

  // ---------- Estado: nota atual, próxima e erro ----------
  show(cur, next, flash) {
    if (!this.inst) return;
    this.clearDyn();
    const v = this.inst.view;
    const col = m => new THREE.Color(pcColor(m));
    const marker = (pos, color, finger, ghost) => {
      const g = new THREE.Group();
      g.position.copy(pos);
      const s = new THREE.Mesh(new THREE.SphereGeometry(ghost ? 0.05 : 0.065, 24, 16), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: ghost ? 0.2 : 0.65, transparent: ghost, opacity: ghost ? 0.45 : 1 }));
      g.add(s);
      if (finger != null && !ghost) { const l = label(String(finger), { size: 46, color: '#17122b', bg: '#ffffff', scale: 0.11 }); l.position.set(0, 0.17, 0); g.add(l); }
      if (!ghost) { g.userData.base = 1; this.pulses.push(s); }
      this.dyn.add(g);
      return g;
    };
    if (v === 'piano') {
      const keys = this.parts.keys;
      for (const [m, k] of Object.entries(keys)) {
        const mm = +m;
        const isCur = cur && (cur.midi === mm || (cur.chord || []).includes(mm));
        const isNext = next && next.midi === mm && !isCur;
        const wrong = flash && flash.kind === 'wrong' && flash.played === mm;
        k.material.emissive.set(isCur ? col(mm) : wrong ? new THREE.Color(0xff3344) : isNext ? col(mm) : 0x000000);
        k.material.emissiveIntensity = isCur ? 0.75 : wrong ? 0.8 : isNext ? 0.22 : 0;
        const base = k.userData.base;
        this.tween(() => k.position.y, y => { k.position.y = y; }, isCur ? base - 0.05 : base);
      }
      if (cur && keys[cur.midi] && cur.fing) { const l = label(String(cur.fing.finger), { size: 46, color: '#17122b', bg: '#ffffff', scale: 0.13 }); l.position.copy(keys[cur.midi].position).add(new THREE.Vector3(0, 0.32, 0.35)); this.dyn.add(l); }
      if (next && keys[next.midi] && next.fing && (!cur || next.midi !== cur.midi)) { const l = label(String(next.fing.finger), { size: 40, color: '#ffffff', bg: 'rgba(255,255,255,0.18)', scale: 0.1 }); l.position.copy(keys[next.midi].position).add(new THREE.Vector3(0, 0.3, 0.35)); this.dyn.add(l); }
      if (cur && !keys[cur.midi]) this.outOfRange(cur);
      return;
    }
    if (v === 'recorder' || v === 'flute' || v === 'sax' || v === 'clarinet') {
      const curF = cur ? (cur.fing || windFingering(this.inst.id, cur.midi)) : null;
      const nextF = next ? (next.fing || windFingering(this.inst.id, next.midi)) : null;
      const wrongF = flash && flash.kind === 'wrong' && flash.played != null ? windFingering(this.inst.id, flash.played) : null;
      if (curF && curF.missing) this.outOfRange(cur);
      const c = cur ? col(cur.midi) : null;
      if (v === 'recorder') {
        this.parts.holes.forEach((g, i) => {
          const st = curF?.holes ? curF.holes[i] : 0;
          const nst = nextF?.holes ? nextF.holes[i] : 0;
          const wst = wrongF?.holes ? wrongF.holes[i] : null;
          const pos = g.position.clone();
          const z = i === 0 ? -0.16 : 0.16;
          if (st) {
            const cap = new THREE.Mesh(new THREE.CircleGeometry(0.055, 28, 0, st === 2 ? Math.PI : Math.PI * 2), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, side: THREE.DoubleSide }));
            cap.position.set(pos.x + (i === 0 ? this.thumbX : 0), pos.y, z);
            if (st === 2) cap.rotation.z = Math.PI / 2;
            this.dyn.add(cap); this.pulses.push(cap);
          }
          if (nst && !st) { const r = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.075, 28), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide })); r.position.set(pos.x + (i === 0 ? this.thumbX : 0), pos.y, z); this.dyn.add(r); }
          if (wst != null && wst !== st) { const r = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.095, 28), new THREE.MeshBasicMaterial({ color: 0xff3344, side: THREE.DoubleSide })); r.position.set(pos.x + (i === 0 ? this.thumbX : 0), pos.y, z + 0.005); this.dyn.add(r); }
          if (i === 0) { const o = new THREE.Mesh(new THREE.RingGeometry(0.045, 0.058, 24), new THREE.MeshBasicMaterial({ color: 0x8f86ad, side: THREE.DoubleSide })); o.position.set(pos.x + this.thumbX, pos.y, z - 0.001); this.dyn.add(o); }
        });
        return;
      }
      const keys = this.parts.keys;
      const ks = new Set(curF?.keys || []), nks = new Set(nextF?.keys || []), wks = wrongF?.keys ? new Set(wrongF.keys) : null;
      for (const [k, m] of Object.entries(keys)) {
        const on = ks.has(k);
        m.material.emissive.set(on ? c : 0x000000);
        m.material.emissiveIntensity = on ? 0.85 : 0;
        if (on) m.material.color.set(c); else m.material.color.set(v === 'clarinet' ? 0xcfd3da : v === 'flute' ? 0xe6e9ee : (['L1', 'L2', 'L3', 'R1', 'R2', 'R3'].includes(k) ? 0xf2ece0 : 0xe0bd6a));
        if (nks.has(k) && !on) { const r = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.1, 28), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false })); r.position.copy(m.position); r.lookAt(this.camera.position); this.dyn.add(r); }
        if (wks && wks.has(k) !== on) { const r = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.12, 28), new THREE.MeshBasicMaterial({ color: 0xff3344, side: THREE.DoubleSide, depthTest: false })); r.position.copy(m.position); r.lookAt(this.camera.position); this.dyn.add(r); }
      }
      return;
    }
    if (v === 'frets' || v === 'violin') {
      const strs = this.parts.strings;
      strs.forEach(s => { s.material.emissive.set(0x000000); s.material.emissiveIntensity = 0; });
      const posOf = f => {
        if (!f || f.s < 0) return null;
        const z = this.stringZ(f.s);
        const x = f.f === 0 ? this.x0 - 0.05 : this.x0 + (v === 'violin' ? this.fretX(f.f, this.fscale) - 0.04 : (this.fretX(f.f, this.fscale) + this.fretX(f.f - 1, this.fscale)) / 2 + 0.03);
        return new THREE.Vector3(x, 0.08, z);
      };
      if (cur && cur.fing) {
        const p = posOf(cur.fing);
        if (!p) this.outOfRange(cur);
        else {
          if (cur.fing.f === 0) { strs[cur.fing.s].material.emissive.set(col(cur.midi)); strs[cur.fing.s].material.emissiveIntensity = 1; const l = label('0', { size: 46, color: '#17122b', bg: '#ffffff', scale: 0.11 }); l.position.copy(p).add(new THREE.Vector3(0, 0.15, 0)); this.dyn.add(l); }
          else marker(p, col(cur.midi), cur.fing.finger, false);
        }
      }
      if (next && next.fing) { const p = posOf(next.fing); if (p && (!cur || !cur.fing || next.fing.s !== cur.fing.s || next.fing.f !== cur.fing.f)) marker(p, col(next.midi), null, true); }
      if (flash && flash.kind === 'wrong' && flash.played != null) {
        const S = this.inst.strings;
        let best = null;
        S.forEach((o, s) => { const f = flash.played - o; if (f >= 0 && f <= (this.inst.frets || 7) && (!best || Math.abs(f - (cur?.fing?.f ?? 0)) < Math.abs(best.f - (cur?.fing?.f ?? 0)))) best = { s, f }; });
        const p = posOf(best);
        if (p) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 8, 24), new THREE.MeshBasicMaterial({ color: 0xff3344 })); r.rotation.x = Math.PI / 2; r.position.copy(p); this.dyn.add(r); }
      }
      return;
    }
    if (v === 'voice') {
      for (const [m, b] of Object.entries(this.parts.bars)) {
        const mm = +m;
        const isCur = cur && cur.midi === mm, isNext = next && next.midi === mm && !isCur;
        b.material.emissive.set(isCur || isNext ? col(mm) : 0x000000);
        b.material.emissiveIntensity = isCur ? 0.9 : isNext ? 0.25 : 0;
        this.tween(() => b.scale.x, x => { b.scale.x = x; }, isCur ? 1.35 : 1);
      }
      if (cur) {
        const l = label(midiName(cur.midi, 'solf') + (cur.lyric ? ' · ' + cur.lyric : ''), { size: 44, color: '#17122b', bg: pcColor(cur.midi), scale: 0.15 });
        l.position.set(1.2, this.voiceY(cur.midi) + 0.02, 0.1); this.dyn.add(l);
      }
    }
  }
  outOfRange(cur) {
    const l = label(`${midiName(cur.midi)}: fora da extensão`, { size: 34, color: '#ffffff', bg: '#c0392b', scale: 0.12 });
    l.position.set(0, 1.4, 0.4); this.dyn.add(l);
  }
  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.renderer.dispose(); }
}
export { RECORDER_HOLES };
