// Tocata — síntese Web Audio (sem amostras): piano, sopros, cordas, voz e metrônomo
import { midiToHz } from './music.js';

export class Synth {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    // limitador no fim: acordes do piano somados não passam do teto (alto-falante de celular distorce perto de 1,0)
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -4; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    const teto = ctx.createGain(); teto.gain.value = 0.85;
    this.out.connect(comp).connect(lim).connect(teto).connect(ctx.destination);
    this.waves = {};
    this.ks = new Map();
    this.noise = this._noise();
    this.a4 = 440;
  }
  _noise() {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  _wave(name) {
    if (this.waves[name]) return this.waves[name];
    const H = { piano: [1, 0.55, 0.32, 0.22, 0.12, 0.08, 0.05, 0.03], recorder: [1, 0.12, 0.05, 0.02], flute: [1, 0.35, 0.12, 0.06, 0.03], clarinet: [1, 0.02, 0.55, 0.02, 0.35, 0.02, 0.2, 0.01, 0.12], sax: [1, 0.8, 0.65, 0.5, 0.42, 0.35, 0.28, 0.22, 0.18, 0.14, 0.1], violin: [1, 0.6, 0.45, 0.32, 0.26, 0.2, 0.16, 0.12, 0.1, 0.08], voice: [1, 0.7, 0.4, 0.25, 0.15, 0.1, 0.06] }[name] || [1];
    const real = new Float32Array(H.length + 1), imag = new Float32Array(H.length + 1);
    H.forEach((a, i) => { imag[i + 1] = a; });
    return (this.waves[name] = this.ctx.createPeriodicWave(real, imag));
  }
  // Karplus-Strong pré-calculado para violão/ukulele
  _pluck(midi, bright = 0.5) {
    const key = midi + ':' + bright;
    if (this.ks.has(key)) return this.ks.get(key);
    const sr = this.ctx.sampleRate, f = midiToHz(midi, this.a4), N = Math.round(sr / f), len = Math.round(sr * 2.4);
    const buf = this.ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    for (let i = 0; i < N; i++) ring[i] = (Math.random() * 2 - 1) * (1 - bright * 0.3);
    let idx = 0, prev = 0;
    const decay = 0.996 - Math.max(0, (midi - 60)) * 0.0004;
    for (let i = 0; i < len; i++) {
      const v = ring[idx];
      const nv = (v + prev) * 0.5 * decay;
      prev = v; ring[idx] = nv; d[i] = v;
      idx = (idx + 1) % N;
    }
    this.ks.set(key, buf);
    return buf;
  }
  // Toca uma nota no tempo t (segundos do AudioContext) por dur segundos
  note(voice, midi, t, dur, vel = 0.8, dest = this.out) {
    const ctx = this.ctx, f = midiToHz(midi, this.a4);
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(dest);
    const end = t + Math.max(0.05, dur);
    if (voice === 'guitar' || voice === 'ukulele') {
      const src = ctx.createBufferSource();
      src.buffer = this._pluck(midi, voice === 'ukulele' ? 0.8 : 0.4);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = voice === 'ukulele' ? 5000 : 3200;
      src.connect(lp).connect(g);
      g.gain.setValueAtTime(vel * 0.9, t);
      g.gain.setValueAtTime(vel * 0.9, Math.max(t, end - 0.03));
      g.gain.linearRampToValueAtTime(0, end + 0.08);
      src.start(t); src.stop(end + 0.1);
      return;
    }
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    let attack = 0.02, release = 0.08, sus = vel * 0.5;
    if (voice === 'piano') {
      osc.setPeriodicWave(this._wave('piano'));
      lp.frequency.setValueAtTime(Math.min(9000, f * 9), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2), t + 1.5);
      const decayT = 2.2 - Math.min(1.6, Math.max(0, midi - 48) * 0.03);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * 0.7, t + 0.006);
      g.gain.exponentialRampToValueAtTime(vel * 0.25, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0008, t + decayT);
      g.gain.setValueAtTime(g.gain.value, end);
      g.gain.cancelScheduledValues(end);
      g.gain.setTargetAtTime(0, end, 0.08);
      osc.frequency.value = f;
      osc.connect(lp).connect(g);
      osc.start(t); osc.stop(end + 0.6);
      return;
    }
    if (voice === 'recorder' || voice === 'flute') {
      osc.setPeriodicWave(this._wave(voice));
      lp.frequency.value = voice === 'flute' ? 5000 : 3500;
      attack = 0.035; sus = vel * 0.42;
      const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 2; bp.Q.value = 2;
      const ng = ctx.createGain(); ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(vel * 0.12, t + 0.02); ng.gain.exponentialRampToValueAtTime(vel * 0.02, t + 0.15);
      ng.gain.setTargetAtTime(0, end, 0.04);
      n.connect(bp).connect(ng).connect(g); n.start(t, Math.random()); n.stop(end + 0.3);
    } else if (voice === 'sax') {
      osc.setPeriodicWave(this._wave('sax')); lp.frequency.value = 2600; lp.Q.value = 1.5; attack = 0.03; sus = vel * 0.32;
    } else if (voice === 'clarinet') {
      osc.setPeriodicWave(this._wave('clarinet')); lp.frequency.value = 3000; attack = 0.03; sus = vel * 0.4;
    } else if (voice === 'violin') {
      osc.setPeriodicWave(this._wave('violin')); lp.frequency.value = 4200; attack = 0.07; release = 0.12; sus = vel * 0.32;
    } else if (voice === 'voice') {
      osc.setPeriodicWave(this._wave('voice')); attack = 0.06; release = 0.12; sus = vel * 0.5;
      lp.type = 'peaking'; lp.frequency.value = 800; lp.Q.value = 1.2; lp.gain.value = 9;
    } else if (voice === 'click') {
      osc.type = 'sine'; osc.frequency.value = midi; lp.frequency.value = 8000;
      g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      osc.connect(lp).connect(g); osc.start(t); osc.stop(t + 0.06);
      return;
    } else { osc.type = 'triangle'; lp.frequency.value = 3000; }
    osc.frequency.value = f;
    if (['flute', 'sax', 'violin', 'voice'].includes(voice) && dur > 0.35) {
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + 0.4);
      lfo.connect(lg).connect(osc.frequency); lfo.start(t); lfo.stop(end + 0.3);
    }
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(sus * 1.15, t + attack);
    g.gain.linearRampToValueAtTime(sus, t + attack + 0.08);
    g.gain.setValueAtTime(sus, Math.max(t + attack + 0.08, end));
    g.gain.linearRampToValueAtTime(0, end + release);
    osc.connect(lp).connect(g);
    osc.start(t); osc.stop(end + release + 0.05);
  }
  click(t, accent) { this.note('click', accent ? 1700 : 1150, t, 0.05, accent ? 0.5 : 0.3); }
}

