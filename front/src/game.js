// Tocata — palco do jogo em Canvas: fall notes, pista por corda e partitura rolante
import { pcColor, midiName, NAMES_SOLF, NAMES_EN, transposeKey, tracksDe } from './music.js';
import { INSTRUMENTS, RECORDER } from './instruments.js';

const isBlack = m => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
const STATE_COL = { perfect: '#7CF2B0', good: '#FFD25A', wrong: '#FF5A6A', miss: '#FF5A6A' };

export class Stage {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.mode = 'fall'; this.names = 'solf';
    this.targets = []; this.extras = []; this.fx = [];
    this.detected = null; this.lookSec = 3.2;
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas);
    this.resize();
  }
  resize() {
    const r = this.cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(50, r.width); this.H = Math.max(50, r.height);
    this.cv.width = Math.round(this.W * d); this.cv.height = Math.round(this.H * d);
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.layout();
  }
  setup({ targets, others = [], instId, score, mode, names, transpDisplay = 0, staffShow = 'all', partIdx = 0, partes = null, shift = 0 }) {
    this.targets = targets; this.others = others; this.inst = INSTRUMENTS[instId]; this.score = score;
    this.staffShow = staffShow; this.partIdx = partIdx; this.shift = shift;
    this.minhas = new Set(partes || [partIdx]); // pautas da track escolhida (o piano tem duas)
    this.mode = mode || this.mode; this.names = names || this.names; this.transpDisplay = transpDisplay;
    this.fx = [];
    this.layout();
  }
  noteLabel(m) {
    const pc = ((m % 12) + 12) % 12;
    return (this.names === 'en' ? NAMES_EN : NAMES_SOLF)[pc];
  }
  layout() {
    if (!this.inst) return;
    const W = this.W, H = this.H;
    this.hitY = H - (this.mode === 'fall' && this.inst.view === 'piano' ? Math.min(110, H * 0.2) : 54);
    this.lanes = null;
    if (this.mode === 'fall' && this.inst.view === 'piano') {
      const ms = this.targets.map(t => t.midi).concat(this.others.map(t => t.midi));
      let lo = Math.min(...ms, 60), hi = Math.max(...ms, 71);
      lo = Math.floor(lo / 12) * 12; hi = Math.ceil((hi + 1) / 12) * 12 - 1;
      const whites = []; for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
      const ww = (W - 16) / whites.length;
      const x = {};
      whites.forEach((m, i) => { x[m] = { x: 8 + i * ww, w: ww, black: false }; });
      for (let m = lo; m <= hi; m++) if (isBlack(m)) x[m] = { x: x[m - 1].x + ww * 0.68, w: ww * 0.64, black: true };
      this.keys = { lo, hi, x, ww };
      this.xOf = m => { const k = x[Math.round(m)]; if (!k) return null; return k.x + k.w / 2 + (m - Math.round(m)) * ww * 0.5; };
      this.wOf = m => (x[m] ? x[m].w - 3 : ww - 3);
    } else if (this.mode === 'highway' && this.inst.strings) {
      const n = this.inst.strings.length, lw = (W - 80) / n;
      this.lanes = this.inst.strings.map((o, s) => ({ s, x: 60 + s * lw, w: lw }));
      this.xOf = (m, f) => (f && f.s >= 0 ? this.lanes[f.s].x + lw / 2 : null);
      this.wOf = () => lw * 0.72;
    } else {
      const used = [...new Set(this.targets.map(t => t.midi))].sort((a, b) => a - b);
      if (!used.length) used.push(60);
      const lw = (W - 40) / used.length;
      this.lanes = used.map((m, i) => ({ m, x: 20 + i * lw, w: lw }));
      const idx = new Map(used.map((m, i) => [m, i]));
      this.xOf = m => {
        const r = Math.round(m);
        if (idx.has(r)) return 20 + idx.get(r) * lw + lw / 2 + (m - r) * lw * 0.8;
        // fora das raias: interpola entre vizinhas
        let i = used.findIndex(u => u > m); if (i < 0) i = used.length; const a = used[i - 1] ?? used[0] - 2, b = used[i] ?? used[used.length - 1] + 2;
        const fa = i - 1, t = (m - a) / (b - a);
        return 20 + (fa + t) * lw + lw / 2;
      };
      this.wOf = () => Math.min(lw - 8, 120);
    }
  }
  burst(x, y, color, text) {
    for (let i = 0; i < 14; i++) { const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 160; this.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80, life: 0.6, max: 0.6, color, r: 2 + Math.random() * 3 }); }
    if (text) this.fx.push({ x, y: y - 26, vx: 0, vy: -40, life: 0.9, max: 0.9, color, text });
  }
  flashTarget(t, kind, text) {
    const x = this.mode === 'staff' ? this.W * 0.25 : this.xOf(t.midi, t.fing);
    if (x == null) return;
    this.burst(x, this.mode === 'staff' ? (this.staffShow === 'voice' ? this.staffY(t.midi) : this.yNaPauta(t.midi)) : this.hitY, STATE_COL[kind] || '#fff', text);
  }
  draw(beat, bps, dt) {
    const c = this.ctx, W = this.W, H = this.H;
    c.clearRect(0, 0, W, H);
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#120e24'); g.addColorStop(1, '#221a3e');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    if (!this.inst) return;
    if (this.mode === 'staff') { if (this.staffShow === 'voice') this.drawStaff(beat, bps); else this.drawSistema(beat); } else this.drawFall(beat, bps);
    // efeitos
    for (const f of this.fx) {
      f.life -= dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 300 * dt * (f.text ? 0 : 1);
      const a = Math.max(0, f.life / f.max);
      c.globalAlpha = a;
      if (f.text) { c.font = '700 16px Outfit, Inter, sans-serif'; c.textAlign = 'center'; c.fillStyle = f.color; c.fillText(f.text, f.x, f.y); }
      else { c.fillStyle = f.color; c.beginPath(); c.arc(f.x, f.y, f.r, 0, 7); c.fill(); }
    }
    c.globalAlpha = 1;
    this.fx = this.fx.filter(f => f.life > 0);
  }
  drawFall(beat, bps) {
    const c = this.ctx, W = this.W, H = this.H, hitY = this.hitY;
    const ppb = (hitY - 10) / (this.lookSec * bps);
    // raias
    if (this.lanes) {
      this.lanes.forEach((l, i) => {
        c.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
        c.fillRect(l.x, 0, l.w, hitY);
      });
    }
    // compassos
    c.font = '600 11px Inter, sans-serif'; c.textAlign = 'left';
    (this.score?.measureStarts || []).forEach((m, i) => {
      const y = hitY - (m - beat) * ppb;
      if (y < -10 || y > hitY) return;
      c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = 1; c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
      c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillText(String(i + 1), 4, y - 3);
    });
    // acompanhamento (fantasma)
    if (this.inst.view === 'piano' && this.mode === 'fall') {
      for (const n of this.others) {
        const y1 = hitY - (n.start - beat) * ppb, y0 = y1 - n.dur * ppb;
        if (y1 < 0 || y0 > hitY) continue;
        const x = this.xOf(n.midi); if (x == null) continue;
        c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(x - this.wOf(n.midi) / 2, y0, this.wOf(n.midi), y1 - y0 - 1);
      }
    }
    // notas (recortadas na linha de ataque)
    c.save(); c.beginPath(); c.rect(0, 0, W, hitY + 3); c.clip();
    for (const t of this.targets) {
      const y1 = hitY - (t.start - beat) * ppb, y0 = y1 - Math.max(t.dur * ppb, 10);
      if (y0 > H || y1 < -20) continue;
      const x = this.xOf(t.midi, t.fing); if (x == null) continue;
      const w = this.wOf(t.midi);
      const col = pcColor(t.midi);
      const judged = t.state && t.state !== 'pending';
      const bad = t.state === 'wrong' || t.state === 'miss';
      c.globalAlpha = judged ? (bad ? 0.35 : 0.55) : 1;
      c.fillStyle = col;
      c.beginPath(); c.roundRect(x - w / 2, y0, w, y1 - y0 - 2, 7); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(x - w / 2 + 3, y0 + 3, 3, Math.max(0, y1 - y0 - 8));
      if (judged) { c.strokeStyle = STATE_COL[t.state]; c.lineWidth = 2.5; c.stroke(); }
      c.globalAlpha = 1;
      // rótulo
      const hgt = y1 - y0;
      if (hgt > 18 && w > 22) {
        c.fillStyle = '#17122b'; c.font = `700 ${Math.min(14, w / 3.2)}px Outfit, Inter, sans-serif`; c.textAlign = 'center';
        let txt = this.noteLabel(t.midi + this.transpDisplay);
        if (this.mode === 'highway' && t.fing) txt = t.fing.f === 0 ? '0' : `${t.fing.f}`;
        c.fillText(txt, x, y1 - 7);
        if (this.mode === 'highway' && t.fing && t.fing.finger && hgt > 34) { c.font = '600 10px Inter, sans-serif'; c.fillText('dedo ' + t.fing.finger, x, y1 - 21); }
        if (this.inst.view === 'recorder' && hgt > 54 && w > 26) this.miniRecorder(x, y1 - 24, RECORDER[t.midi]);
      }
      if (bad && y1 > hitY - 40 && y1 < hitY + 20) { c.strokeStyle = '#FF5A6A'; c.lineWidth = 3; c.beginPath(); c.moveTo(x - 7, y1 - 14); c.lineTo(x + 7, y1); c.moveTo(x + 7, y1 - 14); c.lineTo(x - 7, y1); c.stroke(); }
    }
    c.restore();
    // linha de ataque
    const hg = c.createLinearGradient(0, hitY - 6, 0, hitY + 6); hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(0.5, 'rgba(255,255,255,0.85)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = hg; c.fillRect(0, hitY - 6, W, 12);
    // teclado / trilho de nomes
    if (this.inst.view === 'piano' && this.mode === 'fall') this.drawKeyboard(beat);
    else if (this.lanes) {
      c.font = '700 13px Outfit, Inter, sans-serif'; c.textAlign = 'center';
      this.lanes.forEach(l => {
        if (l.m != null) { c.fillStyle = pcColor(l.m); c.globalAlpha = 0.9; c.beginPath(); c.roundRect(l.x + 3, hitY + 12, l.w - 6, 28, 8); c.fill(); c.globalAlpha = 1; c.fillStyle = '#17122b'; c.fillText(this.noteLabel(l.m + this.transpDisplay) + (l.w > 60 ? (Math.floor((l.m + this.transpDisplay) / 12) - 1) : ''), l.x + l.w / 2, hitY + 31); }
        else { c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillText(this.inst.stringNames[l.s], l.x + l.w / 2, hitY + 31); c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 1 + (this.inst.strings.length - l.s) * 0.4; c.beginPath(); c.moveTo(l.x + l.w / 2, 0); c.lineTo(l.x + l.w / 2, hitY); c.stroke(); }
      });
    }
    // altura detectada
    if (this.detected) {
      const x = this.mode === 'highway' ? null : this.xOf(this.detected.midi);
      if (x != null) {
        const col = this.detected.ok ? '#7CF2B0' : '#ffffff';
        c.fillStyle = col; c.globalAlpha = 0.9;
        c.beginPath(); c.moveTo(x, hitY - 4); c.lineTo(x - 8, hitY - 18); c.lineTo(x + 8, hitY - 18); c.closePath(); c.fill();
        c.globalAlpha = 0.25; c.fillRect(x - 2, 0, 4, hitY - 18); c.globalAlpha = 1;
      }
    }
  }
  miniRecorder(x, y, holes) {
    if (!holes) return;
    const c = this.ctx;
    for (let i = 0; i < 8; i++) {
      const yy = y - (8 - i) * 5.2;
      c.beginPath(); c.arc(x + (i === 0 ? -6 : 0), yy, 2.1, 0, 7);
      c.fillStyle = holes[i] === 1 ? '#17122b' : holes[i] === 2 ? 'rgba(23,18,43,0.5)' : 'rgba(255,255,255,0.65)';
      c.fill();
    }
  }
  drawKeyboard() {
    const c = this.ctx, k = this.keys, top = this.hitY + 6, h = this.H - top - 4;
    const active = new Set(this.targets.filter(t => t.state === 'pending' && Math.abs(t.start - (this._beat ?? -99)) < 0.05).map(t => t.midi));
    for (const [m, kk] of Object.entries(k.x)) if (!kk.black) {
      c.fillStyle = active.has(+m) ? pcColor(+m) : '#f6f2e8'; c.beginPath(); c.roundRect(kk.x + 1, top, kk.w - 2, h, [0, 0, 5, 5]); c.fill();
      if (+m % 12 === 0) { c.fillStyle = '#6b6488'; c.font = '600 10px Inter, sans-serif'; c.textAlign = 'center'; c.fillText(this.noteLabel(+m) + (Math.floor(+m / 12) - 1), kk.x + kk.w / 2, top + h - 6); }
    }
    for (const [m, kk] of Object.entries(k.x)) if (kk.black) { c.fillStyle = active.has(+m) ? pcColor(+m) : '#15131c'; c.beginPath(); c.roundRect(kk.x, top, kk.w, h * 0.62, [0, 0, 4, 4]); c.fill(); }
    if (this.detected) {
      const m = Math.round(this.detected.midi), kk = k.x[m];
      if (kk) { c.fillStyle = 'rgba(124,242,176,0.55)'; c.fillRect(kk.x + 2, top + (kk.black ? h * 0.4 : h * 0.7), kk.w - 4, 8); }
    }
  }
  // ---------- partitura rolante ----------
  staffGeom() {
    const H = this.H, gap = Math.max(9, Math.min(14, H / 22));
    const mid = H * 0.5;
    const disp = this.targets.map(t => t.midi + this.transpDisplay);
    const med = disp.length ? disp.slice().sort((a, b) => a - b)[Math.floor(disp.length / 2)] : 67;
    const clef = med >= 57 ? 'G' : 'F';
    return { gap, mid, clef };
  }
  diatonic(m) {
    const flats = (this.score?.keyFifths || 0) < 0;
    const pc = ((m % 12) + 12) % 12, oct = Math.floor(m / 12) - 1;
    const stepSharp = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6], stepFlat = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
    const st = (flats ? stepFlat : stepSharp)[pc];
    const nat = [0, 2, 4, 5, 7, 9, 11][st];
    return { idx: oct * 7 + st, acc: pc - nat };
  }
  staffY(m) {
    const { gap, mid, clef } = this.staffGeom();
    const ref = clef === 'G' ? 4 * 7 + 6 : 3 * 7 + 1; // linha do meio: Si4 (sol) ou Ré3 (fá)
    const d = this.diatonic(m + this.transpDisplay).idx - ref;
    return mid - d * gap / 2;
  }
  drawStaff(beat, bps) {
    const c = this.ctx, W = this.W, H = this.H;
    const { gap, mid, clef } = this.staffGeom();
    const px = Math.max(70, Math.min(140, W / 7));
    const playX = W * 0.25;
    c.fillStyle = '#fbfaf6'; c.fillRect(0, mid - gap * 6, W, gap * 12);
    c.strokeStyle = '#3a3550'; c.lineWidth = 1;
    for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(0, mid + i * gap); c.lineTo(W, mid + i * gap); c.stroke(); }
    c.fillStyle = '#17122b'; c.font = `${gap * 4.2}px serif`; c.textAlign = 'left';
    c.fillText(clef === 'G' ? '𝄞' : '𝄢', 6, mid + (clef === 'G' ? gap * 1.45 : gap * 0.9));
    const xOfB = b => playX + (b - beat) * px;
    (this.score?.measureStarts || []).forEach((m, i) => {
      const x = xOfB(m); if (x < 40 || x > W) return;
      c.strokeStyle = '#3a3550'; c.beginPath(); c.moveTo(x - 6, mid - gap * 2); c.lineTo(x - 6, mid + gap * 2); c.stroke();
      c.fillStyle = '#8a84a3'; c.font = '600 10px Inter, sans-serif'; c.fillText(String(i + 1), x - 4, mid - gap * 2 - 5);
    });
    for (const t of this.targets) {
      const x = xOfB(t.start);
      if (x < 40 || x > W + 20) continue;
      const y = this.staffY(t.midi);
      const { acc } = this.diatonic(t.midi + this.transpDisplay);
      // linhas suplementares
      c.strokeStyle = '#3a3550';
      for (let ly = mid + gap * 3; ly <= y + 1; ly += gap) { c.beginPath(); c.moveTo(x - 10, ly); c.lineTo(x + 10, ly); c.stroke(); }
      for (let ly = mid - gap * 3; ly >= y - 1; ly -= gap) { c.beginPath(); c.moveTo(x - 10, ly); c.lineTo(x + 10, ly); c.stroke(); }
      const col = t.state && t.state !== 'pending' ? { perfect: '#169b62', good: '#c99400', wrong: '#d92d3e', miss: '#d92d3e' }[t.state] : '#17122b';
      c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 1.6;
      c.save(); c.translate(x, y); c.rotate(-0.35); c.beginPath(); c.ellipse(0, 0, gap * 0.62, gap * 0.44, 0, 0, 7);
      if (t.dur >= 2) c.stroke(); else c.fill(); c.restore();
      if (t.dur < 4) { const up = y > mid; c.beginPath(); c.moveTo(x + (up ? gap * 0.58 : -gap * 0.58), y); c.lineTo(x + (up ? gap * 0.58 : -gap * 0.58), y + (up ? -gap * 3.3 : gap * 3.3)); c.stroke(); if (t.dur <= 0.5) { const sx = x + (up ? gap * 0.58 : -gap * 0.58), sy = y + (up ? -gap * 3.3 : gap * 3.3); c.beginPath(); c.moveTo(sx, sy); c.quadraticCurveTo(sx + gap, sy + (up ? gap : -gap), sx + gap * 0.6, sy + (up ? gap * 2 : -gap * 2)); c.stroke(); } }
      if (t.dur === 1.5 || t.dur === 3 || t.dur === 0.75) { c.beginPath(); c.arc(x + gap, y - 2, 2, 0, 7); c.fill(); }
      if (acc) { c.font = `${gap * 1.6}px serif`; c.textAlign = 'right'; c.fillText(acc > 0 ? '♯' : '♭', x - gap * 0.8, y + gap * 0.5); }
      if (t.lyric) { c.fillStyle = '#5b5577'; c.font = '600 12px Inter, sans-serif'; c.textAlign = 'center'; c.fillText(t.lyric, x, mid + gap * 4.6); }
    }
    c.fillStyle = 'rgba(255,90,106,0.85)'; c.fillRect(playX - 1.5, mid - gap * 5, 3, gap * 10);
    if (this.detected) { const y = this.staffY(this.detected.midi); c.fillStyle = this.detected.ok ? '#169b62' : '#6a4ba1'; c.beginPath(); c.arc(playX, y, gap * 0.45, 0, 7); c.fill(); }
  }

  // ---------- partitura completa: todas as pautas (ou só a parte escolhida), acordes, claves e armadura ----------
  pautasVisiveis() {
    const ps = (this.score?.parts || []).map((p, i) => ({ p, i })).filter(x => x.p.notes.length);
    return this.staffShow === 'part' ? ps.filter(x => this.minhas.has(x.i)) : ps;
  }
  sistemaGeom() {
    const ps = this.pautasVisiveis(), n = Math.max(1, ps.length);
    const gap = Math.max(5, Math.min(13, (this.H - 24) / (n * 11)));
    const alto = gap * 11, topo = (this.H - alto * n) / 2;
    const trk = new Map(); tracksDe(this.score).forEach((tk, k) => tk.partes.forEach(i => trk.set(i, k)));
    return ps.map((x, k) => {
      const notas = x.p.notes, med = notas.length ? notas.map(q => q.midi).sort((a, b) => a - b)[notas.length >> 1] : 67;
      return { ...x, gap, mid: topo + alto * k + alto / 2, clef: x.p.clef || (med < 57 ? 'F' : 'G'), minha: this.minhas.has(x.i), trk: trk.get(x.i) };
    });
  }
  // posição vertical de uma altura numa pauta (clave de sol, fá ou dó)
  yPauta(m, st, transp = 0) {
    const ref = st.clef === 'G' ? 4 * 7 + 6 : st.clef === 'F' ? 3 * 7 + 1 : 4 * 7 + 0; // linha do meio: Si4, Ré3, Dó4
    return st.mid - (this.diatonic(m + transp).idx - ref) * st.gap / 2;
  }
  yNaPauta(midi) {
    const st = this.sistemaGeom().find(x => x.minha) || this.sistemaGeom()[0];
    return st ? this.yPauta(midi - this.shift, st, st.minha ? this.transpDisplay : 0) : this.H / 2;
  }
  drawSistema(beat) {
    const c = this.ctx, W = this.W, H = this.H;
    const sts = this.sistemaGeom();
    if (!sts.length) return;
    const gap = sts[0].gap;
    const chave = sts.some((x, k) => k && x.trk === sts[k - 1].trk) ? gap * 1.3 : 0; // espaço para a chave do piano
    const px = Math.max(60, Math.min(150, W / 7)), playX = W * 0.25, x0 = gap * 9 + chave;
    const xOfB = b => playX + (b - beat) * px;
    const kf = this.score?.keyFifths || 0;
    // estado de cada nota tocada (alvo) pela posição na parte escolhida
    const estado = new Map(this.targets.map(t => [`${t.start.toFixed(4)}|${t.midi - this.shift}`, t.state]));
    c.fillStyle = '#fbfaf6'; c.fillRect(0, sts[0].mid - gap * 5, W, sts.at(-1).mid - sts[0].mid + gap * 10);
    for (const st of sts) {
      const { mid } = st, tr = st.minha ? this.transpDisplay : 0;
      if (st.minha && sts.length > 1) { c.fillStyle = 'rgba(124,92,214,0.10)'; c.fillRect(0, mid - gap * 4.4, W, gap * 8.8); }
      c.strokeStyle = '#3a3550'; c.lineWidth = 1;
      for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(0, mid + i * gap); c.lineTo(W, mid + i * gap); c.stroke(); }
      // nome da pauta
      c.font = `${st.minha ? 700 : 600} ${Math.max(9, gap * 0.95)}px Inter, sans-serif`; c.textAlign = 'left';
      c.fillStyle = st.minha ? '#5b3fc4' : '#8a84a3';
      c.fillText(st.p.name + (st.minha && this.shift ? ` (${this.shift > 0 ? '+' : ''}${this.shift / 12 === Math.round(this.shift / 12) ? (this.shift / 12) + ' 8ª' : this.shift + ' st'})` : ''), 4, mid - gap * 2.7);
      // notas (desenhadas antes da clave, que fica por cima num fundo claro)
      const grupos = new Map();
      for (const n of st.p.notes) { const x = xOfB(n.start); if (x < x0 - 10 || x > W + 20) continue; const k = n.start.toFixed(4); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(n); }
      for (const [k, ns] of grupos) {
        const x = xOfB(+k);
        const ys = ns.map(n => this.yPauta(n.midi, st, tr)).sort((a, b) => a - b);
        const sobe = (ys[0] + ys.at(-1)) / 2 > mid;
        let ultimoY = null;
        for (const n of ns.slice().sort((a, b) => b.midi - a.midi)) {
          const y = this.yPauta(n.midi, st, tr), estN = st.minha ? estado.get(`${n.start.toFixed(4)}|${n.midi}`) : undefined;
          const col = estN && estN !== 'pending' ? { perfect: '#169b62', good: '#c99400', wrong: '#d92d3e', miss: '#d92d3e' }[estN] : st.minha ? '#17122b' : '#4d4866';
          c.strokeStyle = '#3a3550'; c.lineWidth = 1;
          for (let ly = mid + gap * 3; ly <= y + 1; ly += gap) { c.beginPath(); c.moveTo(x - gap, ly); c.lineTo(x + gap, ly); c.stroke(); }
          for (let ly = mid - gap * 3; ly >= y - 1; ly -= gap) { c.beginPath(); c.moveTo(x - gap, ly); c.lineTo(x + gap, ly); c.stroke(); }
          const dx = ultimoY != null && Math.abs(y - ultimoY) < gap * 0.6 ? gap * 1.15 : 0; // segunda: cabeça ao lado
          ultimoY = dx ? null : y;
          c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 1.5;
          c.save(); c.translate(x + dx, y); c.rotate(-0.35); c.beginPath(); c.ellipse(0, 0, gap * 0.62, gap * 0.44, 0, 0, 7);
          if (n.dur >= 2) c.stroke(); else c.fill(); c.restore();
          if ([1.5, 3, 0.75].some(d => Math.abs(n.dur - d) < 1e-3)) { c.beginPath(); c.arc(x + dx + gap, y - 2, Math.max(1.5, gap * 0.16), 0, 7); c.fill(); }
          const ac = this.acidente(n.midi + tr, tr ? transposeKey(kf, tr) : kf);
          if (ac) { c.font = `${gap * 1.5}px serif`; c.textAlign = 'right'; c.fillText(ac, x - gap * 0.75, y + gap * 0.5); }
          if (n.lyric) { c.fillStyle = st.minha ? '#5b5577' : '#8a84a3'; c.font = `600 ${Math.max(9, gap)}px Inter, sans-serif`; c.textAlign = 'center'; c.fillText(n.lyric, x, mid + gap * 4.2); }
        }
        const dmin = Math.min(...ns.map(n => n.dur));
        if (dmin < 4) {
          const colH = st.minha ? '#17122b' : '#4d4866';
          c.strokeStyle = colH; c.lineWidth = 1.4;
          const sx = x + (sobe ? gap * 0.58 : -gap * 0.58), y1 = sobe ? ys.at(-1) : ys[0], y2 = sobe ? ys[0] - gap * 3.2 : ys.at(-1) + gap * 3.2;
          c.beginPath(); c.moveTo(sx, y1); c.lineTo(sx, y2); c.stroke();
          const flags = dmin <= 0.25 + 1e-3 ? 2 : dmin <= 0.5 + 1e-3 ? 1 : 0;
          for (let f = 0; f < flags; f++) { const fy = y2 + (sobe ? f * gap * 0.8 : -f * gap * 0.8); c.beginPath(); c.moveTo(sx, fy); c.quadraticCurveTo(sx + gap, fy + (sobe ? gap : -gap), sx + gap * 0.6, fy + (sobe ? gap * 2 : -gap * 2)); c.stroke(); }
        }
      }
      // clave e armadura fixas à esquerda
      c.fillStyle = '#fbfaf6'; c.fillRect(0, mid - gap * 2.4, x0 - 6, gap * 4.8);
      if (st.minha && sts.length > 1) { c.fillStyle = 'rgba(124,92,214,0.10)'; c.fillRect(0, mid - gap * 2.4, x0 - 6, gap * 4.8); }
      c.strokeStyle = '#3a3550'; c.lineWidth = 1;
      for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(0, mid + i * gap); c.lineTo(x0 - 6, mid + i * gap); c.stroke(); }
      c.fillStyle = '#17122b'; c.font = `${gap * 4.2}px serif`; c.textAlign = 'left';
      c.fillText(st.clef === 'G' ? '𝄞' : st.clef === 'F' ? '𝄢' : '𝄡', 2 + chave, mid + (st.clef === 'G' ? gap * 1.45 : st.clef === 'F' ? gap * 0.9 : gap * 1.5));
      this.armadura(st, tr ? transposeKey(kf, tr) : kf, gap * 3.1 + chave);
    }
    // chave ligando as pautas de uma mesma track (piano: clave de sol e de fá)
    for (let i = 0; i < sts.length - 1; i++) {
      let j = i; while (j + 1 < sts.length && sts[j + 1].trk === sts[i].trk) j++;
      if (j > i) {
        const y1 = sts[i].mid - gap * 2, y2 = sts[j].mid + gap * 2, ym = (y1 + y2) / 2, x = gap * 1.15, w = gap * 0.7;
        c.fillStyle = sts[i].minha ? '#5b3fc4' : '#3a3550';
        c.beginPath(); c.moveTo(x, y1);
        c.bezierCurveTo(x - w, y1 + (ym - y1) * 0.15, x + w * 0.2, ym - (ym - y1) * 0.25, x - w, ym);
        c.bezierCurveTo(x + w * 0.2, ym + (y2 - ym) * 0.25, x - w, y2 - (y2 - ym) * 0.15, x, y2);
        c.bezierCurveTo(x - w * 1.5, y2 - (y2 - ym) * 0.15, x - w * 0.5, ym + (y2 - ym) * 0.25, x - w * 1.3, ym);
        c.bezierCurveTo(x - w * 0.5, ym - (ym - y1) * 0.25, x - w * 1.5, y1 + (ym - y1) * 0.15, x, y1);
        c.fill();
        c.fillRect(chave - 1, y1, 1.5, y2 - y1);
        i = j;
      }
    }
    // barras de compasso atravessando o sistema
    (this.score?.measureStarts || []).forEach((m, i) => {
      const x = xOfB(m); if (x < x0 || x > W) return;
      c.strokeStyle = '#3a3550'; c.lineWidth = 1;
      for (const st of sts) { c.beginPath(); c.moveTo(x - 6, st.mid - gap * 2); c.lineTo(x - 6, st.mid + gap * 2); c.stroke(); }
      c.fillStyle = '#8a84a3'; c.font = `600 ${Math.max(9, gap * 0.85)}px Inter, sans-serif`; c.textAlign = 'left'; c.fillText(String(i + 1), x - 4, sts[0].mid - gap * 2 - 4);
    });
    c.fillStyle = 'rgba(255,90,106,0.85)'; c.fillRect(playX - 1.5, sts[0].mid - gap * 4, 3, sts.at(-1).mid - sts[0].mid + gap * 8);
    if (this.detected) {
      const y = this.yNaPauta(this.detected.midi);
      c.fillStyle = this.detected.ok ? '#169b62' : '#6a4ba1'; c.beginPath(); c.arc(playX, y, gap * 0.45, 0, 7); c.fill();
    }
  }
  // acidente a mostrar, considerando a armadura (sem memória dentro do compasso)
  acidente(m, kf) {
    const { idx, acc } = this.diatonic(m);
    const passo = ((idx % 7) + 7) % 7; // 0=Dó … 6=Si
    const ordemS = [3, 0, 4, 1, 5, 2, 6], ordemB = [6, 2, 5, 1, 4, 0, 3];
    const naArmadura = kf > 0 ? (ordemS.slice(0, kf).includes(passo) ? 1 : 0) : kf < 0 ? (ordemB.slice(0, -kf).includes(passo) ? -1 : 0) : 0;
    if (acc === naArmadura) return '';
    return acc > 0 ? '♯' : acc < 0 ? '♭' : '♮';
  }
  armadura(st, kf, x0) {
    if (!kf) return;
    const c = this.ctx, g = st.gap;
    // posições (índice diatônico) na clave de sol; fá e dó deslocam
    const S = [5 * 7 + 3, 5 * 7 + 0, 5 * 7 + 4, 5 * 7 + 1, 4 * 7 + 5, 5 * 7 + 2, 4 * 7 + 6], B = [4 * 7 + 6, 5 * 7 + 2, 4 * 7 + 5, 5 * 7 + 1, 4 * 7 + 4, 5 * 7 + 0, 4 * 7 + 3];
    const desloc = st.clef === 'F' ? -14 : st.clef === 'C' ? -7 : 0, ref = 4 * 7 + 6;
    const lista = (kf > 0 ? S : B).slice(0, Math.abs(kf));
    c.fillStyle = '#17122b'; c.font = `${g * 1.5}px serif`; c.textAlign = 'left';
    lista.forEach((d, k) => { const y = st.mid - (d + desloc - ref) * g / 2; c.fillText(kf > 0 ? '♯' : '♭', x0 + k * g * 0.75, y + g * 0.5); });
  }
}
