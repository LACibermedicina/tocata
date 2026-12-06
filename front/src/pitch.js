// Tocata — detecção de altura (McLeod Pitch Method) e segmentação em notas
import { hzToMidi } from './music.js';

export function mpm(buf, sr, minHz = 60, maxHz = 1600, k = 0.9) {
  const N = buf.length;
  let rms = 0;
  for (let i = 0; i < N; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / N);
  if (rms < 0.01) return { hz: 0, clarity: 0, rms };
  const maxLag = Math.min(N - 2, Math.floor(sr / minHz)), minLag = Math.max(2, Math.floor(sr / maxHz));
  const nsdf = new Float32Array(maxLag + 1);
  for (let tau = minLag - 1; tau <= maxLag; tau++) {
    let acf = 0, m = 0;
    for (let i = 0, n = N - tau; i < n; i++) { const a = buf[i], b = buf[i + tau]; acf += a * b; m += a * a + b * b; }
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }
  // picos positivos entre cruzamentos por zero
  const peaks = [];
  let pos = false, best = -1;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (nsdf[tau - 1] <= 0 && nsdf[tau] > 0) { pos = true; best = tau; }
    else if (pos && nsdf[tau] > 0) { if (nsdf[tau] > nsdf[best]) best = tau; }
    else if (pos && nsdf[tau] <= 0) { peaks.push(best); pos = false; }
  }
  if (pos && best > 0) peaks.push(best);
  if (!peaks.length) return { hz: 0, clarity: 0, rms };
  const maxV = Math.max(...peaks.map(p => nsdf[p]));
  const chosen = peaks.find(p => nsdf[p] >= k * maxV);
  const t = chosen;
  const a = nsdf[t - 1], b = nsdf[t], c = nsdf[t + 1] ?? b;
  const den = a + c - 2 * b;
  const shift = den !== 0 ? (a - c) / (2 * den) : 0;
  const period = t + shift;
  return { hz: sr / period, clarity: b, rms };
}

// Converte quadros {t, midi, clarity} em ataques de nota estáveis
export class Segmenter {
  constructor(opts = {}) {
    this.minClarity = opts.minClarity ?? 0.8;
    this.stableFrames = opts.stableFrames ?? 3;
    this.cur = null; this.cand = null; this.silence = 0;
  }
  push(fr, emit) {
    const ok = fr.midi > 0 && fr.clarity >= this.minClarity;
    const rms = fr.rms ?? 0;
    if (!ok) {
      this.silence++;
      if (this.silence >= 3 && this.cur) { emit({ type: 'end', note: this.cur, t: fr.t }); this.cur = null; }
      this.cand = null;
      if (this.cur) this.cur.dip = true;
      return;
    }
    this.silence = 0;
    const r = Math.round(fr.midi);
    if (this.cur && Math.abs(fr.midi - this.cur.midi) < 0.6) {
      // rearticulação da mesma nota: queda de energia seguida de novo ataque
      if (rms) {
        if (rms < this.cur.peak * 0.45) this.cur.dip = true;
        else if (this.cur.dip && rms > this.cur.peak * 0.7) {
          emit({ type: 'end', note: this.cur, t: fr.t });
          this.cur = { midi: r, frames: [fr], peak: rms };
          emit({ type: 'on', note: this.cur, t: fr.t });
          return;
        }
        this.cur.peak = Math.max(this.cur.peak * 0.995, rms);
      }
      this.cur.frames.push(fr);
      return;
    }
    if (this.cand && Math.abs(fr.midi - this.cand.midi) < 0.6) {
      this.cand.frames.push(fr);
      if (this.cand.frames.length >= this.stableFrames) {
        if (this.cur) emit({ type: 'end', note: this.cur, t: fr.t });
        this.cur = this.cand; this.cand = null;
        this.cur.peak = Math.max(...this.cur.frames.map(f => f.rms ?? 0));
        emit({ type: 'on', note: this.cur, t: this.cur.frames[0].t });
      }
    } else this.cand = { midi: r, frames: [fr] };
  }
}
export const centsOf = (note, target) => {
  const fs = note.frames.slice(1);
  if (!fs.length) return Math.round((note.frames[0].midi - target) * 100);
  const avg = fs.reduce((s, f) => s + f.midi, 0) / fs.length;
  return Math.round((avg - target) * 100);
};

// Análise offline de uma gravação (AudioBuffer) → lista de ataques
export async function analyzeBuffer(audioBuf, a4 = 440, onProgress) {
  const sr = 22050;
  const len = Math.ceil(audioBuf.duration * sr);
  const off = new OfflineAudioContext(1, len, sr);
  const src = off.createBufferSource(); src.buffer = audioBuf; src.connect(off.destination); src.start();
  const mono = (await off.startRendering()).getChannelData(0);
  const W = 1024, hop = 128;
  const frames = [];
  const seg = new Segmenter({ stableFrames: 3 });
  const events = [];
  const total = Math.floor((mono.length - W) / hop);
  for (let i = 0; i < total; i++) {
    const s = i * hop;
    const r = mpm(mono.subarray(s, s + W), sr, 70, 1400);
    const fr = { t: (s + W / 2) / sr, midi: r.hz ? hzToMidi(r.hz, a4) : 0, clarity: r.clarity, rms: r.rms };
    frames.push(fr);
    seg.push(fr, e => events.push(e));
    if (onProgress && i % 200 === 0) { onProgress(i / total); await new Promise(res => setTimeout(res, 0)); }
  }
  return { frames, onsets: events.filter(e => e.type === 'on').map(e => ({ t: e.t, note: e.note })) };
}