// Transporte: relógio contínuo em tempos; trechos em loop são mapeados sem saltos de áudio
export class Transport {
  constructor(synth) {
    this.synth = synth; this.ctx = synth.ctx;
    this.playing = false; this.bpm = 96; this.speed = 1;
    this.beat = 0; this.t0 = 0; this.b0 = 0;
    this.loop = null; // [startBeat, endBeat]
    this.tracks = []; // {voice, notes, gain, muted, shift}
    this.metronome = false; this.timeSig = [4, 4]; this.measureStarts = [0];
    this._timer = null; this._next = 0;
  }
  get bps() { return (this.bpm * this.speed) / 60; }
  raw() { return this.b0 + (this.ctx.currentTime - this.t0) * this.bps; }
  map(r) {
    const L = this.loop;
    if (!L || r < L[1]) return r;
    const len = L[1] - L[0];
    return L[0] + ((r - L[0]) % len);
  }
  iteration() { const L = this.loop; if (!L || !this.playing) return 0; const r = this.raw(); return r < L[1] ? 0 : Math.floor((r - L[0]) / (L[1] - L[0])); }
  now() { return this.playing ? this.map(this.raw()) : this.beat; }
  start(fromBeat = this.beat) {
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.stop();
    this.playing = true;
    this.b0 = fromBeat; this.t0 = this.ctx.currentTime + 0.12; this._next = fromBeat;
    this._bus = this.ctx.createGain(); this._bus.connect(this.synth.out);
    this._timer = setInterval(() => this._tick(), 25);
    this._tick();
  }
  stop() {
    if (this.playing) this.beat = this.now();
    this.playing = false;
    clearInterval(this._timer); this._timer = null;
    if (this._bus) { const b = this._bus; b.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02); setTimeout(() => { try { b.disconnect(); } catch (e) { /* ok */ } }, 200); }
    this._bus = null;
  }
  seek(b) { const was = this.playing; this.stop(); this.beat = b; if (was) this.start(b); }
  _tick() {
    if (!this.playing) return;
    const horizon = this.raw() + 0.25 * this.bps;
    let guard = 0;
    while (this._next < horizon && guard++ < 64) {
      const a = this._next;
      const ma = this.map(a);
      let b = Math.min(horizon, a + 0.5);
      if (this.loop && ma < this.loop[1]) b = Math.min(b, a + (this.loop[1] - ma));
      const mb = ma + (b - a);
      const tOf = mbeat => this.t0 + (a + (mbeat - ma) - this.b0) / this.bps;
      for (const tr of this.tracks) {
        if (tr.muted) continue;
        for (const n of tr.notes) {
          if (n.start >= ma - 1e-9 && n.start < mb - 1e-9) {
            const t = tOf(n.start);
            if (t < this.ctx.currentTime - 0.02) continue;
            this.synth.note(tr.voice, n.midi + (tr.shift || 0), t, n.dur / this.bps * 0.98, tr.gain ?? 0.8, this._bus);
          }
        }
      }
      if (this.metronome) {
        const u = 4 / this.timeSig[1];
        for (let k = Math.ceil(ma / u - 1e-9) * u; k < mb - 1e-9; k += u) {
          this.synth.click(tOf(k), this.measureStarts.some(m => Math.abs(m - k) < 1e-6));
        }
      }
      this._next = b;
    }
  }
}

// Renderiza faixa em WAV (OfflineAudioContext) para a playlist
export async function renderWav(tracks, bpm, speed, range, metronome, timeSig, measureStarts) {
  const bps = bpm * speed / 60;
  const [a, b] = range;
  const secs = (b - a) / bps + 2;
  const sr = 44100;
  const off = new OfflineAudioContext(1, Math.ceil(secs * sr), sr);
  const s = new Synth(off);
  for (const tr of tracks) {
    if (tr.muted) continue;
    for (const n of tr.notes) if (n.start >= a - 1e-9 && n.start < b - 1e-9) s.note(tr.voice, n.midi + (tr.shift || 0), 0.1 + (n.start - a) / bps, n.dur / bps * 0.98, tr.gain ?? 0.8);
  }
  if (metronome) {
    const u = 4 / timeSig[1];
    for (let k = Math.ceil(a / u) * u; k < b; k += u) s.click(0.1 + (k - a) / bps, measureStarts.some(m => Math.abs(m - k) < 1e-6));
  }
  const buf = await off.startRendering();
  return encodeWav(buf);
}
export function encodeWav(buf) {
  const d = buf.getChannelData(0), n = d.length;
  const ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
  return new Blob([ab], { type: 'audio/wav' });
}
